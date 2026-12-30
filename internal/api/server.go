// Package api serves the JSON API used by the Fjordscope UI.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hansen1904/fjordscope/internal/config"
)

const (
	maxRange        = 31 * 24 * time.Hour
	maxResponseSize = 64 << 20
)

type Server struct {
	cfg    config.Config
	client *http.Client
}

func New(cfg config.Config) *Server {
	return &Server{cfg: cfg, client: &http.Client{Timeout: 30 * time.Second}}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	handle := func(pattern string, fn func(*http.Request) (any, error)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			v, err := fn(r)
			if err != nil {
				writeError(w, r, err)
				return
			}
			writeJSON(w, http.StatusOK, v)
		})
	}
	handle("GET /api/config", s.getConfig)
	handle("GET /api/status", s.getStatus)
	handle("GET /api/names", s.getNames)
	handle("GET /api/services", s.getServices)
	handle("GET /api/services/{service}/metrics", s.getServiceMetrics)
	handle("GET /api/services/{service}/resources", s.getServiceResources)
	handle("GET /api/services/{service}/dependencies", s.getDependencies)
	handle("GET /api/map", s.getMap)
	handle("GET /api/logs/context", s.getLogContext)
	handle("GET /api/metrics/names", s.getMetricNames)
	handle("GET /api/metrics/labels", s.getMetricLabels)
	handle("GET /api/metrics/query", s.queryMetrics)
	handle("GET /api/explore/{signal}/list", s.exploreList)
	handle("GET /api/explore/{signal}/histogram", s.exploreHistogram)
	handle("GET /api/explore/{signal}/facets", s.exploreFacets)
	handle("GET /api/traces/{id}", s.getTrace)
	handle("GET /api/traces/{id}/usual", s.getUsual)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, &apiError{http.StatusNotFound, "no such endpoint"})
	})
	return mux
}

func (s *Server) getConfig(*http.Request) (any, error) {
	b := s.cfg.Backends
	filters := []string{}
	for _, f := range s.cfg.AttributeFilters() {
		filters = append(filters, f.Key)
	}
	return map[string]any{
		"metrics": b.Metrics != "", "logs": b.Logs != "", "traces": b.Traces != "",
		"environmentLabels": labelNames(s.cfg.Fields.Environment),
		"serviceFilters":    filters,
	}, nil
}

// getStatus tries every backend, for the page that helps with the first setup.
func (s *Server) getStatus(r *http.Request) (any, error) {
	b := s.cfg.Backends
	checks := []struct {
		signal, backend, path string
		form                  url.Values
	}{
		{"metrics", b.Metrics, "/api/v1/labels", url.Values{"limit": {"1"}}},
		{"logs", b.Logs, "/select/logsql/query", url.Values{"query": {"_time:1m"}, "limit": {"1"}}},
		{"traces", b.Traces, "/select/logsql/query", url.Values{"query": {"_time:1m"}, "limit": {"1"}}},
	}
	states := make([]string, len(checks))
	var wg sync.WaitGroup
	for i, c := range checks {
		if c.backend == "" {
			states[i] = "off"
			continue
		}
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			defer cancel()
			states[i] = "connected"
			if _, err := s.query(ctx, c.backend, c.path, c.form); err != nil {
				log.Printf("checking %s: %v", c.signal, err)
				states[i] = "failed"
			}
		})
	}
	wg.Wait()
	out := map[string]string{}
	for i, c := range checks {
		out[c.signal] = states[i]
	}
	return out, nil
}

// apiError is an error whose message is safe and useful to show in the UI.
type apiError struct {
	status  int
	message string
}

func (e *apiError) Error() string { return e.message }

// statusError is an unexpected backend response. Its message is only logged.
type statusError struct {
	status  int
	message string
}

func (e *statusError) Error() string { return e.message }

func badRequest(format string, a ...any) error {
	return &apiError{http.StatusBadRequest, fmt.Sprintf(format, a...)}
}

func notConfigured(signal string) error {
	return &apiError{http.StatusNotFound, signal + " backend is not configured"}
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	var ae *apiError
	if !errors.As(err, &ae) {
		ae = &apiError{http.StatusBadGateway, "a backend could not be reached; see the Fjordscope log"}
		if !errors.Is(err, context.Canceled) {
			log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
		}
	}
	writeJSON(w, ae.status, map[string]string{"error": ae.message})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("writing response: %v", err)
	}
}

type timeRange struct{ start, end time.Time }

// parseRange reads start and end as unix seconds. The default is the last hour.
func parseRange(r *http.Request) (timeRange, error) {
	now := time.Now()
	tr := timeRange{now.Add(-time.Hour), now}
	for name, dst := range map[string]*time.Time{"start": &tr.start, "end": &tr.end} {
		if v := r.URL.Query().Get(name); v != "" {
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil {
				return tr, badRequest("%s must be a unix timestamp in seconds", name)
			}
			*dst = time.Unix(n, 0)
		}
	}
	if !tr.start.Before(tr.end) {
		return tr, badRequest("start must be before end")
	}
	if tr.end.Sub(tr.start) > maxRange {
		return tr, badRequest("the time range can be at most 31 days")
	}
	return tr, nil
}

// query posts a form to a backend and returns the response body.
func (s *Server) query(ctx context.Context, base, path string, form url.Values) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(base, "/")+path, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return s.do(req)
}

func (s *Server) get(ctx context.Context, base, path string, args url.Values) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(base, "/")+path+"?"+args.Encode(), nil)
	if err != nil {
		return nil, err
	}
	return s.do(req)
}

func (s *Server) do(req *http.Request) ([]byte, error) {
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseSize+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxResponseSize {
		return nil, &apiError{http.StatusBadGateway, "the backend returned too much data; try a shorter time range"}
	}
	if resp.StatusCode != http.StatusOK {
		msg := errorText(body)
		if resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnprocessableEntity {
			return nil, badRequest("the backend rejected the query: %s", msg)
		}
		return nil, &statusError{resp.StatusCode, fmt.Sprintf("%s returned %s: %s", req.URL.Path, resp.Status, msg)}
	}
	return body, nil
}

// errorText shortens a backend error. The metrics API wraps it in JSON.
func errorText(body []byte) string {
	msg := strings.TrimSpace(string(body))
	var wrapped struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &wrapped) == nil && wrapped.Error != "" {
		msg = wrapped.Error
	}
	if len(msg) > 500 {
		msg = strings.ToValidUTF8(msg[:500], "") + "…"
	}
	return msg
}
