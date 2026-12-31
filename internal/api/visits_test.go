package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/hansen1904/fjordscope/internal/config"
)

func visitSpan(at int, trace, session, service, path string, status int, more ...string) map[string]string {
	f := map[string]string{
		"start_time_unix_nano": fmt.Sprintf("%d000000000", at), "duration": "50000000", "trace_id": trace, "span_id": "s" + trace, "kind": "2",
		"resource_attr:service.name": service, "span_attr:session.id": session, "span_attr:server.address": service + ".example.com",
		"span_attr:http.request.method": "GET", "span_attr:url.path": path, "span_attr:http.response.status_code": fmt.Sprint(status),
	}
	for i := 0; i+1 < len(more); i += 2 {
		f[more[i]] = more[i+1]
	}
	return f
}

func visitBackend(t *testing.T, rows []map[string]string, forms *[]string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, ok := strings.CutPrefix(r.URL.Path, "/select/jaeger/api/traces/"); ok {
			if strings.HasPrefix(id, "dead") {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
			fmt.Fprintf(w, `{"data":[{"processes":{"p":{"serviceName":"web"}},"spans":[{"traceID":"%s","spanID":"a","operationName":"GET /","processID":"p","startTime":1,"duration":5,
				"tags":[{"key":"span.kind","value":"server"},{"key":"session.id","value":"one"}]}]}]}`, id)
			return
		}
		r.ParseForm()
		filters := strings.Join(r.Form["extra_filters"], " ")
		if strings.Contains(r.Form.Get("query"), "quantile") {
			fmt.Fprintln(w, `{"resource_attr:service.name":"web","name":"GET /","kind":"2","p50":"3000000"}`)
			return
		}
		*forms = append(*forms, filters+" "+r.Form.Get("start")+" "+r.Form.Get("end"))
		for _, f := range rows {
			if strings.Contains(filters, `:="`) && strings.Contains(filters, `"span_attr:session.id":="`) && !strings.Contains(filters, `"span_attr:session.id":="`+f["span_attr:session.id"]+`"`) {
				continue
			}
			b, _ := json.Marshal(f)
			fmt.Fprintln(w, string(b))
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestVisits(t *testing.T) {
	const base = 1_700_000_000
	id := func(n int) string { return fmt.Sprintf("%016x", n) }
	rows := []map[string]string{
		visitSpan(base+70, id(4), "one", "bread", "/recipes/rye", 500, "status_code", "2"),
		visitSpan(base+60, id(3), "one", "bread", "/", 304),
		visitSpan(base+1, id(2), "one", "web", "/logo.svg", 404),
		visitSpan(base, id(1), "one", "web", "/", 200),
		visitSpan(base+1, id(1), "one", "internal", "/", 200),
		visitSpan(base-9000, id(5), "old", "web", "/", 200),
		visitSpan(base+9000, id(6), "later", "web", "/", 200),
	}
	var forms []string
	backend := visitBackend(t, rows, &forms).URL
	window := fmt.Sprintf("start=%d&end=%d", base+30, base+90)

	var list struct {
		Visits    []Visit
		Truncated bool
	}
	if code := call(t, backend, "/api/visits?env=prod&"+window, &list); code != 200 || len(list.Visits) != 1 || list.Truncated {
		t.Fatalf("want only the visit inside the range, got %d %+v", code, list)
	}
	v := list.Visits[0]
	if v.ID != "one" || v.Requests != 4 || v.Failed != 2 || !v.Error || v.Start.Unix() != base || v.End.Sub(v.Start) != 70*time.Second+50*time.Millisecond {
		t.Errorf("wrong visit: %+v", v)
	}
	if got, want := fmt.Sprint(v.Services, v.Pages), "[web bread] [web.example.com/ bread.example.com/ bread.example.com/recipes/rye]"; got != want {
		t.Errorf("got %s, want %s", got, want)
	}
	from, to := time.Unix(base+30, 0).Add(-visitReach).UTC().Format(time.RFC3339), time.Unix(base+90, 0).Add(visitReach).UTC().Format(time.RFC3339)
	for _, want := range []string{`kind:="2"`, `("span_attr:session.id":*)`, `"resource_attr:deployment.environment.name":="prod"`, from, to} {
		if !strings.Contains(forms[0], want) {
			t.Errorf("want %s in %s", want, forms[0])
		}
	}

	var one struct {
		Visit    Visit
		Requests []VisitRequest
	}
	if code := call(t, backend, "/api/visits/one?"+window, &one); code != 200 || len(one.Requests) != 4 {
		t.Fatalf("got %d %+v", code, one)
	}
	var got []string
	for _, r := range one.Requests {
		got = append(got, fmt.Sprintf("%s%s %d %v", r.Service, r.Path, r.Status, r.Page))
	}
	if want := "web/ 200 true, web/logo.svg 404 false, bread/ 304 true, bread/recipes/rye 500 true"; strings.Join(got, ", ") != want {
		t.Errorf("got  %q\nwant %q", strings.Join(got, ", "), want)
	}
	if one.Requests[0].Time != "2023-11-14T22:13:20.000000000Z" {
		t.Errorf("the time must match the one in the traces list, got %s", one.Requests[0].Time)
	}

	var failure traceResponse
	if code := call(t, backend, `/api/visits/x%22%20or%20%2A?`+window, &failure); code != 404 || !strings.Contains(forms[len(forms)-1], `"span_attr:session.id":="x\" or *"`) {
		t.Errorf("want the ID quoted and nothing found, got %d %s", code, forms[len(forms)-1])
	}
}

func TestVisitTraces(t *testing.T) {
	var forms []string
	rows := []map[string]string{visitSpan(1_700_000_000, "00000000000000aa", "one", "web", "/", 200), visitSpan(1_700_000_005, "dead0000000000aa", "one", "web", "/b", 200)}
	backend := visitBackend(t, rows, &forms).URL
	var got struct {
		Traces    []Trace
		Usual     []Usual
		Truncated bool
	}
	if code := call(t, backend, "/api/visits/one/traces?start=1699999990&end=1700000090", &got); code != 200 || len(got.Traces) != 1 || !got.Truncated {
		t.Fatalf("want the stored trace, and a sign that one is missing: %d %+v", code, got)
	}
	if len(got.Usual) != 1 || got.Usual[0].P50Us != 3000 || got.Usual[0].Kind != "server" {
		t.Errorf("wrong usual: %+v", got.Usual)
	}
	var trace struct{ Session string }
	if call(t, backend, "/api/traces/00000000000000aa", &trace); trace.Session != "one" {
		t.Errorf("want the visit of the trace, got %q", trace.Session)
	}
}

func TestVisitsNeedAField(t *testing.T) {
	cfg := config.Default()
	cfg.Backends.Traces, cfg.Fields.Session = "http://127.0.0.1:1", nil
	rec := httptest.NewRecorder()
	New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/api/visits", nil))
	if want := `{"truncated":false,"visits":[]}`; strings.TrimSpace(rec.Body.String()) != want {
		t.Errorf("got %s, want %s", rec.Body, want)
	}
}

func TestIsPage(t *testing.T) {
	for _, tc := range []struct {
		method, path string
		status       int
		want         bool
	}{
		{"GET", "/", 200, true}, {"", "/about", 0, true}, {"GET", "/about.html", 200, true}, {"GET", "/about/", 304, true}, {"GET", "/nope", 404, true},
		{"GET", "/a.css", 200, false}, {"GET", "/old", 301, false}, {"POST", "/contact", 200, false}, {"GET", "/api/health", 200, false}, {"GET", "/cdn-cgi/trace", 200, false},
	} {
		if got := isPage(tc.method, tc.path, tc.status); got != tc.want {
			t.Errorf("%s %s %d: got %v", tc.method, tc.path, tc.status, got)
		}
	}
}

func TestPagesReportWhatHappenedOnThem(t *testing.T) {
	const base = 1_700_000_000
	page, file := fmt.Sprintf("%032x", 1), fmt.Sprintf("%032x", 2)
	rows := []map[string]string{visitSpan(base, page, "one", "web", "/", 200), visitSpan(base+1, file, "one", "web", "/a.css", 200)}
	var forms []string
	traces := visitBackend(t, rows, &forms).URL
	var query, filters, end string
	status := http.StatusOK
	logs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		query, filters, end = r.Form.Get("query"), r.Form.Get("extra_filters"), r.Form.Get("end")
		w.WriteHeader(status)
		for _, f := range []map[string]string{
			{"event_name": "app.widget.click", "_time": "2023-11-14T22:13:30Z", "trace_id": page, "app.widget.name": "Menu"},
			{"event_name": "app.widget.click", "_time": "2023-11-14T22:13:25Z", "trace_id": page, "app.widget.name": "Rye", "page.click.target": "/rye"},
			{"event_name": "page.visible", "trace_id": page, "page.visible_ms": "4000"},
			{"event_name": "page.visible", "trace_id": page, "page.visible_ms": "2500"},
			{"event_name": "page.visible", "trace_id": page, "page.visible_ms": "-9"},
			{"event_name": "page.load", "trace_id": page, "page.load.first_byte_ms": "20", "page.load.finished_ms": "480"},
		} {
			b, _ := json.Marshal(f)
			fmt.Fprintln(w, string(b))
		}
	}))
	t.Cleanup(logs.Close)
	cfg := config.Default()
	cfg.Backends = config.Backends{Traces: traces, Logs: logs.URL}
	read := func() []VisitRequest {
		t.Helper()
		rec := httptest.NewRecorder()
		New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", fmt.Sprintf("/api/visits/one?start=%d&end=%d", base-10, base+90), nil))
		var got struct{ Requests []VisitRequest }
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != 200 || len(got.Requests) != 2 {
			t.Fatalf("got %d %v %s", rec.Code, err, rec.Body)
		}
		return got.Requests
	}

	got := read()
	v := got[0].View
	if v == nil || v.VisibleMs != 6500 || v.Load == nil || *v.Load != (PageLoad{20, 0, 480}) || len(v.Clicks) != 2 || v.Clicks[0].Target != "/rye" || v.Clicks[1].Name != "Menu" {
		t.Errorf("wrong view: %+v", v)
	}
	if got[1].View != nil {
		t.Errorf("a file has no view, got %+v", got[1].View)
	}
	if !strings.Contains(query, `"event_name":in("app.widget.click","page.load","page.visible")`) || !strings.Contains(filters, `"trace_id":in("`+page+`")`) || strings.Contains(filters, file) || end != "2023-11-15T02:13:21.05Z" {
		t.Errorf("wrong query: %s %s %s", query, filters, end)
	}

	status = http.StatusInternalServerError
	if got := read(); got[0].View != nil {
		t.Errorf("want the visit without views when the logs can't be read, got %+v", got[0].View)
	}
}
