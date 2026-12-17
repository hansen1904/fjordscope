package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Service is one row in the service list. Nil numbers mean "no metrics".
type Service struct {
	Name       string   `json:"name"`
	Rate       *float64 `json:"rate"`
	ErrorRatio *float64 `json:"errorRatio"`
	P95        *float64 `json:"p95"`
	Signals    []string `json:"signals"`
}

type Point struct {
	T int64   `json:"t"`
	V float64 `json:"v"`
}

var invalidLabelChar = regexp.MustCompile(`[^a-zA-Z0-9_]`)

// labels returns the service field names as valid Prometheus label names.
func (s *Server) labels() []string {
	var out []string
	for _, f := range s.cfg.Fields.Service {
		if l := invalidLabelChar.ReplaceAllString(f, "_"); !slices.Contains(out, l) {
			out = append(out, l)
		}
	}
	return out
}

// selector builds {label1="service" or label2="service"}, with extra added to
// every alternative. With no service it only applies extra.
func (s *Server) selector(service, extra string) string {
	if service == "" {
		return "{" + extra + "}"
	}
	var alts []string
	for _, l := range s.labels() {
		alt := l + "=" + strconv.Quote(service)
		if extra != "" {
			alt += "," + extra
		}
		alts = append(alts, alt)
	}
	return "{" + strings.Join(alts, " or ") + "}"
}

type sample struct {
	metric map[string]string
	points []Point
}

func (s *Server) promQuery(ctx context.Context, path string, form url.Values) ([]sample, error) {
	body, err := s.query(ctx, s.cfg.Backends.Metrics, path, form)
	if err != nil {
		return nil, err
	}
	return parseProm(body)
}

func parseProm(body []byte) ([]sample, error) {
	var resp struct {
		Data struct {
			Result []struct {
				Metric map[string]string   `json:"metric"`
				Value  []json.RawMessage   `json:"value"`
				Values [][]json.RawMessage `json:"values"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing metrics response: %w", err)
	}
	var out []sample
	for _, r := range resp.Data.Result {
		if r.Value != nil {
			r.Values = append(r.Values, r.Value)
		}
		smp := sample{metric: r.Metric, points: []Point{}}
		for _, pair := range r.Values {
			var ts float64
			var raw string
			if len(pair) != 2 || json.Unmarshal(pair[0], &ts) != nil || json.Unmarshal(pair[1], &raw) != nil {
				return nil, fmt.Errorf("unexpected sample in metrics response")
			}
			v, err := strconv.ParseFloat(raw, 64)
			if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
				continue
			}
			smp.points = append(smp.points, Point{int64(ts), v})
		}
		out = append(out, smp)
	}
	return out, nil
}

func (s *Server) getServiceMetrics(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	service := r.PathValue("service")
	step := max(15, int(tr.end.Sub(tr.start).Seconds())/120)
	window := fmt.Sprintf("[%ds]", max(60, step))
	h := s.cfg.Metrics.DurationHistogram
	all, failed := s.selector(service, ""), s.selector(service, s.cfg.Metrics.ErrorFilter)
	total := fmt.Sprintf("sum(rate(%s_count%s%s))", h, all, window)

	queries := map[string]string{
		"rate":       total,
		"errorRatio": fmt.Sprintf("(sum(rate(%s_count%s%s)) default 0) / %s", h, failed, window, total),
		"p95":        fmt.Sprintf("histogram_quantile(0.95, sum by (le) (rate(%s_bucket%s%s)))", h, all, window),
	}
	out := make(map[string][]Point, len(queries))
	for name, q := range queries {
		res, err := s.promQuery(r.Context(), "/api/v1/query_range", url.Values{
			"query": {q}, "step": {strconv.Itoa(step)},
			"start": {strconv.FormatInt(tr.start.Unix(), 10)}, "end": {strconv.FormatInt(tr.end.Unix(), 10)},
		})
		if err != nil {
			return nil, err
		}
		out[name] = []Point{}
		if len(res) > 0 {
			out[name] = res[0].points
		}
	}
	return map[string]any{"step": step, "series": out}, nil
}

// getServices merges the services seen in every configured backend. If one
// backend fails, the others are still shown along with a warning.
func (s *Server) getServices(r *http.Request) (any, error) {
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	sources := []struct {
		signal, backend string
		load            func(context.Context, timeRange) (map[string]Service, error)
	}{
		{"metrics", s.cfg.Backends.Metrics, s.metricServices},
		{"traces", s.cfg.Backends.Traces, s.traceServices},
		{"logs", s.cfg.Backends.Logs, s.logServices},
	}
	results := make([]map[string]Service, len(sources))
	errs := make([]error, len(sources))
	var wg sync.WaitGroup
	for i, src := range sources {
		if src.backend != "" {
			wg.Go(func() { results[i], errs[i] = src.load(r.Context(), tr) })
		}
	}
	wg.Wait()

	merged := map[string]*Service{}
	warnings := []string{}
	for i, src := range sources {
		if errs[i] != nil {
			log.Printf("listing services from %s: %v", src.signal, errs[i])
			warnings = append(warnings, "Could not load services from "+src.signal+".")
			continue
		}
		for name, found := range results[i] {
			svc := merged[name]
			if svc == nil {
				svc = &Service{Name: name}
				merged[name] = svc
			}
			if src.signal == "metrics" {
				svc.Rate, svc.ErrorRatio, svc.P95 = found.Rate, found.ErrorRatio, found.P95
			}
			svc.Signals = append(svc.Signals, src.signal)
		}
	}
	services := make([]*Service, 0, len(merged))
	for _, svc := range merged {
		services = append(services, svc)
	}
	slices.SortFunc(services, func(a, b *Service) int { return strings.Compare(a.Name, b.Name) })
	return map[string]any{"services": services, "warnings": warnings}, nil
}

func (s *Server) metricServices(ctx context.Context, tr timeRange) (map[string]Service, error) {
	h := s.cfg.Metrics.DurationHistogram
	by := strings.Join(s.labels(), ", ")
	window := fmt.Sprintf("[%ds]", int(tr.end.Sub(tr.start).Seconds()))
	run := func(q string, merge func(a, b float64) float64) (map[string]float64, error) {
		res, err := s.promQuery(ctx, "/api/v1/query", url.Values{"query": {q}, "time": {strconv.FormatInt(tr.end.Unix(), 10)}})
		out := map[string]float64{}
		for _, smp := range res {
			name := firstField(smp.metric, s.labels())
			if name != "" && len(smp.points) > 0 {
				out[name] = merge(out[name], smp.points[0].V)
			}
		}
		return out, err
	}
	add := func(a, b float64) float64 { return a + b }
	rate, err := run(fmt.Sprintf("sum by (%s) (rate(%s_count%s))", by, h, window), add)
	if err != nil {
		return nil, err
	}
	failed, err := run(fmt.Sprintf("sum by (%s) (rate(%s_count%s%s))", by, h, s.selector("", s.cfg.Metrics.ErrorFilter), window), add)
	if err != nil {
		return nil, err
	}
	// One service can span several label groups. Quantiles cannot be added, so
	// the slowest group wins.
	p95, err := run(fmt.Sprintf("histogram_quantile(0.95, sum by (%s, le) (rate(%s_bucket%s)))", by, h, window), math.Max)
	if err != nil {
		return nil, err
	}
	out := map[string]Service{}
	for name, v := range rate {
		svc := Service{Name: name, Rate: &v}
		if v > 0 {
			ratio := failed[name] / v
			svc.ErrorRatio = &ratio
		}
		if q, ok := p95[name]; ok {
			svc.P95 = &q
		}
		out[name] = svc
	}
	return out, nil
}

// firstField returns the first non-empty value among names.
func firstField(fields map[string]string, names []string) string {
	for _, n := range names {
		if v := fields[n]; v != "" {
			return v
		}
	}
	return ""
}

func unixMicro(t time.Time) string { return strconv.FormatInt(t.UnixMicro(), 10) }
