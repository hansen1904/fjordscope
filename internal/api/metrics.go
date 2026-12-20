package api

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

type Point struct {
	T int64   `json:"t"`
	V float64 `json:"v"`
}

var invalidLabelChar = regexp.MustCompile(`[^a-zA-Z0-9_]`)

// labelNames turns field names into valid Prometheus label names.
func labelNames(fields []string) []string {
	out := []string{}
	for _, f := range fields {
		if l := invalidLabelChar.ReplaceAllString(f, "_"); !slices.Contains(out, l) {
			out = append(out, l)
		}
	}
	return out
}

func (s *Server) labels() []string { return labelNames(s.cfg.Fields.Service) }

// selector builds {label1="service" or label2="service"} for one environment,
// with extra added to every alternative. An empty service means every service.
func (s *Server) selector(service, env, extra string) string {
	equals := func(labels []string, value string) []string {
		var out []string
		for _, l := range labels {
			out = append(out, l+"="+strconv.Quote(value))
		}
		return out
	}
	alts := []string{""}
	and := func(options []string) {
		var out []string
		for _, a := range alts {
			for _, o := range options {
				out = append(out, strings.TrimPrefix(a+","+o, ","))
			}
		}
		alts = out
	}
	if service != "" {
		and(equals(s.labels(), service))
	}
	environments := labelNames(s.cfg.Fields.Environment)
	switch env {
	case allEnvironments:
	case noEnvironment:
		and([]string{strings.Join(equals(environments, ""), ",")})
	default:
		and(equals(environments, env))
	}
	if extra != "" {
		and([]string{extra})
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

// firstField returns the first non-empty value among names.
func firstField(fields map[string]string, names []string) string {
	for _, n := range names {
		if v := fields[n]; v != "" {
			return v
		}
	}
	return ""
}
