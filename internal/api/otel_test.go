package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/hansen1904/fjordscope/internal/config"
)

func TestLevels(t *testing.T) {
	s := New(config.Default())
	for _, tc := range []struct{ level, number, want string }{
		{"FATAL", "", "fatal"}, {"critical", "", "fatal"}, {"ERR", "", "error"}, {"Warning", "", "warn"}, {"notice", "", "info"},
		{"TRACE", "", "trace"}, {"DEBUG2", "", "debug"},
		{"", "21", "fatal"}, {"", "17", "error"}, {"", "12", "info"}, {"", "1", "trace"}, {"", "0", ""}, {"", "x", ""},
		{"info", "17", "info"}, // the text wins
	} {
		if got := s.level(map[string]string{"severity_text": tc.level, "severity_number": tc.number}); got != tc.want {
			t.Errorf("level %q number %q: got %q, want %q", tc.level, tc.number, got, tc.want)
		}
	}
}

func TestLogResource(t *testing.T) {
	l := New(config.Default()).toLog(map[string]string{
		"_stream": `{service.name="web",note="a=b,c=\"d\"",gone="x"}`, "service.name": "web", "note": `a=b,c="d"`, "order": "1",
	})
	if got := fmt.Sprint(l.Resource); got != "[service.name note]" {
		t.Errorf("got %s", got)
	}
}

func TestTraceDetails(t *testing.T) {
	// The root passed on an error from its child, and a third span lost its parent.
	body := `{"data":[{"traceID":"t1","processes":{"p1":{"serviceName":"web","tags":[{"key":"deployment.environment.name","value":"prod"}]}},"spans":[
		{"traceID":"t1","spanID":"a","operationName":"root","processID":"p1","startTime":1000,"duration":900,"tags":[{"key":"error","value":"true"},{"key":"span.kind","value":"server"}]},
		{"traceID":"t1","spanID":"b","operationName":"child","processID":"p1","startTime":1100,"duration":100,
			"references":[{"refType":"FOLLOWS_FROM","traceID":"t2","spanID":"x"},{"refType":"CHILD_OF","traceID":"t1","spanID":"a"}],
			"tags":[{"key":"error","value":"true"},{"key":"http.response.status_code","value":502}],
			"logs":[{"timestamp":1150,"fields":[{"key":"event","value":"exception"},{"key":"exception.type","value":"Timeout"}]}]},
		{"traceID":"t1","spanID":"c","operationName":"lost","processID":"p1","startTime":1200,"duration":10,"references":[{"refType":"CHILD_OF","traceID":"t1","spanID":"gone"}],"tags":[{"key":"error","value":"unset"}]}]}]}`
	traces, err := New(config.Default()).parseJaeger([]byte(body))
	if err != nil || len(traces) != 1 {
		t.Fatalf("got %d traces, %v", len(traces), err)
	}
	tr := traces[0]
	root, child, lost := tr.Spans[0], tr.Spans[1], tr.Spans[2]
	if tr.Environment != "prod" || root.Resource["deployment.environment.name"] != "prod" {
		t.Errorf("resource attributes are missing: %+v", tr)
	}
	if !root.Error || root.ErrorStart || !child.ErrorStart || lost.Error {
		t.Errorf("the error started in the child: %+v %+v %+v", root, child, lost)
	}
	if root.Kind != "server" || root.Status != "Error" || lost.Status != "Unset" || len(root.Attributes) != 0 {
		t.Errorf("kind and status belong outside the attributes: %+v", root)
	}
	if len(child.Events) != 1 || child.Events[0].Name != "exception" || child.Events[0].Attributes["exception.type"] != "Timeout" {
		t.Errorf("wrong events: %+v", child.Events)
	}
	if child.ParentID != "a" || len(child.Links) != 1 || child.Links[0] != (Link{"t2", "x"}) {
		t.Errorf("wrong parent or links: %+v", child)
	}
	if child.Attributes["http.response.status_code"] != "502" {
		t.Errorf("numbers should be kept as written: %+v", child.Attributes)
	}
	if root.MissingParent || child.MissingParent || !lost.MissingParent {
		t.Errorf("only the last span is missing its parent")
	}
}

// TestServices checks that a service is listed once per environment, with the
// signals merged, even when each backend uses other field names.
func TestServices(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.FormValue("query")
		switch {
		case strings.HasPrefix(q, "name:*"):
			fmt.Fprintln(w, `{"resource_attr:service.name":"pay","resource_attr:deployment.environment.name":"prod","resource_attr:k8s.namespace.name":"payments","resource_attr:service.namespace":"shop","resource_attr:telemetry.sdk.language":"java","resource_attr:team":"money","hits":"3"}`)
		case strings.HasPrefix(q, "*"):
			fmt.Fprintln(w, `{"app":"pay","env":"prod","telemetry.sdk.language":"go","hits":"3"}`)
			fmt.Fprintln(w, `{"app":"cron","k8s.namespace.name":"batch","hits":"1"}`)
			fmt.Fprintln(w, `{"app":"cron","k8s.namespace.name":"jobs","hits":"4"}`)
			fmt.Fprintln(w, `{"app":"mailer","telemetry.sdk.language":"go","owner":"post","hits":"2"}`)
		default:
			value := "8"
			if strings.Contains(q, "status_code") {
				value = "2"
			}
			fmt.Fprintf(w, `{"data":{"result":[
				{"metric":{"service_name":"pay","deployment_environment_name":"prod"},"value":[2000,"%s"]},
				{"metric":{"job":"pay","env":"staging","k8s_namespace_name":"payments-staging","team":"money"},"value":[2000,"%s"]}]}}`, value, value)
		}
	}))
	defer backend.Close()
	cfg := config.Default()
	cfg.Backends = config.Backends{Metrics: backend.URL, Logs: backend.URL, Traces: backend.URL}
	cfg.ServiceFilters = []config.ServiceFilter{{Key: "team", Fields: []string{"team", "owner"}}}
	load := func(path string, into any) {
		t.Helper()
		rec := httptest.NewRecorder()
		New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if err := json.Unmarshal(rec.Body.Bytes(), into); err != nil || rec.Code != 200 {
			t.Fatalf("%s: %d %v %s", path, rec.Code, err, rec.Body)
		}
	}
	var list struct{ Services []Service }
	load("/api/services?start=1000&end=2000", &list)
	var rows []string
	for _, s := range list.Services {
		rows = append(rows, fmt.Sprint(s.Name, "/", s.Environment, s.Signals, s.Rate != nil, " instrumented=", s.Instrumented, " ns=", s.Namespace, " ", s.Attributes, " ", s.Type))
	}
	want := "cron/[logs] false instrumented=false ns=jobs map[] logs" +
		" mailer/[logs] false instrumented=true ns= map[language:[go] team:[post]] service" +
		" pay/prod[metrics traces logs] true instrumented=true ns=payments map[language:[go java] service-namespace:[shop] team:[money]] service" +
		" pay/staging[metrics] true instrumented=true ns=payments-staging map[team:[money]] service"
	if got := strings.Join(rows, " "); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	if r := list.Services[2].ErrorRatio; r == nil || *r != 0.25 {
		t.Errorf("want an error ratio of 0.25, got %v", r)
	}
	for env, want := range map[string]int{"prod": 1, noEnvironment: 2, "nowhere": 0} {
		if load("/api/services?start=1000&end=2000&env="+env, &list); len(list.Services) != want {
			t.Errorf("env %s: got %d services, want %d", env, len(list.Services), want)
		}
	}
	var names struct {
		Services, Instrumented, Environments []string
		NotSet                               bool
	}
	load("/api/names?start=1000&end=2000", &names)
	if fmt.Sprint(names) != "{[cron mailer pay] [mailer pay] [prod staging] true}" {
		t.Errorf("wrong names: %v", names)
	}
	var status map[string]string
	cfg.Backends.Logs, cfg.Backends.Traces = "http://127.0.0.1:1", ""
	load("/api/status", &status)
	if fmt.Sprint(status) != "map[logs:failed metrics:connected traces:off]" {
		t.Errorf("wrong status: %v", status)
	}
}

// TestRateQueries guards against rate(), which counts a release twice: the
// series of the old and the new version both count as if they ran all along.
func TestRateQueries(t *testing.T) {
	var mu sync.Mutex
	var queries []string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		queries = append(queries, r.FormValue("query"))
		fmt.Fprintln(w, `{"data":{"result":[]}}`)
	}))
	defer backend.Close()
	cfg := config.Default()
	cfg.Backends = config.Backends{Metrics: backend.URL}
	for _, path := range []string{"/api/services", "/api/services/pay/metrics"} {
		New(cfg).Handler().ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", path+"?start=1000&end=2000", nil))
	}
	if all := strings.Join(queries, "\n"); strings.Contains(all, "rate(") || !strings.Contains(all, "increase(") {
		t.Errorf("want increase instead of rate:\n%s", all)
	}
}

func TestLogContextStaysInEnvironment(t *testing.T) {
	var query string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		query = fmt.Sprint(r.Form)
	}))
	defer backend.Close()
	cfg := config.Default()
	cfg.Backends = config.Backends{Logs: backend.URL}
	New(cfg).Handler().ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/logs/context?time=2026-01-31T12:00:00Z&f=service=pay&env=prod", nil))
	if !strings.Contains(query, `:="prod"`) || !strings.Contains(query, `:="pay"`) {
		t.Errorf("want both filters in the query, got %s", query)
	}
}
