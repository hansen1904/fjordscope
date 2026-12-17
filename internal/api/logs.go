package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const logLimit = 200

// Log is a log entry with its mapped fields pulled out.
type Log struct {
	Time    time.Time         `json:"time"`
	Message string            `json:"message"`
	Service string            `json:"service"`
	Level   string            `json:"level"`
	TraceID string            `json:"traceId"`
	SpanID  string            `json:"spanId"`
	Fields  map[string]string `json:"fields"`
	// Approximate is set when the entry has no trace ID and was matched on
	// service and time instead.
	Approximate bool `json:"approximate"`
}

// anyField matches entries where at least one of the names equals value.
func anyField(names []string, value string) string {
	parts := make([]string, len(names))
	for i, n := range names {
		parts[i] = strconv.Quote(n) + ":=" + strconv.Quote(value)
	}
	return "(" + strings.Join(parts, " or ") + ")"
}

// noField matches entries where none of the names are present.
func noField(names []string) string {
	parts := make([]string, len(names))
	for i, n := range names {
		parts[i] = strconv.Quote(n) + `:""`
	}
	return "(" + strings.Join(parts, " ") + ")"
}

func (s *Server) searchLogs(ctx context.Context, query, filter string, start, end time.Time) ([]Log, error) {
	body, err := s.query(ctx, s.cfg.Backends.Logs, "/select/logsql/query", url.Values{
		"query": {query}, "extra_filters": {filter}, "limit": {strconv.Itoa(logLimit)},
		"start": {start.UTC().Format(time.RFC3339Nano)}, "end": {end.UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return nil, err
	}
	logs := []Log{}
	err = eachLine(body, func(f map[string]string) { logs = append(logs, s.toLog(f)) })
	return logs, err
}

func (s *Server) toLog(f map[string]string) Log {
	t, _ := time.Parse(time.RFC3339Nano, f["_time"])
	l := Log{
		Time: t, Message: f["_msg"], Fields: f,
		Service: firstField(f, s.cfg.Fields.Service),
		Level:   normalizeLevel(firstField(f, s.cfg.Fields.Level)),
		TraceID: firstField(f, s.cfg.Fields.TraceID),
		SpanID:  firstField(f, s.cfg.Fields.SpanID),
	}
	for _, k := range []string{"_time", "_msg", "_stream", "_stream_id"} {
		delete(f, k)
	}
	return l
}

func normalizeLevel(l string) string {
	l = strings.ToLower(l)
	switch {
	case strings.HasPrefix(l, "err"), strings.HasPrefix(l, "fatal"), strings.HasPrefix(l, "crit"), l == "panic", l == "alert", l == "emergency":
		return "error"
	case strings.HasPrefix(l, "warn"):
		return "warn"
	case strings.HasPrefix(l, "info"), l == "notice":
		return "info"
	case strings.HasPrefix(l, "debug"), strings.HasPrefix(l, "trace"):
		return "debug"
	}
	return l
}

func (s *Server) getServiceLogs(r *http.Request) (any, error) {
	if s.cfg.Backends.Logs == "" {
		return nil, notConfigured("logs")
	}
	tr, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		q = "*"
	}
	logs, err := s.searchLogs(r.Context(), q, anyField(s.cfg.Fields.Service, r.PathValue("service")), tr.start, tr.end)
	if err != nil {
		return nil, err
	}
	sortLogs(logs, true)
	return map[string]any{"logs": logs, "limit": logLimit}, nil
}

// traceLogs returns the entries carrying the trace ID. For services in the
// trace without any such entry, it falls back to entries that have no trace ID
// at all and were written while that service was working on the trace.
func (s *Server) traceLogs(ctx context.Context, t Trace) ([]Log, error) {
	const margin = time.Minute // clocks differ and logs may be written late
	end := t.Start.Add(time.Duration(t.DurationUs) * time.Microsecond)
	logs, err := s.searchLogs(ctx, "*", anyField(s.cfg.Fields.TraceID, t.ID), t.Start.Add(-margin), end.Add(margin))
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, l := range logs {
		seen[l.Service] = true
	}
	for service, w := range t.windows() {
		if seen[service] {
			continue
		}
		filter := anyField(s.cfg.Fields.Service, service) + " " + noField(s.cfg.Fields.TraceID)
		near, err := s.searchLogs(ctx, "*", filter, w.start, w.end)
		if err != nil {
			return nil, err
		}
		for _, l := range near {
			l.Approximate = true
			logs = append(logs, l)
		}
	}
	sortLogs(logs, false)
	return logs, nil
}

func sortLogs(logs []Log, newestFirst bool) {
	slices.SortStableFunc(logs, func(a, b Log) int {
		if newestFirst {
			a, b = b, a
		}
		return a.Time.Compare(b.Time)
	})
}

func (s *Server) logServices(ctx context.Context, tr timeRange) (map[string]Service, error) {
	names := make([]string, len(s.cfg.Fields.Service))
	for i, f := range s.cfg.Fields.Service {
		names[i] = strconv.Quote(f)
	}
	body, err := s.query(ctx, s.cfg.Backends.Logs, "/select/logsql/query", url.Values{
		"query": {"* | stats by (" + strings.Join(names, ", ") + ") count() hits | limit 1000"},
		"start": {tr.start.UTC().Format(time.RFC3339)}, "end": {tr.end.UTC().Format(time.RFC3339)},
	})
	if err != nil {
		return nil, err
	}
	out := map[string]Service{}
	err = eachLine(body, func(f map[string]string) {
		if name := firstField(f, s.cfg.Fields.Service); name != "" {
			out[name] = Service{Name: name}
		}
	})
	return out, err
}

// eachLine decodes newline-delimited JSON objects with string values.
func eachLine(body []byte, fn func(map[string]string)) error {
	sc := bufio.NewScanner(bytes.NewReader(body))
	sc.Buffer(nil, maxResponseSize)
	for sc.Scan() {
		if len(bytes.TrimSpace(sc.Bytes())) == 0 {
			continue
		}
		var f map[string]string
		if err := json.Unmarshal(sc.Bytes(), &f); err != nil {
			return fmt.Errorf("parsing logs response: %w", err)
		}
		fn(f)
	}
	return sc.Err()
}
