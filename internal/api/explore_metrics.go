package api

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

const (
	metricNameLimit  = 20_000
	labelValueLimit  = 1000
	metricSeriesShow = 20
)

// Metric is an entry in the metric list. A histogram's _bucket, _sum and
// _count series are listed once, under their shared name.
type Metric struct {
	Name string `json:"name"`
	Type string `json:"type"` // histogram, counter or gauge
}

// groupMetrics guesses each metric's type from the Prometheus naming
// conventions, because the stored data does not say.
func groupMetrics(names []string) []Metric {
	histograms := map[string]bool{}
	for _, n := range names {
		if base, ok := strings.CutSuffix(n, "_bucket"); ok {
			histograms[base] = true
		}
	}
	out := []Metric{}
	for base := range histograms {
		out = append(out, Metric{base, "histogram"})
	}
	for _, n := range names {
		base := n
		for _, suffix := range []string{"_bucket", "_sum", "_count"} {
			base = strings.TrimSuffix(base, suffix)
		}
		switch {
		case base != n && histograms[base]:
		case strings.HasSuffix(n, "_total"), strings.HasSuffix(n, "_count"), strings.HasSuffix(n, "_sum"):
			out = append(out, Metric{n, "counter"})
		default:
			out = append(out, Metric{n, "gauge"})
		}
	}
	slices.SortFunc(out, func(a, b Metric) int { return strings.Compare(a.Name, b.Name) })
	return out
}

// metricStrings fetches an endpoint that returns a list of strings.
func (s *Server) metricStrings(r *http.Request, path string, limit int, match string) ([]string, error) {
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	form := url.Values{
		"start": {strconv.FormatInt(tr.start.Unix(), 10)}, "end": {strconv.FormatInt(tr.end.Unix(), 10)},
		"limit": {strconv.Itoa(limit)},
	}
	if match != "" {
		form.Set("match[]", match)
	}
	body, err := s.query(r.Context(), s.cfg.Backends.Metrics, path, form)
	if err != nil {
		return nil, err
	}
	resp := struct {
		Data []string `json:"data"`
	}{Data: []string{}}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing metrics response: %w", err)
	}
	return resp.Data, nil
}

func (s *Server) getMetricNames(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	match := ""
	if env := r.URL.Query().Get("env"); env != allEnvironments {
		match = s.selector("", env, "")
	}
	names, err := s.metricStrings(r, "/api/v1/label/__name__/values", metricNameLimit, match)
	if err != nil {
		return nil, err
	}
	return map[string]any{"metrics": groupMetrics(names), "truncated": len(names) >= metricNameLimit}, nil
}

// metricMatch selects a metric by its listed name, which for a histogram is
// the name shared by its series.
func metricMatch(name string) string {
	return fmt.Sprintf("{__name__=%s or __name__=%s}", strconv.Quote(name), strconv.Quote(name+"_count"))
}

func (s *Server) getMetricLabels(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	metric := r.URL.Query().Get("metric")
	if metric == "" {
		return nil, badRequest("metric is required")
	}
	if label := r.URL.Query().Get("label"); label != "" {
		values, err := s.metricStrings(r, "/api/v1/label/"+url.PathEscape(label)+"/values", labelValueLimit, metricMatch(metric))
		return map[string]any{"values": values}, err
	}
	labels, err := s.metricStrings(r, "/api/v1/labels", labelValueLimit, metricMatch(metric))
	labels = slices.DeleteFunc(labels, func(l string) bool { return l == "__name__" })
	return map[string]any{"labels": labels}, err
}

// Series is one line in the metrics explorer.
type Series struct {
	Labels map[string]string `json:"labels"`
	// Service is set when a label names a service, so the UI can link to it.
	Service string  `json:"service"`
	Points  []Point `json:"points"`
	Avg     float64 `json:"avg"`
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
	Last    float64 `json:"last"`
}

func (s *Server) queryMetrics(r *http.Request) (any, error) {
	if s.cfg.Backends.Metrics == "" {
		return nil, notConfigured("metrics")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	q := strings.TrimSpace(r.URL.Query().Get("query"))
	if q == "" {
		return nil, badRequest("query is required")
	}
	step := metricStep(tr)
	res, err := s.promQuery(r.Context(), "/api/v1/query_range", url.Values{
		"query": {q}, "step": {strconv.Itoa(step)},
		"start": {strconv.FormatInt(tr.start.Unix(), 10)}, "end": {strconv.FormatInt(tr.end.Unix(), 10)},
	})
	if err != nil {
		return nil, err
	}
	names := append(slices.Clone(s.cfg.Fields.Service), s.labels()...)
	series := []Series{}
	for _, smp := range res {
		if len(smp.points) > 0 {
			series = append(series, summarize(smp, firstField(smp.metric, names)))
		}
	}
	total := len(series)
	slices.SortStableFunc(series, func(a, b Series) int {
		switch {
		case a.Avg > b.Avg:
			return -1
		case a.Avg < b.Avg:
			return 1
		}
		return 0
	})
	return map[string]any{"step": step, "total": total, "series": series[:min(total, metricSeriesShow)]}, nil
}

// metricStep gives about 120 points per line.
func metricStep(tr timeRange) int {
	return max(15, int(tr.end.Sub(tr.start).Seconds())/120)
}

func summarize(smp sample, service string) Series {
	out := Series{Labels: smp.metric, Service: service, Points: smp.points, Min: math.Inf(1), Max: math.Inf(-1)}
	var sum float64
	for _, p := range smp.points {
		sum += p.V
		out.Min, out.Max = min(out.Min, p.V), max(out.Max, p.V)
	}
	out.Avg, out.Last = sum/float64(len(smp.points)), smp.points[len(smp.points)-1].V
	return out
}
