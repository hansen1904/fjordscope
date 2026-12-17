package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hansen1904/fjordscope/internal/config"
)

const traceID = "0af7651916cd43dd8448eb211c80319c"

// fakeBackend serves one trace: web calls pay and stock. stock logs without a trace ID.
func fakeBackend(t *testing.T, logsFail bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/select/jaeger/api/traces/" + traceID:
			span := func(id, parent, proc, errTag string, start, dur int) string {
				return fmt.Sprintf(`{"traceID":"%s","spanID":"%s","operationName":"op","processID":"%s","startTime":%d,"duration":%d,
					"references":[{"refType":"CHILD_OF","spanID":"%s"}],"tags":[{"key":"error","value":"%s"}]}`,
					traceID, id, proc, 1_700_000_000_000_000+start, dur, parent, errTag)
			}
			fmt.Fprintf(w, `{"data":[{"processes":{"p1":{"serviceName":"pay"},"p2":{"serviceName":"web"},"p3":{"serviceName":"stock"}},"spans":[%s,%s,%s]}]}`,
				span("b", "a", "p1", "true", 100, 50), span("a", "", "p2", "unset", 0, 1000), span("c", "a", "p3", "unset", 200, 10))
		case "/select/logsql/query":
			if logsFail {
				http.Error(w, "secret internal detail", http.StatusInternalServerError)
				return
			}
			filter := r.FormValue("extra_filters")
			switch {
			case strings.Contains(filter, `"traceId":="`+traceID+`"`):
				fmt.Fprintln(w, `{"_time":"2023-11-14T22:13:20.0001Z","_msg":"otel","service.name":"web","trace_id":"`+traceID+`","severity_text":"INFO"}`)
				fmt.Fprintln(w, `{"_time":"2023-11-14T22:13:20.00015Z","_msg":"legacy","app":"pay","traceId":"`+traceID+`","level":"ERR"}`)
			case strings.Contains(filter, `"service_name":="stock"`) && strings.Contains(filter, `"trace_id":""`):
				fmt.Fprintln(w, `{"_time":"2023-11-14T22:13:20.0002Z","_msg":"plain","service_name":"stock"}`)
			default:
				t.Errorf("unexpected log filter %s", filter)
			}
		default:
			http.Error(w, "not found", http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func call(t *testing.T, backend, path string, into any) int {
	t.Helper()
	cfg := config.Default()
	cfg.Backends.Logs, cfg.Backends.Traces = backend, backend
	rec := httptest.NewRecorder()
	New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	if err := json.Unmarshal(rec.Body.Bytes(), into); err != nil {
		t.Fatalf("%s: %v in %s", path, err, rec.Body)
	}
	return rec.Code
}

type traceResponse struct {
	Trace    Trace
	Logs     []Log
	Warnings []string
	Error    string
}

func TestTraceLinksDifferentlyNamedLogs(t *testing.T) {
	var got traceResponse
	if code := call(t, fakeBackend(t, false).URL, "/api/traces/"+traceID, &got); code != 200 {
		t.Fatalf("status %d: %s", code, got.Error)
	}
	if got.Trace.Service != "web" || got.Trace.SpanCount != 3 || got.Trace.DurationUs != 1000 {
		t.Errorf("wrong summary: %+v", got.Trace)
	}
	if got.Trace.ErrorCount != 1 {
		t.Errorf(`error="unset" must not count as a failure; got %d failures`, got.Trace.ErrorCount)
	}
	if len(got.Logs) != 3 {
		t.Fatalf("want 3 logs, got %+v", got.Logs)
	}
	legacy, plain := got.Logs[1], got.Logs[2]
	if legacy.Service != "pay" || legacy.Level != "error" || legacy.TraceID != traceID || legacy.Approximate {
		t.Errorf("legacy fields not mapped: %+v", legacy)
	}
	if plain.Service != "stock" || !plain.Approximate {
		t.Errorf("log without a trace ID should be matched approximately: %+v", plain)
	}
}

func TestTraceSurvivesLogFailure(t *testing.T) {
	var got traceResponse
	if code := call(t, fakeBackend(t, true).URL, "/api/traces/"+traceID, &got); code != 200 {
		t.Fatalf("status %d", code)
	}
	if got.Trace.SpanCount != 3 || len(got.Warnings) != 1 || strings.Contains(got.Warnings[0], "secret") {
		t.Errorf("want the trace and one generic warning, got %+v", got)
	}
}

func TestErrors(t *testing.T) {
	url := fakeBackend(t, false).URL
	for path, want := range map[string]int{
		"/api/traces/not-hex":                      400,
		"/api/traces/" + strings.Repeat("0", 32):   404,
		"/api/services/a/logs?start=2&end=1":       400,
		"/api/services/a/logs?start=1&end=9999999": 400,
		"/api/services/a/traces?minMs=x":           400,
		"/api/services/a/metrics":                  404, // not configured
		"/api/nope":                                404,
	} {
		var got traceResponse
		if code := call(t, url, path, &got); code != want || got.Error == "" {
			t.Errorf("%s: got %d %q, want %d", path, code, got.Error, want)
		}
	}
}

func TestQueryEscaping(t *testing.T) {
	s := New(config.Config{Fields: config.Fields{Service: []string{"service.name", "app"}}})
	evil := `x"} or {a="b`
	if got, want := s.selector(evil, `c="d"`), `{service_name="x\"} or {a=\"b",c="d" or app="x\"} or {a=\"b",c="d"}`; got != want {
		t.Errorf("selector:\n got %s\nwant %s", got, want)
	}
	if got, want := anyField([]string{"a.b", "c"}, `x" or *`), `("a.b":="x\" or *" or "c":="x\" or *")`; got != want {
		t.Errorf("anyField:\n got %s\nwant %s", got, want)
	}
}
