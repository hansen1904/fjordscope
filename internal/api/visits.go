package api

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	visitReach        = 4 * time.Hour
	visitRequestLimit = 5000
	visitTraceLimit   = 100
	visitTraceLoaders = 8
	serverKind        = "2"
)

var (
	methodFields = []string{"span_attr:http.request.method", "span_attr:http.method"}
	pathFields   = []string{"span_attr:url.path", "span_attr:http.target"}
	hostedFields = []string{"span_attr:server.address", "span_attr:http.host", "span_attr:net.host.name"}
	codeFields   = []string{"span_attr:http.response.status_code", "span_attr:http.status_code"}

	pageExtensions = []string{"", ".html", ".htm"}
	neverPages     = []string{"/api/", "/cdn-cgi/"}
)

type VisitRequest struct {
	Time       string `json:"time"`
	TraceID    string `json:"traceId"`
	SpanID     string `json:"spanId"`
	Name       string `json:"name"`
	Service    string `json:"service"`
	Host       string `json:"host"`
	Method     string `json:"method"`
	Path       string `json:"path"`
	Status     int    `json:"status"`
	DurationUs int64  `json:"durationUs"`
	Error      bool   `json:"error"`
	Page       bool   `json:"page"`

	View *PageView `json:"view,omitempty"`

	session, environment string
	start                time.Time
}

func (r VisitRequest) end() time.Time {
	return r.start.Add(time.Duration(r.DurationUs) * time.Microsecond)
}

func (r VisitRequest) failed() bool { return r.Error || r.Status >= 400 }

type Visit struct {
	ID          string    `json:"id"`
	Start       time.Time `json:"start"`
	End         time.Time `json:"end"`
	Environment string    `json:"environment"`
	Requests    int       `json:"requests"`
	Failed      int       `json:"failed"`
	Error       bool      `json:"error"`
	Services    []string  `json:"services"`
	Pages       []string  `json:"pages"`
}

func isPage(method, address string, status int) bool {
	redirected := status >= 300 && status < 400 && status != http.StatusNotModified
	return (method == "" || method == http.MethodGet) && !redirected &&
		!slices.ContainsFunc(neverPages, func(p string) bool { return strings.HasPrefix(address, p) }) &&
		slices.Contains(pageExtensions, strings.ToLower(path.Ext(address)))
}

func prefixed(prefix string, names []string) []string {
	out := make([]string, len(names))
	for i, n := range names {
		out[i] = prefix + n
	}
	return out
}

func (s *Server) sessionFields() []string { return prefixed("span_attr:", s.cfg.Fields.Session) }

func eitherOf(filters []string) string { return "(" + strings.Join(filters, " or ") + ")" }

func hasField(names []string) string {
	parts := make([]string, len(names))
	for i, n := range names {
		parts[i] = strconv.Quote(n) + ":*"
	}
	return eitherOf(parts)
}

func (s *Server) visitRequests(r *http.Request, id string) (requests []VisitRequest, tr timeRange, truncated bool, err error) {
	if s.cfg.Backends.Traces == "" {
		return nil, tr, false, notConfigured("traces")
	}
	if tr, err = parseRange(r); err != nil {
		return nil, tr, false, err
	}
	sessions := s.sessionFields()
	if len(sessions) == 0 {
		return nil, tr, false, nil
	}
	sig := s.spanSignal()
	filters := []string{sig.base, "kind:=" + strconv.Quote(serverKind), hasField(sessions)}
	if id != "" {
		filters = append(filters, anyField(sessions, id))
	}
	if env := r.URL.Query().Get("env"); env != allEnvironments {
		filters = append(filters, environmentFilter(sig.environment, env))
	}
	wanted := unique(slices.Concat(sessions, sig.environment, methodFields, pathFields, hostedFields, codeFields,
		[]string{"_time", "start_time_unix_nano", "duration", "trace_id", "span_id", "status_code", "name", spanService}))
	for i, f := range wanted {
		wanted[i] = strconv.Quote(f)
	}
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/query", url.Values{
		"query":         {fmt.Sprintf("* | fields %s | sort by (_time desc) limit %d", strings.Join(wanted, ", "), visitRequestLimit)},
		"extra_filters": filters,
		"start":         {tr.start.Add(-visitReach).UTC().Format(time.RFC3339Nano)}, "end": {tr.end.Add(visitReach).UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return nil, tr, false, err
	}
	rows := 0
	err = eachLine(body, func(f map[string]string) {
		rows++
		session, environment := firstField(f, sessions), firstField(f, sig.environment)
		host, method := firstField(f, hostedFields), firstField(f, methodFields)
		address, _, _ := strings.Cut(firstField(f, pathFields), "?")
		status, _ := strconv.Atoi(firstField(f, codeFields))
		row := s.toSpanRow(f)
		start, err := time.Parse(time.RFC3339Nano, row.Time)
		if err != nil {
			return
		}
		requests = append(requests, VisitRequest{
			Time: row.Time, TraceID: row.TraceID, SpanID: row.SpanID, Name: row.Name, Service: row.Service, Host: host, Method: method,
			Path: firstNonEmpty(address, row.Name), Status: status, DurationUs: row.DurationUs, Error: row.Error,
			Page: isPage(method, address, status), session: session, environment: environment, start: start,
		})
	})
	slices.SortStableFunc(requests, func(a, b VisitRequest) int { return a.start.Compare(b.start) })
	seen := map[string]bool{}
	requests = slices.DeleteFunc(requests, func(v VisitRequest) bool {
		known := seen[v.TraceID]
		seen[v.TraceID] = true
		return known
	})
	return requests, tr, rows >= visitRequestLimit, err
}

func toVisits(requests []VisitRequest) []Visit {
	found := map[string]*Visit{}
	for _, r := range requests {
		v := found[r.session]
		if v == nil {
			v = &Visit{ID: r.session, Start: r.start, End: r.end(), Environment: r.environment, Services: []string{}, Pages: []string{}}
			found[r.session] = v
		}
		v.Requests++
		if r.failed() {
			v.Failed++
		}
		v.Error = v.Error || r.Error || r.Status >= 500
		if r.end().After(v.End) {
			v.End = r.end()
		}
		if !slices.Contains(v.Services, r.Service) {
			v.Services = append(v.Services, r.Service)
		}
		if r.Page {
			v.Pages = append(v.Pages, r.Host+r.Path)
		}
	}
	out := make([]Visit, 0, len(found))
	for _, v := range found {
		out = append(out, *v)
	}
	slices.SortFunc(out, func(a, b Visit) int {
		if c := b.Start.Compare(a.Start); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}

func (s *Server) getVisits(r *http.Request) (any, error) {
	requests, tr, truncated, err := s.visitRequests(r, "")
	if err != nil {
		return nil, err
	}
	visits := slices.DeleteFunc(toVisits(requests), func(v Visit) bool { return v.End.Before(tr.start) || !v.Start.Before(tr.end) })
	return map[string]any{"visits": visits, "truncated": truncated}, nil
}

func (s *Server) oneVisit(r *http.Request) ([]VisitRequest, Visit, bool, error) {
	requests, _, truncated, err := s.visitRequests(r, r.PathValue("id"))
	if err != nil {
		return nil, Visit{}, false, err
	}
	if len(requests) == 0 {
		return nil, Visit{}, false, &apiError{http.StatusNotFound, "no requests of this visit are stored in this time range"}
	}
	return requests, toVisits(requests)[0], truncated, nil
}

func (s *Server) getVisit(r *http.Request) (any, error) {
	requests, visit, truncated, err := s.oneVisit(r)
	if err != nil {
		return nil, err
	}
	if err := s.addPageViews(r.Context(), requests, visit); err != nil {
		log.Printf("loading what the pages of visit %s reported: %v", visit.ID, err)
	}
	return map[string]any{"visit": visit, "requests": requests, "truncated": truncated}, nil
}

func (s *Server) getVisitTraces(r *http.Request) (any, error) {
	requests, visit, truncated, err := s.oneVisit(r)
	if err != nil {
		return nil, err
	}
	if len(requests) > visitTraceLimit {
		requests, truncated = requests[:visitTraceLimit], true
	}
	loaded, errs := make([]Trace, len(requests)), make([]error, len(requests))
	slots := make(chan struct{}, visitTraceLoaders)
	var wg sync.WaitGroup
	for i, v := range requests {
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			loaded[i], errs[i] = s.traceByID(r.Context(), v.TraceID)
		})
	}
	wg.Wait()
	traces, spans := []Trace{}, []Span{}
	for i, err := range errs {
		var ae *apiError
		if errors.As(err, &ae) && ae.status == http.StatusNotFound {
			truncated = true
			continue
		}
		if err != nil {
			return nil, err
		}
		traces = append(traces, loaded[i])
		spans = append(spans, loaded[i].Spans...)
	}
	usual, err := s.usual(r.Context(), spans, visit.Environment, visit.Start)
	if err != nil {
		return nil, err
	}
	return map[string]any{"traces": traces, "usual": usual, "truncated": truncated}, nil
}

func (s *Server) sessionOf(t Trace) string {
	for _, sp := range t.Spans {
		if id := firstField(sp.Attributes, s.cfg.Fields.Session); id != "" {
			return id
		}
	}
	return ""
}
