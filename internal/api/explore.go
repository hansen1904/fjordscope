package api

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The explorer offers the same search, histogram and facets for logs and
// spans. Both databases speak LogsQL, so only the field names differ.

const (
	listLimit       = 200
	facetValueLimit = 10
)

// Virtual field names. Each maps to one or more stored fields.
const (
	fieldService = "service"
	fieldLevel   = "level"  // logs
	fieldTrace   = "trace"  // logs, the trace ID
	fieldStatus  = "status" // spans

	fieldDuration = "duration" // spans, in the ranges of durationRanges
)

const spanService = "resource_attr:service.name"

type signal struct {
	name    string
	backend string
	// base limits the query to real entries.
	base string
	// groupBy are the stored fields that colour the histogram.
	groupBy []string
	// group turns the values of groupBy into a virtual value.
	group func(map[string]string) string
	// groupField is the virtual name of that value.
	groupField  string
	services    []string
	environment []string
}

// allEnvironments and noEnvironment are the special values of the env argument.
const (
	allEnvironments = ""
	noEnvironment   = "__not_set__"
)

func environmentFilter(names []string, env string) string {
	if env == noEnvironment {
		return noField(names)
	}
	return anyField(names, env)
}

// resourceFields returns the names that resource attributes have on spans.
func resourceFields(names []string) []string {
	out := make([]string, len(names))
	for i, n := range names {
		out[i] = "resource_attr:" + n
	}
	return out
}

func (s *Server) logSignal() signal {
	return signal{
		name: "logs", backend: s.cfg.Backends.Logs, base: "*",
		groupBy:    append(slices.Clone(s.cfg.Fields.Level), s.cfg.Fields.SeverityNumber...),
		groupField: fieldLevel, group: s.level,
		services: s.cfg.Fields.Service, environment: s.cfg.Fields.Environment,
	}
}

func (s *Server) spanSignal() signal {
	return signal{
		// VictoriaTraces also stores index entries, which have no name.
		name: "spans", backend: s.cfg.Backends.Traces, base: "name:*",
		groupBy: []string{"status_code"}, groupField: fieldStatus,
		group:    func(f map[string]string) string { return spanStatus(f["status_code"]) },
		services: []string{spanService}, environment: resourceFields(s.cfg.Fields.Environment),
	}
}

func (s *Server) signal(r *http.Request) (signal, error) {
	switch r.PathValue("signal") {
	case "logs":
		if s.cfg.Backends.Logs == "" {
			return signal{}, notConfigured("logs")
		}
		return s.logSignal(), nil
	case "spans":
		if s.cfg.Backends.Traces == "" {
			return signal{}, notConfigured("traces")
		}
		return s.spanSignal(), nil
	}
	return signal{}, &apiError{http.StatusNotFound, "no such signal"}
}

func spanStatus(code string) string {
	if code == "2" {
		return "error"
	}
	return "ok"
}

// filter is one f=field=value argument. A leading "-" on the field excludes.
type filter struct {
	field, value string
	exclude      bool
}

type search struct {
	tr      timeRange
	env     string
	query   string
	filters []filter
	extra   []string // ready-made LogsQL filters
}

var plainText = regexp.MustCompile(`^[\p{L}\p{N}\s/._-]+$`)

func parseSearch(r *http.Request, sig signal) (search, error) {
	args := r.URL.Query()
	tr, err := parseRange(r)
	if err != nil {
		return search{}, err
	}
	out := search{tr: tr, env: args.Get("env"), query: strings.TrimSpace(args.Get("q"))}
	switch {
	case out.query == "":
		out.query = "*"
	case sig.name == "spans" && plainText.MatchString(out.query) && out.query != "*":
		// Spans have no message, so plain text searches the operation name.
		out.query = `name:~` + strconv.Quote("(?i)"+regexp.QuoteMeta(out.query))
	}
	for _, f := range args["f"] {
		field, value, ok := strings.Cut(f, "=")
		exclude := strings.HasPrefix(field, "-")
		field = strings.TrimPrefix(field, "-")
		if !ok || field == "" {
			return out, badRequest("a filter must look like field=value")
		}
		out.filters = append(out.filters, filter{field, value, exclude})
	}
	if sig.name == "spans" {
		if args.Get("root") == "1" {
			out.extra = append(out.extra, `parent_span_id:""`)
		}
	}
	return out, nil
}

// form builds the backend arguments. Filters on the field named skip are left
// out, so that a facet can show the values that are not selected.
func (s *Server) form(sig signal, q search, skip string) url.Values {
	filters := append([]string{sig.base}, q.extra...)
	if q.env != allEnvironments {
		filters = append(filters, environmentFilter(sig.environment, q.env))
	}
	include := map[string][]string{}
	var order []string
	for _, f := range q.filters {
		if f.field == skip {
			continue
		}
		expr := s.fieldFilter(sig, f.field, f.value)
		if f.exclude {
			filters = append(filters, "!("+expr+")")
			continue
		}
		if include[f.field] == nil {
			order = append(order, f.field)
		}
		include[f.field] = append(include[f.field], expr)
	}
	for _, field := range order {
		filters = append(filters, "("+strings.Join(include[field], " or ")+")")
	}
	return url.Values{
		"query": {q.query}, "extra_filters": filters,
		"start": {q.tr.start.UTC().Format(time.RFC3339Nano)}, "end": {q.tr.end.UTC().Format(time.RFC3339Nano)},
	}
}

var levelPatterns = map[string]string{
	"fatal": "(?i)^(fatal|crit|emerg|panic$|alert$)",
	"error": "(?i)^err",
	"warn":  "(?i)^warn",
	"info":  "(?i)^(info|notice$)",
	"debug": "(?i)^debug",
	"trace": "(?i)^trace",
}

// durationRanges are the values of the duration facet, slowest first.
var durationRanges = []struct {
	value    string
	from, to time.Duration // to is exclusive, and 0 for no limit
}{
	{"2s-", 2 * time.Second, 0},
	{"1s-2s", time.Second, 2 * time.Second},
	{"100ms-1s", 100 * time.Millisecond, time.Second},
	{"10ms-100ms", 10 * time.Millisecond, 100 * time.Millisecond},
	{"0-10ms", 0, 10 * time.Millisecond},
}

func durationFilter(value string) string {
	for _, d := range durationRanges {
		if d.value == value {
			f := fmt.Sprintf("duration:>=%d", d.from.Nanoseconds())
			if d.to > 0 {
				f += fmt.Sprintf(" duration:<%d", d.to.Nanoseconds())
			}
			return "(" + f + ")"
		}
	}
	return strconv.Quote(fieldDuration) + ":=" + strconv.Quote(value)
}

func (s *Server) fieldFilter(sig signal, field, value string) string {
	switch {
	case field == fieldService:
		return anyField(sig.services, value)
	case field == fieldTrace && sig.name == "logs":
		return anyField(s.cfg.Fields.TraceID, value)
	case field == fieldStatus && sig.name == "spans":
		if value == "error" {
			return `status_code:="2"`
		}
		return `!status_code:="2"`
	case field == fieldDuration && sig.name == "spans":
		return durationFilter(value)
	case field == fieldLevel && sig.name == "logs":
		if value == "" {
			return noField(sig.groupBy)
		}
		pattern, ok := levelPatterns[value]
		if !ok {
			pattern = "(?i)^" + regexp.QuoteMeta(value) + "$"
		}
		parts := make([]string, len(s.cfg.Fields.Level))
		for i, n := range s.cfg.Fields.Level {
			parts[i] = strconv.Quote(n) + ":~" + strconv.Quote(pattern)
		}
		if i := slices.Index(severityLevels, value); i >= 0 {
			for _, n := range s.cfg.Fields.SeverityNumber {
				parts = append(parts, fmt.Sprintf("(%s %s:range[%d, %d])", noField(s.cfg.Fields.Level), strconv.Quote(n), i*4+1, i*4+4))
			}
		}
		return "(" + strings.Join(parts, " or ") + ")"
	}
	return strconv.Quote(field) + ":=" + strconv.Quote(value)
}

// SpanRow is a span in the explorer list.
type SpanRow struct {
	Time       string            `json:"time"`
	TraceID    string            `json:"traceId"`
	SpanID     string            `json:"spanId"`
	Service    string            `json:"service"`
	Name       string            `json:"name"`
	DurationUs int64             `json:"durationUs"`
	Error      bool              `json:"error"`
	HTTPStatus string            `json:"httpStatus"`
	Fields     map[string]string `json:"fields"`

	Environment string `json:"environment"`
	Version     string `json:"version"`
}

func (s *Server) exploreList(r *http.Request) (any, error) {
	sig, err := s.signal(r)
	if err != nil {
		return nil, err
	}
	q, err := parseSearch(r, sig)
	if err != nil {
		return nil, err
	}
	form := s.form(sig, q, "")
	if sig.name == "spans" && r.URL.Query().Get("sort") == "duration" {
		form.Set("query", q.query+" | sort by (duration desc) limit "+strconv.Itoa(listLimit))
	} else {
		form.Set("limit", strconv.Itoa(listLimit))
	}
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/query", form)
	if err != nil {
		return nil, err
	}
	if sig.name == "logs" {
		logs := []Log{}
		if err := eachLine(body, func(f map[string]string) { logs = append(logs, s.toLog(f)) }); err != nil {
			return nil, err
		}
		sortLogs(logs, true)
		return map[string]any{"rows": logs, "limit": listLimit}, nil
	}
	spans := []SpanRow{}
	err = eachLine(body, func(f map[string]string) { spans = append(spans, s.toSpanRow(f)) })
	if err != nil {
		return nil, err
	}
	if r.URL.Query().Get("sort") != "duration" {
		slices.SortStableFunc(spans, func(a, b SpanRow) int { return strings.Compare(b.Time, a.Time) })
	}
	return map[string]any{"rows": spans, "limit": listLimit}, nil
}

func (s *Server) toSpanRow(f map[string]string) SpanRow {
	ns, _ := strconv.ParseInt(f["duration"], 10, 64)
	start := f["_time"]
	if n, err := strconv.ParseInt(f["start_time_unix_nano"], 10, 64); err == nil {
		// A fixed width keeps the strings sortable.
		start = time.Unix(0, n).UTC().Format("2006-01-02T15:04:05.000000000Z07:00")
	}
	row := SpanRow{
		Time: start, TraceID: f["trace_id"], SpanID: f["span_id"], Service: f[spanService], Name: f["name"],
		DurationUs: ns / 1000, Error: spanStatus(f["status_code"]) == "error",
		HTTPStatus: firstField(f, []string{"span_attr:http.response.status_code", "span_attr:http.status_code"}),
		Fields:     f,

		Environment: firstField(f, resourceFields(s.cfg.Fields.Environment)),
		Version:     firstField(f, resourceFields(s.cfg.Fields.Version)),
	}
	for k := range f {
		if strings.HasPrefix(k, "_") || strings.HasPrefix(k, "event:") || strings.HasPrefix(k, "link:") || strings.HasSuffix(k, "_unix_nano") || strings.HasPrefix(k, "trace_id_idx") || k == "flags" {
			delete(f, k)
		}
	}
	return row
}

type hit struct {
	Fields     map[string]string `json:"fields"`
	Timestamps []time.Time       `json:"timestamps"`
	Values     []int64           `json:"values"`
	Total      int64             `json:"total"`
}

// hits counts entries per step, grouped by fields.
func (s *Server) hits(r *http.Request, sig signal, form url.Values, step time.Duration, fields []string) ([]hit, error) {
	form.Set("step", strconv.Itoa(int(step.Seconds()))+"s")
	form["field"] = fields
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/hits", form)
	if err != nil {
		return nil, err
	}
	var resp struct {
		Hits []hit `json:"hits"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing hits response: %w", err)
	}
	return resp.Hits, nil
}

var niceSteps = []int{1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400}

// niceStep picks a round bucket size that gives at most 60 buckets.
func niceStep(d time.Duration) time.Duration {
	for _, s := range niceSteps {
		if d.Seconds()/float64(s) <= 60 {
			return time.Duration(s) * time.Second
		}
	}
	return 24 * time.Hour
}

func (s *Server) exploreHistogram(r *http.Request) (any, error) {
	sig, err := s.signal(r)
	if err != nil {
		return nil, err
	}
	q, err := parseSearch(r, sig)
	if err != nil {
		return nil, err
	}
	step := niceStep(q.tr.end.Sub(q.tr.start))
	hits, err := s.hits(r, sig, s.form(sig, q, ""), step, sig.groupBy)
	if err != nil {
		return nil, err
	}
	var total int64
	buckets := map[int64]map[string]int64{}
	for _, h := range hits {
		group := sig.group(h.Fields)
		total += h.Total
		for i, t := range h.Timestamps {
			if i >= len(h.Values) {
				break
			}
			b := buckets[t.Unix()]
			if b == nil {
				b = map[string]int64{}
				buckets[t.Unix()] = b
			}
			b[group] += h.Values[i]
		}
	}
	type bucket struct {
		T      int64            `json:"t"`
		Counts map[string]int64 `json:"counts"`
	}
	out := make([]bucket, 0, len(buckets))
	for t, counts := range buckets {
		out = append(out, bucket{t, counts})
	}
	slices.SortFunc(out, func(a, b bucket) int { return int(a.T - b.T) })
	return map[string]any{"step": int(step.Seconds()), "total": total, "buckets": out}, nil
}

type FacetValue struct {
	Value string `json:"value"`
	Count int64  `json:"count"`
}

type Facet struct {
	Field  string       `json:"field"`
	Values []FacetValue `json:"values"`
}

func (s *Server) exploreFacets(r *http.Request) (any, error) {
	sig, err := s.signal(r)
	if err != nil {
		return nil, err
	}
	q, err := parseSearch(r, sig)
	if err != nil {
		return nil, err
	}
	facets := make([]Facet, 2, 3)
	errs := make([]error, 4)
	if sig.name == "spans" {
		facets = facets[:3]
	}
	var others []Facet
	var wg sync.WaitGroup
	// The backend rounds start down to a whole step, so one large bucket would
	// count entries from before the range. Sum the histogram's buckets instead.
	step := niceStep(q.tr.end.Sub(q.tr.start))
	virtual := func(i int, field string, stored []string, group func(map[string]string) string) {
		wg.Go(func() {
			hits, err := s.hits(r, sig, s.form(sig, q, field), step, stored)
			counts := map[string]int64{}
			for _, h := range hits {
				counts[group(h.Fields)] += h.Total
			}
			facets[i], errs[i] = toFacet(field, counts), err
		})
	}
	virtual(0, fieldService, sig.services, func(f map[string]string) string { return firstField(f, sig.services) })
	virtual(1, sig.groupField, sig.groupBy, sig.group)
	wg.Go(func() { others, errs[2] = s.storedFacets(r, sig, q) })
	if sig.name == "spans" {
		wg.Go(func() { facets[2], errs[3] = s.durationFacet(r, sig, q) })
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return map[string]any{"facets": append(facets, others...)}, nil
}

func (s *Server) durationFacet(r *http.Request, sig signal, q search) (Facet, error) {
	counts := make([]string, len(durationRanges))
	for i, d := range durationRanges {
		counts[i] = fmt.Sprintf("count() if %s d%d", durationFilter(d.value), i)
	}
	form := s.form(sig, q, fieldDuration)
	form.Set("query", q.query+" | stats "+strings.Join(counts, ", "))
	out := Facet{Field: fieldDuration, Values: []FacetValue{}}
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/query", form)
	if err != nil {
		return out, err
	}
	err = eachLine(body, func(f map[string]string) {
		for i, d := range durationRanges {
			n, _ := strconv.ParseInt(f[fmt.Sprintf("d%d", i)], 10, 64)
			out.Values = append(out.Values, FacetValue{d.value, n})
		}
	})
	return out, err
}

func toFacet(field string, counts map[string]int64) Facet {
	f := Facet{Field: field, Values: []FacetValue{}}
	for v, n := range counts {
		f.Values = append(f.Values, FacetValue{v, n})
	}
	slices.SortFunc(f.Values, func(a, b FacetValue) int {
		if a.Count != b.Count {
			return int(b.Count - a.Count)
		}
		return strings.Compare(a.Value, b.Value)
	})
	return f
}

// storedFacets lists common values of ordinary fields, leaving out fields that
// are already covered by a virtual one and fields that are never useful.
func (s *Server) storedFacets(r *http.Request, sig signal, q search) ([]Facet, error) {
	type response struct {
		Facets []struct {
			FieldName string `json:"field_name"`
			Values    []struct {
				FieldValue string `json:"field_value"`
				Hits       int64  `json:"hits"`
			} `json:"values"`
		} `json:"facets"`
	}
	load := func(form url.Values) (response, error) {
		form.Set("limit", strconv.Itoa(facetValueLimit))
		form.Set("ignore_pipes", "1")
		var resp response
		body, err := s.query(r.Context(), sig.backend, "/select/logsql/facets", form)
		if err != nil {
			return resp, err
		}
		if err := json.Unmarshal(body, &resp); err != nil {
			return resp, fmt.Errorf("parsing facets response: %w", err)
		}
		return resp, nil
	}
	main, err := load(s.form(sig, q, ""))
	if err != nil {
		return nil, err
	}
	out := []Facet{}
	add := func(resp response, only string) {
		for _, f := range resp.Facets {
			if s.hiddenFacet(sig, f.FieldName) || q.env != allEnvironments && slices.Contains(sig.environment, f.FieldName) || only != "" && f.FieldName != only {
				continue
			}
			facet := Facet{Field: f.FieldName}
			for _, v := range f.Values {
				facet.Values = append(facet.Values, FacetValue{v.FieldValue, v.Hits})
			}
			i := slices.IndexFunc(out, func(o Facet) bool { return o.Field == f.FieldName })
			if i >= 0 {
				out[i] = facet
			} else {
				out = append(out, facet)
			}
		}
	}
	add(main, "")
	done := map[string]bool{fieldService: true, sig.groupField: true, fieldDuration: true}
	for _, f := range q.filters {
		if done[f.field] {
			continue
		}
		done[f.field] = true
		resp, err := load(s.form(sig, q, f.field))
		if err != nil {
			log.Printf("loading values of %s: %v", f.field, err)
			continue
		}
		add(resp, f.field)
	}
	slices.SortFunc(out, func(a, b Facet) int { return strings.Compare(a.Field, b.Field) })
	return out, nil
}

func (s *Server) hiddenFacet(sig signal, field string) bool {
	if strings.HasPrefix(field, "_") || slices.Contains(sig.services, field) || slices.Contains(sig.groupBy, field) {
		return true
	}
	if sig.name == "logs" {
		return slices.Contains(s.cfg.Fields.TraceID, field) || slices.Contains(s.cfg.Fields.SpanID, field)
	}
	switch field {
	case "trace_id", "span_id", "parent_span_id", "flags", "duration", "kind":
		return true
	}
	return strings.HasPrefix(field, "event:event_time") || strings.HasPrefix(field, "link:") || strings.HasSuffix(field, "_unix_nano") || strings.HasPrefix(field, "trace_id_idx")
}
