package api

import (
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

var validTraceID = regexp.MustCompile(`^[0-9a-fA-F]{16,32}$`)

type Span struct {
	ID         string    `json:"id"`
	ParentID   string    `json:"parentId"`
	Service    string    `json:"service"`
	Name       string    `json:"name"`
	Start      time.Time `json:"start"`
	OffsetUs   int64     `json:"offsetUs"` // from the start of the trace
	DurationUs int64     `json:"durationUs"`
	Error      bool      `json:"error"`
	// ErrorStart is set on a failed span without a failed child: the error
	// started here, and the spans above only passed it on.
	ErrorStart bool `json:"errorStart"`
	// Kind is server, client, producer, consumer or internal.
	Kind          string `json:"kind"`
	Status        string `json:"status"` // OK, Error or Unset
	StatusMessage string `json:"statusMessage"`
	// MissingParent is set when the span names a parent that is not stored.
	MissingParent bool              `json:"missingParent"`
	Attributes    map[string]string `json:"attributes"`
	Resource      map[string]string `json:"resource"`
	Events        []Event           `json:"events"`
	Links         []Link            `json:"links"`
}

// Event is something that happened during a span, such as an exception.
type Event struct {
	Name       string            `json:"name"`
	Time       time.Time         `json:"time"`
	Attributes map[string]string `json:"attributes"`
}

// Link points to a related span, usually in another trace.
type Link struct {
	TraceID string `json:"traceId"`
	SpanID  string `json:"spanId"`
}

type Trace struct {
	ID         string    `json:"id"`
	Service    string    `json:"service"`
	Name       string    `json:"name"`
	Start      time.Time `json:"start"`
	DurationUs int64     `json:"durationUs"`
	SpanCount  int       `json:"spanCount"`
	ErrorCount int       `json:"errorCount"`
	// Environment is where the first span ran.
	Environment string `json:"environment"`
	Spans       []Span `json:"spans,omitempty"`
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

type jaegerTags []struct {
	Key   string `json:"key"`
	Value any    `json:"value"`
}

func (tags jaegerTags) toMap() map[string]string {
	out := make(map[string]string, len(tags))
	for _, t := range tags {
		switch v := t.Value.(type) {
		case float64:
			out[t.Key] = strconv.FormatFloat(v, 'f', -1, 64)
		default:
			out[t.Key] = fmt.Sprint(v)
		}
	}
	return out
}

type jaegerTrace struct {
	TraceID   string `json:"traceID"`
	Processes map[string]struct {
		ServiceName string     `json:"serviceName"`
		Tags        jaegerTags `json:"tags"`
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
			TraceID string `json:"traceID"`
			SpanID  string `json:"spanID"`
		} `json:"references"`
		Tags jaegerTags `json:"tags"`
		Logs []struct {
			Timestamp int64      `json:"timestamp"`
			Fields    jaegerTags `json:"fields"`
		} `json:"logs"`
	} `json:"spans"`
}

func (j jaegerTrace) toTrace(environment []string) Trace {
	t := Trace{ID: j.TraceID, SpanCount: len(j.Spans)}
	var first, last int64
	for i, js := range j.Spans {
		if t.ID == "" {
			t.ID = js.TraceID
		}
		process := j.Processes[js.ProcessID]
		sp := Span{
			ID: js.SpanID, Name: js.OperationName, Service: process.ServiceName,
			Start: time.UnixMicro(js.StartTime).UTC(), DurationUs: js.Duration,
			Attributes: js.Tags.toMap(), Resource: process.Tags.toMap(), Events: []Event{}, Links: []Link{},
		}
		sp.Resource["service.name"] = sp.Service
		for _, ref := range js.References {
			if ref.RefType == "CHILD_OF" && sp.ParentID == "" && (ref.TraceID == "" || ref.TraceID == js.TraceID) {
				sp.ParentID = ref.SpanID
			} else if ref.SpanID != "" {
				sp.Links = append(sp.Links, Link{ref.TraceID, ref.SpanID})
			}
		}
		for _, l := range js.Logs {
			ev := Event{Time: time.UnixMicro(l.Timestamp).UTC(), Attributes: l.Fields.toMap()}
			ev.Name = ev.Attributes["event"]
			delete(ev.Attributes, "event")
			sp.Events = append(sp.Events, ev)
		}
		sp.setStatus()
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
	ids, failedChild := map[string]bool{}, map[string]bool{}
	for _, sp := range t.Spans {
		ids[sp.ID] = true
		if sp.Error {
			failedChild[sp.ParentID] = true
		}
	}
	for i := range t.Spans {
		sp := &t.Spans[i]
		sp.OffsetUs = sp.Start.Sub(t.Start).Microseconds()
		sp.ErrorStart = sp.Error && !failedChild[sp.ID]
		sp.MissingParent = sp.ParentID != "" && !ids[sp.ParentID]
		// The earliest span without a known parent names the trace.
		if t.Name == "" && !ids[sp.ParentID] {
			t.Name, t.Service = sp.Name, sp.Service
			t.Environment = firstField(sp.Resource, environment)
		}
	}
	return t
}

// setStatus moves the fields that Jaeger keeps among the attributes to their
// own place.
func (sp *Span) setStatus() {
	a := sp.Attributes
	// VictoriaTraces sets error="unset" on spans without a status, so the
	// presence of the attribute says nothing.
	sp.Error = a["error"] == "true" || strings.EqualFold(a["otel.status_code"], "error")
	sp.Status = "Unset"
	if sp.Error {
		sp.Status = "Error"
	} else if a["error"] == "false" || strings.EqualFold(a["otel.status_code"], "ok") {
		sp.Status = "OK"
	}
	sp.StatusMessage = firstField(a, []string{"otel.status_description", "error_msg", "status_message"})
	sp.Kind = a["span.kind"]
	for _, k := range []string{"error", "otel.status_code", "otel.status_description", "error_msg", "span.kind"} {
		delete(a, k)
	}
}

func (s *Server) parseJaeger(body []byte) ([]Trace, error) {
	var resp struct {
		Data []jaegerTrace `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("parsing traces response: %w", err)
	}
	traces := []Trace{}
	for _, j := range resp.Data {
		if len(j.Spans) > 0 {
			traces = append(traces, j.toTrace(s.cfg.Fields.Environment))
		}
	}
	return traces, nil
}

// getTrace returns a trace with its logs. A failing log backend does not hide
// the trace itself.
func (s *Server) getTrace(r *http.Request) (any, error) {
	t, err := s.loadTrace(r)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"trace": t, "logs": []Log{}, "warnings": []string{}}
	if s.cfg.Backends.Logs != "" {
		logs, err := s.traceLogs(r.Context(), t)
		if err != nil {
			log.Printf("loading logs for trace %s: %v", t.ID, err)
			out["warnings"] = []string{"Could not load logs for this trace."}
		} else {
			out["logs"] = logs
		}
	}
	return out, nil
}

func (s *Server) loadTrace(r *http.Request) (Trace, error) {
	if s.cfg.Backends.Traces == "" {
		return Trace{}, notConfigured("traces")
	}
	id := r.PathValue("id")
	if !validTraceID.MatchString(id) {
		return Trace{}, badRequest("a trace ID is 16 to 32 hexadecimal characters")
	}
	body, err := s.get(r.Context(), s.cfg.Backends.Traces, "/select/jaeger/api/traces/"+id, nil)
	if err != nil {
		var se *statusError
		if errors.As(err, &se) && se.status == http.StatusNotFound {
			return Trace{}, &apiError{http.StatusNotFound, "trace not found; new traces can take about 30 seconds to appear"}
		}
		return Trace{}, err
	}
	traces, err := s.parseJaeger(body)
	if err != nil {
		return Trace{}, err
	}
	if len(traces) == 0 {
		return Trace{}, &apiError{http.StatusNotFound, "trace not found; new traces can take about 30 seconds to appear"}
	}
	return traces[0], nil
}

const (
	usualWindow   = time.Hour
	usualMinSpans = 10
	usualLimit    = 1000
)

var spanKinds = map[string]string{"1": "internal", "2": "server", "3": "client", "4": "producer", "5": "consumer"}

type Usual struct {
	Service string `json:"service"`
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	P50Us   int64  `json:"p50Us"`
}

func (s *Server) getUsual(r *http.Request) (any, error) {
	t, err := s.loadTrace(r)
	if err != nil {
		return nil, err
	}
	services, names := map[string]bool{}, map[string]bool{}
	for _, sp := range t.Spans {
		services[sp.Service], names[sp.Name] = true, true
	}
	env := t.Environment
	if env == "" {
		env = noEnvironment
	}
	sig := s.spanSignal()
	body, err := s.query(r.Context(), sig.backend, "/select/logsql/query", url.Values{
		"query": {fmt.Sprintf(`* | stats by (%q, "name", "kind") count() hits, quantile(0.5, duration) p50 | filter hits:>=%d | sort by (hits desc) limit %d`,
			spanService, usualMinSpans, usualLimit)},
		"extra_filters": {sig.base, `!status_code:="2"`, inValues(spanService, services), inValues("name", names), environmentFilter(sig.environment, env)},
		"start":         {t.Start.Add(-usualWindow).Format(time.RFC3339Nano)}, "end": {t.Start.Format(time.RFC3339Nano)},
	})
	if err != nil {
		return nil, err
	}
	out := []Usual{}
	err = eachLine(body, func(f map[string]string) {
		ns, err := strconv.ParseFloat(f["p50"], 64)
		if err != nil {
			return
		}
		kind := f["kind"]
		if k, ok := spanKinds[kind]; ok {
			kind = k
		}
		out = append(out, Usual{f[spanService], f["name"], kind, int64(ns / 1000)})
	})
	return map[string]any{"usual": out}, err
}

func inValues(field string, values map[string]bool) string {
	quoted := make([]string, 0, len(values))
	for v := range values {
		quoted = append(quoted, strconv.Quote(v))
	}
	slices.Sort(quoted)
	return strconv.Quote(field) + ":in(" + strings.Join(quoted, ",") + ")"
}
