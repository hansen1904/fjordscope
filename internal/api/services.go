package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type place struct{ service, environment string }

type Service struct {
	Name         string              `json:"name"`
	Environment  string              `json:"environment"`
	Rate         *float64            `json:"rate"`
	ErrorRatio   *float64            `json:"errorRatio"`
	P95          *float64            `json:"p95"`
	RateTrend    []*float64          `json:"rateTrend"`
	ErrorTrend   []*float64          `json:"errorTrend"`
	P95Trend     []*float64          `json:"p95Trend"`
	Signals      []string            `json:"signals"`
	Instrumented bool                `json:"instrumented"`
	Namespace    string              `json:"namespace"`
	Attributes   map[string][]string `json:"attributes"`
	Type         string              `json:"type"`
	System       string              `json:"system"`
	Filter       string              `json:"filter"`
}

const sdkField = "telemetry.sdk.language"

type sighting struct {
	place
	namespace  string
	hits       int
	sdk        bool
	attributes []string
}

type placeInfo struct {
	signals       []string
	namespace     string
	namespaceHits int
	instrumented  bool
	attributes    map[string][]string
}

func (s *Server) attributeFields() []string {
	var out []string
	for _, f := range s.cfg.AttributeFilters() {
		out = append(out, f.Fields...)
	}
	return out
}

func (s *Server) attributeValues(f map[string]string, rename func([]string) []string) []string {
	var out []string
	for _, filter := range s.cfg.AttributeFilters() {
		out = append(out, firstField(f, rename(filter.Fields)))
	}
	return out
}

func sameNames(names []string) []string { return names }

func unique(names []string) []string {
	var out []string
	for _, n := range names {
		if !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	return out
}

func (s *Server) storedPlaces(ctx context.Context, sig signal, tr timeRange, rename func([]string) []string) ([]sighting, error) {
	var by []string
	namespace := rename(s.cfg.Fields.Namespace)
	extra := slices.Concat(namespace, rename(s.attributeFields()))
	if sig.name == "logs" {
		extra = append(extra, sdkField)
	}
	for _, f := range unique(slices.Concat(sig.services, sig.environment, extra)) {
		by = append(by, strconv.Quote(f))
	}
	body, err := s.query(ctx, sig.backend, "/select/logsql/query", url.Values{
		"query": {sig.base + " | stats by (" + strings.Join(by, ", ") + ") count() hits | limit 5000"},
		"start": {tr.start.UTC().Format(time.RFC3339)}, "end": {tr.end.UTC().Format(time.RFC3339)},
	})
	if err != nil {
		return nil, err
	}
	var out []sighting
	err = eachLine(body, func(f map[string]string) {
		p := place{firstField(f, sig.services), firstField(f, sig.environment)}
		if p.service == "" {
			return
		}
		hits, _ := strconv.Atoi(f["hits"])
		out = append(out, sighting{p, firstField(f, namespace), hits, f[sdkField] != "", s.attributeValues(f, rename)})
	})
	return out, err
}

func (s *Server) metricPlaces(ctx context.Context, tr timeRange) ([]sighting, error) {
	by := unique(slices.Concat(s.labels(), labelNames(s.cfg.Fields.Environment), labelNames(s.cfg.Fields.Namespace), labelNames(s.attributeFields())))
	window := fmt.Sprintf("[%ds]", int(tr.end.Sub(tr.start).Seconds()))
	res, err := s.promQuery(ctx, "/api/v1/query", url.Values{
		"query": {fmt.Sprintf("count by (%s) (last_over_time(%s_count%s))", strings.Join(by, ", "), s.cfg.Metrics.DurationHistogram, window)},
		"time":  {strconv.FormatInt(tr.end.Unix(), 10)},
	})
	var out []sighting
	for _, smp := range res {
		if p := s.metricPlace(smp.metric); p.service != "" {
			out = append(out, sighting{place: p, namespace: firstField(smp.metric, labelNames(s.cfg.Fields.Namespace)), hits: 1, attributes: s.attributeValues(smp.metric, labelNames)})
		}
	}
	return out, err
}

func (s *Server) metricPlace(labels map[string]string) place {
	return place{firstField(labels, s.labels()), firstField(labels, labelNames(s.cfg.Fields.Environment))}
}

func (s *Server) places(ctx context.Context, tr timeRange) (map[place]*placeInfo, []string) {
	signals := []string{"metrics", "traces", "logs"}
	found, errs := make([][]sighting, 3), make([]error, 3)
	var wg sync.WaitGroup
	if s.cfg.Backends.Metrics != "" {
		wg.Go(func() { found[0], errs[0] = s.metricPlaces(ctx, tr) })
	}
	if s.cfg.Backends.Traces != "" {
		wg.Go(func() {
			found[1], errs[1] = s.storedPlaces(ctx, s.spanSignal(), tr, resourceFields)
		})
	}
	if s.cfg.Backends.Logs != "" {
		wg.Go(func() {
			found[2], errs[2] = s.storedPlaces(ctx, s.logSignal(), tr, sameNames)
		})
	}
	wg.Wait()
	out, warnings := map[place]*placeInfo{}, []string{}
	for i, signal := range signals {
		if errs[i] != nil {
			log.Printf("listing services from %s: %v", signal, errs[i])
			warnings = append(warnings, "Could not load services from "+signal+".")
			continue
		}
		for _, f := range found[i] {
			info := out[f.place]
			if info == nil {
				info = &placeInfo{attributes: map[string][]string{}}
				out[f.place] = info
			}
			if !slices.Contains(info.signals, signal) {
				info.signals = append(info.signals, signal)
			}
			if signal != "logs" || f.sdk {
				info.instrumented = true
			}
			if f.namespace != "" && f.hits > info.namespaceHits {
				info.namespace, info.namespaceHits = f.namespace, f.hits
			}
			for i, filter := range s.cfg.AttributeFilters() {
				if v := f.attributes[i]; v != "" && !slices.Contains(info.attributes[filter.Key], v) {
					info.attributes[filter.Key] = append(info.attributes[filter.Key], v)
				}
			}
		}
	}
	for _, info := range out {
		for _, values := range info.attributes {
			slices.Sort(values)
		}
	}
	return out, warnings
}

func (s *Server) getNames(r *http.Request) (any, error) {
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	places, warnings := s.places(r.Context(), tr)
	services, instrumented, environments, notSet := []string{}, []string{}, []string{}, false
	for p, info := range places {
		if !slices.Contains(services, p.service) {
			services = append(services, p.service)
		}
		if info.instrumented && !slices.Contains(instrumented, p.service) {
			instrumented = append(instrumented, p.service)
		}
		if p.environment == "" {
			notSet = true
		} else if !slices.Contains(environments, p.environment) {
			environments = append(environments, p.environment)
		}
	}
	slices.Sort(services)
	slices.Sort(instrumented)
	slices.Sort(environments)
	return map[string]any{"services": services, "instrumented": instrumented, "environments": environments, "notSet": notSet, "warnings": warnings}, nil
}

func inEnvironment(p place, env string) bool {
	return env == allEnvironments || p.environment == env || env == noEnvironment && p.environment == ""
}

func (s *Server) getServices(r *http.Request) (any, error) {
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	env := r.URL.Query().Get("env")
	var numbers map[place]Service
	var numbersErr, callsErr error
	var called []calls
	var truncated bool
	var wg sync.WaitGroup
	if s.cfg.Backends.Metrics != "" {
		wg.Go(func() { numbers, numbersErr = s.serviceNumbers(r.Context(), tr, env) })
	}
	withInferred := s.cfg.Backends.Traces != "" && r.URL.Query().Get("inferred") == "1"
	if withInferred {
		wg.Go(func() { called, truncated, callsErr = s.outgoingCalls(r.Context(), tr, env) })
	}
	places, warnings := s.places(r.Context(), tr)
	wg.Wait()
	if numbersErr != nil {
		log.Printf("loading service metrics: %v", numbersErr)
		warnings = append(warnings, "Could not load request metrics.")
	}
	services := []Service{}
	for p, info := range places {
		if inEnvironment(p, env) {
			svc := numbers[p]
			svc.Name, svc.Environment, svc.Signals = p.service, p.environment, info.signals
			svc.Instrumented, svc.Namespace = info.instrumented, info.namespace
			svc.Attributes, svc.Type = info.attributes, typeLogs
			if info.instrumented {
				svc.Type = typeService
			}
			services = append(services, svc)
		}
	}
	if withInferred {
		var found []Service
		if callsErr == nil {
			found, callsErr = s.inferred(r.Context(), tr, called, places)
		}
		if callsErr != nil {
			log.Printf("finding databases, queues and external APIs: %v", callsErr)
			warnings = append(warnings, "Could not load databases, queues and external APIs from traces.")
		}
		if truncated {
			warnings = append(warnings, "Services call too many different addresses to show them all. Only the most called databases, queues and external APIs are listed.")
		}
		services = append(services, found...)
	}
	slices.SortFunc(services, func(a, b Service) int {
		return strings.Compare(a.Name+"\x00"+a.Environment+"\x00"+a.Type, b.Name+"\x00"+b.Environment+"\x00"+b.Type)
	})
	return map[string]any{"services": services, "warnings": warnings}, nil
}

const trendPoints = 30

const (
	kindRequests = iota
	kindErrors
	kindP95
)

type valuesByPlace map[place]map[int64]float64

func (s *Server) loadByPlace(ctx context.Context, kind int, path string, form url.Values) (valuesByPlace, error) {
	res, err := s.promQuery(ctx, path, form)
	out := valuesByPlace{}
	for _, smp := range res {
		p := s.metricPlace(smp.metric)
		if p.service == "" {
			continue
		}
		if out[p] == nil {
			out[p] = map[int64]float64{}
		}
		for _, pt := range smp.points {
			if kind == kindP95 {
				out[p][pt.T] = math.Max(out[p][pt.T], pt.V)
			} else {
				out[p][pt.T] += pt.V
			}
		}
	}
	return out, err
}

func (s *Server) serviceNumbers(ctx context.Context, tr timeRange, env string) (map[place]Service, error) {
	h := s.cfg.Metrics.DurationHistogram
	by := strings.Join(append(s.labels(), labelNames(s.cfg.Fields.Environment)...), ", ")
	all, failed := s.selector("", env, ""), s.selector("", env, s.cfg.Metrics.ErrorFilter)
	seconds := int(tr.end.Sub(tr.start).Seconds())
	step := max(15, seconds/trendPoints)
	expr := func(kind, window int) string {
		switch kind {
		case kindRequests:
			return fmt.Sprintf("sum by (%s) (increase(%s_count%s[%ds])) / %d", by, h, all, window, window)
		case kindErrors:
			return fmt.Sprintf("sum by (%s) (increase(%s_count%s[%ds])) / %d", by, h, failed, window, window)
		}
		return fmt.Sprintf("histogram_quantile(0.95, sum by (%s, le) (increase(%s_bucket%s[%ds])))", by, h, all, window)
	}
	start, end := strconv.FormatInt(tr.start.Unix(), 10), strconv.FormatInt(tr.end.Unix(), 10)
	var now, trend [3]valuesByPlace
	var errs [6]error
	var wg sync.WaitGroup
	for kind := range 3 {
		wg.Go(func() {
			now[kind], errs[kind] = s.loadByPlace(ctx, kind, "/api/v1/query", url.Values{
				"query": {expr(kind, seconds)}, "time": {end},
			})
		})
		wg.Go(func() {
			trend[kind], errs[3+kind] = s.loadByPlace(ctx, kind, "/api/v1/query_range", url.Values{
				"query": {expr(kind, max(60, step))}, "step": {strconv.Itoa(step)}, "start": {start}, "end": {end},
			})
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	var times []int64
	for _, points := range trend[kindRequests] {
		for t := range points {
			if !slices.Contains(times, t) {
				times = append(times, t)
			}
		}
	}
	slices.Sort(times)

	at := func(v valuesByPlace, p place, t int64) *float64 {
		if x, ok := v[p][t]; ok {
			return &x
		}
		return nil
	}
	ratio := func(v [3]valuesByPlace, p place, t int64) *float64 {
		total := v[kindRequests][p][t]
		if total <= 0 {
			return nil
		}
		x := v[kindErrors][p][t] / total
		return &x
	}
	out := map[place]Service{}
	for p := range now[kindRequests] {
		svc := Service{
			Rate: mean(trend[kindRequests][p]), ErrorRatio: ratio(now, p, tr.end.Unix()), P95: at(now[kindP95], p, tr.end.Unix()),
		}
		for _, t := range times {
			svc.RateTrend = append(svc.RateTrend, at(trend[kindRequests], p, t))
			svc.ErrorTrend = append(svc.ErrorTrend, ratio(trend, p, t))
			svc.P95Trend = append(svc.P95Trend, at(trend[kindP95], p, t))
		}
		out[p] = svc
	}
	return out, nil
}

func mean(points map[int64]float64) *float64 {
	if len(points) == 0 {
		return nil
	}
	sum := 0.0
	for _, v := range points {
		sum += v
	}
	sum /= float64(len(points))
	return &sum
}

type Release struct {
	Version string `json:"version"`
	Since   int64  `json:"since"`
}

func (s *Server) getServiceMetrics(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	service, env := r.PathValue("service"), r.URL.Query().Get("env")
	step := metricStep(tr)
	width := max(60, step)
	window := fmt.Sprintf("[%ds]", width)
	h := s.cfg.Metrics.DurationHistogram
	all, failed := s.selector(service, env, ""), s.selector(service, env, s.cfg.Metrics.ErrorFilter)
	total := fmt.Sprintf("sum(increase(%s_count%s%s))", h, all, window)
	quantile := func(q string) string {
		return fmt.Sprintf("histogram_quantile(%s, sum by (le) (increase(%s_bucket%s%s)))", q, h, all, window)
	}
	versions := labelNames(s.cfg.Fields.Version)
	names := []string{"rate", "errorRatio", "p50", "p95", "p99", "versions"}
	queries := []string{
		fmt.Sprintf("%s / %d", total, width), fmt.Sprintf("(sum(increase(%s_count%s%s)) default 0) / %s", h, failed, window, total),
		quantile("0.5"), quantile("0.95"), quantile("0.99"),
		fmt.Sprintf("count by (%s) (%s_count%s)", strings.Join(versions, ", "), h, all),
	}
	results, errs := make([][]sample, len(queries)), make([]error, len(queries))
	var wg sync.WaitGroup
	for i, q := range queries {
		wg.Go(func() {
			results[i], errs[i] = s.promQuery(r.Context(), "/api/v1/query_range", url.Values{
				"query": {q}, "step": {strconv.Itoa(step)},
				"start": {strconv.FormatInt(tr.start.Unix(), 10)}, "end": {strconv.FormatInt(tr.end.Unix(), 10)},
			})
		})
	}
	wg.Wait()
	series, releases := map[string][]Point{}, []Release{}
	for i, name := range names {
		if errs[i] != nil {
			return nil, errs[i]
		}
		if name == "versions" {
			for _, smp := range results[i] {
				if v := firstField(smp.metric, versions); v != "" && len(smp.points) > 0 {
					releases = append(releases, Release{v, smp.points[0].T})
				}
			}
			continue
		}
		series[name] = []Point{}
		if len(results[i]) > 0 {
			series[name] = results[i][0].points
		}
	}
	slices.SortFunc(releases, func(a, b Release) int { return int(a.Since - b.Since) })
	return map[string]any{"step": step, "series": series, "releases": releases}, nil
}

type Resource struct {
	Name       string  `json:"name"`
	Hits       int64   `json:"hits"`
	ErrorRatio float64 `json:"errorRatio"`
	P50Us      int64   `json:"p50Us"`
	P95Us      int64   `json:"p95Us"`
	P99Us      int64   `json:"p99Us"`
}

func (s *Server) spanStats(r *http.Request, filter string, by []string, fn func(map[string]string, Resource)) error {
	tr, err := parseRange(r)
	if err != nil {
		return err
	}
	sig := s.spanSignal()
	filters := []string{sig.base, anyField(sig.services, r.PathValue("service"))}
	if filter != "" {
		filters = append(filters, filter)
	}
	if env := r.URL.Query().Get("env"); env != allEnvironments {
		filters = append(filters, environmentFilter(sig.environment, env))
	}
	quoted := make([]string, len(by))
	for i, f := range by {
		quoted[i] = strconv.Quote(f)
	}
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/query", url.Values{
		"query": {"* | stats by (" + strings.Join(quoted, ", ") + `) count() hits, count() if (status_code:="2") errors,
			quantile(0.5, duration) p50, quantile(0.95, duration) p95, quantile(0.99, duration) p99 | sort by (hits desc) limit 50`},
		"extra_filters": filters,
		"start":         {tr.start.UTC().Format(time.RFC3339Nano)}, "end": {tr.end.UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return err
	}
	return eachLine(body, func(f map[string]string) {
		num := func(k string) float64 { v, _ := strconv.ParseFloat(f[k], 64); return v }
		us := func(k string) int64 { return int64(num(k) / 1000) }
		res := Resource{Name: f["name"], Hits: int64(num("hits")), P50Us: us("p50"), P95Us: us("p95"), P99Us: us("p99")}
		if res.Hits > 0 {
			res.ErrorRatio = num("errors") / num("hits")
		}
		fn(f, res)
	})
}

const (
	incomingSpans = `kind:in("2", "5")`
	outgoingSpans = `kind:in("3", "4")`
)

func (s *Server) getServiceResources(r *http.Request) (any, error) {
	if s.cfg.Backends.Traces == "" {
		return nil, notConfigured("traces")
	}
	out := []Resource{}
	add := func(_ map[string]string, res Resource) { out = append(out, res) }
	err := s.spanStats(r, incomingSpans, []string{"name"}, add)
	if err == nil && len(out) == 0 {
		err = s.spanStats(r, "", []string{"name"}, add)
	}
	return map[string]any{"resources": out}, err
}

type Dependency struct {
	Resource
	Kind string `json:"kind"`
}

func (s *Server) getDependencies(r *http.Request) (any, error) {
	if s.cfg.Backends.Traces == "" {
		return nil, notConfigured("traces")
	}
	out := []Dependency{}
	err := s.spanStats(r, outgoingSpans, slices.Concat(targetFields, systemFields), func(f map[string]string, res Resource) {
		res.Name = firstField(f, slices.Concat(targetFields, systemFields))
		if res.Name != "" {
			out = append(out, Dependency{res, firstField(f, systemFields)})
		}
	})
	return map[string]any{"dependencies": out}, err
}

type Edge struct {
	Parent    string `json:"parent"`
	Child     string `json:"child"`
	CallCount int64  `json:"callCount"`
}

func (s *Server) getMap(r *http.Request) (any, error) {
	if s.cfg.Backends.Traces == "" {
		return nil, notConfigured("traces")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	body, err := s.get(r.Context(), s.cfg.Backends.Traces, "/select/jaeger/api/dependencies", url.Values{
		"endTs":    {strconv.FormatInt(tr.end.UnixMilli(), 10)},
		"lookback": {strconv.FormatInt(tr.end.Sub(tr.start).Milliseconds(), 10)},
	})
	if err != nil {
		return nil, err
	}
	resp := struct {
		Data []Edge `json:"data"`
	}{Data: []Edge{}}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing dependencies: %w", err)
	}
	return map[string]any{"edges": resp.Data}, nil
}
