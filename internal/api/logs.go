package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const logLimit = 200

// Log is a log entry with its mapped fields pulled out.
type Log struct {
	Time    time.Time `json:"time"`
	Message string    `json:"message"`
	Service string    `json:"service"`
	Level   string    `json:"level"`
	// Environment and Version are empty when the entry does not say.
	Environment string            `json:"environment"`
	Version     string            `json:"version"`
	TraceID     string            `json:"traceId"`
	SpanID      string            `json:"spanId"`
	Fields      map[string]string `json:"fields"`
	// Resource names the fields that say what wrote the entry, rather than what
	// happened. VictoriaLogs uses them to group entries into streams.
	Resource []string `json:"resource"`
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

// streamLabel finds the names in a stream like {service.name="web",env="prod"}.
var streamLabel = regexp.MustCompile(`[{,]([^{},="]+)="`)

func (s *Server) toLog(f map[string]string) Log {
	t, _ := time.Parse(time.RFC3339Nano, f["_time"])
	resource := []string{}
	for _, m := range streamLabel.FindAllStringSubmatch(f["_stream"], -1) {
		if _, ok := f[m[1]]; ok {
			resource = append(resource, m[1])
		}
	}
	l := Log{
		Resource: resource,

		Time: t, Message: f["_msg"], Fields: f,
		Service: firstField(f, s.cfg.Fields.Service),
		Level:   s.level(f),

		Environment: firstField(f, s.cfg.Fields.Environment),
		Version:     firstField(f, s.cfg.Fields.Version),
		TraceID:     firstField(f, s.cfg.Fields.TraceID),
		SpanID:      firstField(f, s.cfg.Fields.SpanID),
	}
	for _, k := range []string{"_time", "_msg", "_stream", "_stream_id"} {
		delete(f, k)
	}
	return l
}

// level reads the level of an entry, and falls back to its severity number.
func (s *Server) level(f map[string]string) string {
	if l := normalizeLevel(firstField(f, s.cfg.Fields.Level)); l != "" {
		return l
	}
	n, err := strconv.Atoi(firstField(f, s.cfg.Fields.SeverityNumber))
	if err != nil || n < 1 || n > 24 {
		return ""
	}
	return severityLevels[(n-1)/4]
}

// severityLevels are the levels of OpenTelemetry's severity numbers, which
// come in groups of four.
var severityLevels = []string{"trace", "debug", "info", "warn", "error", "fatal"}

func normalizeLevel(l string) string {
	l = strings.ToLower(l)
	switch {
	case strings.HasPrefix(l, "fatal"), strings.HasPrefix(l, "crit"), strings.HasPrefix(l, "emerg"), l == "panic", l == "alert":
		return "fatal"
	case strings.HasPrefix(l, "err"):
		return "error"
	case strings.HasPrefix(l, "warn"):
		return "warn"
	case strings.HasPrefix(l, "info"), l == "notice":
		return "info"
	case strings.HasPrefix(l, "debug"):
		return "debug"
	case strings.HasPrefix(l, "trace"):
		return "trace"
	}
	return l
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
		if t.Environment != "" {
			// The same service may run elsewhere. Entries that do not say where
			// they come from are still worth showing.
			filter += " (" + anyField(s.cfg.Fields.Environment, t.Environment) + " or " + noField(s.cfg.Fields.Environment) + ")"
		}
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

// contextEntries is how many entries to show on each side of a log.
const contextEntries = 20

// getLogContext returns the entries written just before and after a moment,
// limited to the ones that match every f=field=value argument.
func (s *Server) getLogContext(r *http.Request) (any, error) {
	if s.cfg.Backends.Logs == "" {
		return nil, notConfigured("logs")
	}
	at, err := time.Parse(time.RFC3339Nano, r.URL.Query().Get("time"))
	if err != nil {
		return nil, badRequest("time must look like 2026-01-31T12:00:00Z")
	}
	sig := s.logSignal()
	var filters []string
	for _, f := range r.URL.Query()["f"] {
		field, value, ok := strings.Cut(f, "=")
		if !ok || field == "" {
			return nil, badRequest("a filter must look like field=value")
		}
		filters = append(filters, s.fieldFilter(sig, field, value))
	}
	if len(filters) == 0 {
		return nil, badRequest("at least one filter is required")
	}
	if env := r.URL.Query().Get("env"); env != allEnvironments {
		filters = append(filters, environmentFilter(sig.environment, env))
	}
	// The end of a range is exclusive and the start is inclusive, so the entry
	// itself comes first in the second half.
	before, err := s.searchLogs(r.Context(), "* | sort by (_time desc) limit "+strconv.Itoa(contextEntries), strings.Join(filters, " "), at.Add(-time.Hour), at.Add(-1))
	if err != nil {
		return nil, err
	}
	after, err := s.searchLogs(r.Context(), "* | sort by (_time) limit "+strconv.Itoa(contextEntries+1), strings.Join(filters, " "), at, at.Add(time.Hour))
	if err != nil {
		return nil, err
	}
	logs := append(before, after...)
	sortLogs(logs, false)
	return map[string]any{"logs": logs}, nil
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
