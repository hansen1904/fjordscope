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

func TestUsualDurations(t *testing.T) {
	var query, filters, start, end string
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/select/jaeger/") {
			fmt.Fprintf(w, `{"data":[{"processes":{"p1":{"serviceName":"we\"b","tags":[{"key":"deployment.environment.name","value":"prod"}]}},"spans":[
				{"traceID":"%[1]s","spanID":"a","operationName":"GET /","processID":"p1","startTime":1700000000000000,"duration":900,"tags":[{"key":"span.kind","value":"server"},{"key":"http.request.method","value":"GET"}]},
				{"traceID":"%[1]s","spanID":"b","operationName":"GET","processID":"p1","startTime":1700000000000000,"duration":900,"tags":[{"key":"span.kind","value":"server"},{"key":"http.request.method","value":"GET"}]},
				{"traceID":"%[1]s","spanID":"c","operationName":"ReverseProxy","processID":"p1","startTime":1700000000000000,"duration":900,"tags":[{"key":"span.kind","value":"client"},{"key":"http.request.method","value":"GET"}]},
				{"traceID":"%[1]s","spanID":"d","operationName":"SELECT stock","processID":"p1","startTime":1700000000000000,"duration":900,"tags":[{"key":"span.kind","value":"client"}]}]}]}`, traceID)
			return
		}
		r.ParseForm()
		query, filters, start, end = r.Form.Get("query"), strings.Join(r.Form["extra_filters"], " "), r.Form.Get("start"), r.Form.Get("end")
		fmt.Fprintln(w, `{"resource_attr:service.name":"we\"b","name":"GET /","kind":"2","hits":"40","p50":"84000000"}`)
		fmt.Fprintln(w, `{"resource_attr:service.name":"we\"b","name":"GET /","kind":"3","hits":"40","p50":""}`)
		fmt.Fprintln(w, `{"resource_attr:service.name":"we\"b","name":"SELECT stock","kind":"3","hits":"40","p50":"2000000"}`)
		fmt.Fprintln(w, `{"resource_attr:service.name":"we\"b","name":"SELECT stock","kind":"2","hits":"40","p50":"2000000"}`)
	}))
	defer backend.Close()
	cfg := config.Default()
	cfg.Backends = config.Backends{Traces: backend.URL}
	rec := httptest.NewRecorder()
	New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/api/traces/"+traceID+"/usual", nil))
	var got struct{ Usual []Usual }
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != 200 {
		t.Fatalf("%d %v %s", rec.Code, err, rec.Body)
	}
	if want := []Usual{{`we"b`, "GET /", "server", 84000}, {`we"b`, "SELECT stock", "client", 2000}}; fmt.Sprint(got.Usual) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", got.Usual, want)
	}
	for _, want := range []string{`"resource_attr:service.name":in("we\"b")`, `"name":in("GET /","SELECT stock")`, `!status_code:="2"`, `:="prod"`} {
		if !strings.Contains(filters, want) {
			t.Errorf("want %s in %s", want, filters)
		}
	}
	if !strings.Contains(query, "quantile(0.5, duration)") || start != "2023-11-14T21:13:20Z" || end != "2023-11-14T22:13:20Z" {
		t.Errorf("want the median of the hour before the trace, got %s from %s to %s", query, start, end)
	}
}

func TestUsualOfUnknownTrace(t *testing.T) {
	var got traceResponse
	if code := call(t, fakeBackend(t, false).URL, "/api/traces/"+strings.Repeat("0", 32)+"/usual", &got); code != 404 || got.Error == "" {
		t.Errorf("got %d %q", code, got.Error)
	}
}

func TestNoUsualWithoutAPath(t *testing.T) {
	asked := false
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = asked || !strings.HasPrefix(r.URL.Path, "/select/jaeger/")
		fmt.Fprintf(w, `{"data":[{"processes":{"p":{"serviceName":"proxy"}},"spans":[{"traceID":"%s","spanID":"a","operationName":"GET","processID":"p","startTime":1,"duration":5,
			"tags":[{"key":"span.kind","value":"server"},{"key":"http.request.method","value":"GET"}]}]}]}`, traceID)
	}))
	defer backend.Close()
	var got struct{ Usual []Usual }
	if code := call(t, backend.URL, "/api/traces/"+traceID+"/usual", &got); code != 200 || got.Usual == nil || len(got.Usual) != 0 || asked {
		t.Errorf("want an empty list without a query, got %d %v, asked %v", code, got.Usual, asked)
	}
}
