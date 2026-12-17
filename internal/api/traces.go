package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const traceLimit = 50

var validTraceID = regexp.MustCompile(`^[0-9a-fA-F]{16,32}$`)

type Span struct {
	ID         string            `json:"id"`
	ParentID   string            `json:"parentId"`
	Service    string            `json:"service"`
	Name       string            `json:"name"`
	Start      time.Time         `json:"start"`
	OffsetUs   int64             `json:"offsetUs"` // from the start of the trace
	DurationUs int64             `json:"durationUs"`
	Error      bool              `json:"error"`
	Tags       map[string]string `json:"tags"`
}

type Trace struct {
	ID         string    `json:"id"`
	Service    string    `json:"service"`
	Name       string    `json:"name"`
	Start      time.Time `json:"start"`
	DurationUs int64     `json:"durationUs"`
	SpanCount  int       `json:"spanCount"`
	ErrorCount int       `json:"errorCount"`
	Spans      []Span    `json:"spans,omitempty"`
}

// windows returns when each service was active during the trace.
func (t Trace) windows() map[string]timeRange {
	out := map[string]timeRange{}
	for _, sp := range t.Spans {
		// Jaeger times are truncated to microseconds, so round the end up.
		end := sp.Start.Add(time.Duration(sp.DurationUs+1) * time.Microsecond)
		w, ok := out[sp.Service]
		if !ok {
			w = timeRange{sp.Start, end}
		}
		if sp.Start.Before(w.start) {
			w.start = sp.Start
		}
		if end.After(w.end) {
			w.end = end
		}
		out[sp.Service] = w
	}
	return out
}

type jaegerTrace struct {
	TraceID   string `json:"traceID"`
	Processes map[string]struct {
		ServiceName string `json:"serviceName"`
	} `json:"processes"`
	Spans []struct {
		TraceID       string `json:"traceID"`
		SpanID        string `json:"spanID"`
		OperationName string `json:"operationName"`
		ProcessID     string `json:"processID"`
		StartTime     int64  `json:"startTime"`
		Duration      int64  `json:"duration"`
		References    []struct {
			RefType string `json:"refType"`
			SpanID  string `json:"spanID"`
		} `json:"references"`
		Tags []struct {
			Key   string `json:"key"`
			Value any    `json:"value"`
		} `json:"tags"`
	} `json:"spans"`
}

func (j jaegerTrace) toTrace() Trace {
	t := Trace{ID: j.TraceID, SpanCount: len(j.Spans)}
	var first, last int64
	for i, js := range j.Spans {
		if t.ID == "" {
			t.ID = js.TraceID
		}
		sp := Span{
			ID: js.SpanID, Name: js.OperationName, Service: j.Processes[js.ProcessID].ServiceName,
			Start: time.UnixMicro(js.StartTime).UTC(), DurationUs: js.Duration, Tags: map[string]string{},
		}
		for _, ref := range js.References {
			if ref.RefType == "CHILD_OF" {
				sp.ParentID = ref.SpanID
			}
		}
		for _, tag := range js.Tags {
			sp.Tags[tag.Key] = fmt.Sprint(tag.Value)
		}
		// VictoriaTraces sets error="unset" on spans without a status, so the
		// presence of the tag says nothing.
		sp.Error = sp.Tags["error"] == "true" || strings.EqualFold(sp.Tags["otel.status_code"], "error")
		if sp.Error {
			t.ErrorCount++
		}
		if i == 0 || js.StartTime < first {
			first = js.StartTime
		}
		last = max(last, js.StartTime+js.Duration)
		t.Spans = append(t.Spans, sp)
	}
	t.Start, t.DurationUs = time.UnixMicro(first).UTC(), last-first
	slices.SortStableFunc(t.Spans, func(a, b Span) int { return a.Start.Compare(b.Start) })
	ids := map[string]bool{}
	for _, sp := range t.Spans {
		ids[sp.ID] = true
	}
	for i := range t.Spans {
		sp := &t.Spans[i]
		sp.OffsetUs = sp.Start.Sub(t.Start).Microseconds()
		// The earliest span without a known parent names the trace.
		if t.Name == "" && !ids[sp.ParentID] {
			t.Name, t.Service = sp.Name, sp.Service
		}
	}
	return t
}

func parseJaeger(body []byte) ([]Trace, error) {
	var resp struct {
		Data []jaegerTrace `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing traces response: %w", err)
	}
	traces := []Trace{}
	for _, j := range resp.Data {
		if len(j.Spans) > 0 {
			traces = append(traces, j.toTrace())
		}
	}
	return traces, nil
}

func (s *Server) getServiceTraces(r *http.Request) (any, error) {
	if s.cfg.Backends.Traces == "" {
		return nil, notConfigured("traces")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	args := url.Values{
		"service": {r.PathValue("service")}, "limit": {strconv.Itoa(traceLimit)},
		"start": {unixMicro(tr.start)}, "end": {unixMicro(tr.end)},
	}
	if v := r.URL.Query().Get("minMs"); v != "" {
		ms, err := strconv.Atoi(v)
		if err != nil || ms < 0 {
			return nil, badRequest("minMs must be a whole number")
		}
		args.Set("minDuration", v+"ms")
	}
	if r.URL.Query().Get("errors") == "1" {
		args.Set("tags", `{"error":"true"}`)
	}
	body, err := s.get(r.Context(), s.cfg.Backends.Traces, "/select/jaeger/api/traces", args)
	if err != nil {
		return nil, err
	}
	traces, err := parseJaeger(body)
	if err != nil {
		return nil, err
	}
	for i := range traces {
		traces[i].Spans = nil
	}
	slices.SortFunc(traces, func(a, b Trace) int { return b.Start.Compare(a.Start) })
	return map[string]any{"traces": traces, "limit": traceLimit}, nil
}

// getTrace returns a trace with its logs. A failing log backend does not hide
// the trace itself.
func (s *Server) getTrace(r *http.Request) (any, error) {
	if s.cfg.Backends.Traces == "" {
		return nil, notConfigured("traces")
	}
	id := r.PathValue("id")
	if !validTraceID.MatchString(id) {
		return nil, badRequest("a trace ID is 16 to 32 hexadecimal characters")
	}
	body, err := s.get(r.Context(), s.cfg.Backends.Traces, "/select/jaeger/api/traces/"+id, nil)
	if err != nil {
		var se *statusError
		if errors.As(err, &se) && se.status == http.StatusNotFound {
			return nil, &apiError{http.StatusNotFound, "trace not found; new traces can take about 30 seconds to appear"}
		}
		return nil, err
	}
	traces, err := parseJaeger(body)
	if err != nil {
		return nil, err
	}
	if len(traces) == 0 {
		return nil, &apiError{http.StatusNotFound, "trace not found; new traces can take about 30 seconds to appear"}
	}
	out := map[string]any{"trace": traces[0], "logs": []Log{}, "warnings": []string{}}
	if s.cfg.Backends.Logs != "" {
		logs, err := s.traceLogs(r.Context(), traces[0])
		if err != nil {
			log.Printf("loading logs for trace %s: %v", id, err)
			out["warnings"] = []string{"Could not load logs for this trace."}
		} else {
			out["logs"] = logs
		}
	}
	return out, nil
}

func (s *Server) traceServices(ctx context.Context, _ timeRange) (map[string]Service, error) {
	body, err := s.get(ctx, s.cfg.Backends.Traces, "/select/jaeger/api/services", nil)
	if err != nil {
		return nil, err
	}
	var resp struct {
		Data []string `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing trace services: %w", err)
	}
	out := map[string]Service{}
	for _, name := range resp.Data {
		out[name] = Service{Name: name}
	}
	return out, nil
}
