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

func TestInferredServices(t *testing.T) {
	outgoing := []map[string]string{
		{"span_attr:db.system.name": "postgresql", "span_attr:server.address": "pg-main", "hits": "100", "errors": "10", "p95": "5000000"},
		{"span_attr:db.system": "postgresql", "span_attr:net.peer.name": "pg-main", "hits": "100", "errors": "0", "p95": "9000000"},
		{"span_attr:db.system": "redis", "hits": "5"},
		{"kind": "5", "span_attr:messaging.system": "kafka", "span_attr:messaging.destination.name": "orders", "span_attr:server.address": "broker", "hits": "70"},
		{"kind": "4", "span_attr:messaging.system": "kafka", "span_attr:messaging.destination.name": "orders", "span_attr:server.address": "broker", "hits": "50"},
		{"kind": "5", "span_attr:messaging.system": "kafka", "span_attr:messaging.destination.name": "imports", "hits": "7"},
		{"span_attr:server.address": "stock", "hits": "9"},
		{"span_attr:server.address": "stock.shop.svc.cluster.local", "hits": "9"},
		{"span_attr:server.address": "stock.shop", "hits": "9"},
		{"span_attr:server.address": "stock.example.com", "hits": "9", "ids": `["e1"]`},
		{"span_attr:server.address": "gateway.example.com", "hits": "9", "ids": `["g1","g2"]`},
		{"span_attr:server.address": "legacy.shop", "hits": "9", "ids": `["l1"]`},
		{"span_attr:server.address": "10.1.2.3", "hits": "9"},
		{"span_attr:server.address": "crm", "hits": "9"},
		{"span_attr:peer.service": "stripe", "span_attr:server.address": "api.stripe.com", "hits": "9"},
		{"hits": "9"},
	}
	fail := ""
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		q, filters := r.Form.Get("query"), strings.Join(r.Form["extra_filters"], " ")
		step := "places"
		if strings.Contains(q, "uniq_values(span_id)") {
			step = "outgoing"
		} else if strings.Contains(filters, "parent_span_id") {
			step = "continued"
		}
		if step == fail {
			http.Error(w, "down", http.StatusInternalServerError)
			return
		}
		switch step {
		case "outgoing":
			for _, f := range outgoing {
				b, _ := json.Marshal(f)
				fmt.Fprintln(w, string(b))
			}
		case "continued":
			if !strings.Contains(filters, `"parent_span_id":in("e1","g1","g2","l1")`) {
				t.Errorf("wrong sample: %s", filters)
			}
			fmt.Fprintln(w, `{"parent_span_id":"g2","hits":"1"}`)
		default:
			fmt.Fprintln(w, `{"resource_attr:service.name":"stock","resource_attr:k8s.namespace.name":"shop","hits":"3"}`)
		}
	}))
	defer backend.Close()
	load := func(path string) (rows []string, warnings []string, all []Service) {
		t.Helper()
		var got struct {
			Services []Service
			Warnings []string
		}
		cfg := config.Default()
		cfg.Backends = config.Backends{Traces: backend.URL}
		rec := httptest.NewRecorder()
		New(cfg).Handler().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != 200 {
			t.Fatalf("%d %v %s", rec.Code, err, rec.Body)
		}
		for _, s := range got.Services {
			rows = append(rows, strings.TrimSpace(s.Name+" "+s.Type+" "+s.System))
		}
		return rows, got.Warnings, got.Services
	}

	const path = "/api/services?start=1000&end=2000"
	if rows, _, _ := load(path); fmt.Sprint(rows) != "[stock service]" {
		t.Errorf("want only services unless asked for more, got %v", rows)
	}
	rows, warnings, all := load(path + "&inferred=1")
	want := []string{
		"10.1.2.3 unknown", "crm unknown", "imports queue kafka", "legacy.shop unknown", "orders queue kafka", "pg-main database postgresql",
		"redis database redis", "stock service", "stock.example.com external", "stripe external",
	}
	if strings.Join(rows, "\n") != strings.Join(want, "\n") || len(warnings) != 0 {
		t.Fatalf("got  %q %q\nwant %q", rows, warnings, want)
	}
	if imports, orders := all[2], all[4]; *imports.Rate != 0.007 || *orders.Rate != 0.05 {
		t.Errorf("want messages counted when sent, or when received if nothing sends them: %v %v", *imports.Rate, *orders.Rate)
	}
	if pg := all[5]; *pg.Rate != 0.2 || *pg.ErrorRatio != 0.05 || *pg.P95 != 0.009 || pg.Filter != "span_attr:server.address=pg-main" {
		t.Errorf("want old and new names added up: %v %v %v %s", *pg.Rate, *pg.ErrorRatio, *pg.P95, pg.Filter)
	}
	for _, fail = range []string{"outgoing", "continued"} {
		if rows, warnings, _ := load(path + "&inferred=1"); fmt.Sprint(rows) != "[stock service]" || len(warnings) != 1 {
			t.Errorf("%s fails: got %q %q", fail, rows, warnings)
		}
	}
}

func TestInternalHosts(t *testing.T) {
	namespaces := map[string]bool{"shop": true}
	for host, want := range map[string]bool{
		"crm": true, "crm.shop": true, "crm.shop.svc.cluster.local": true, "crm.shop.svc": true, "nas.lan": true, "LOCALHOST": true,
		"10.0.0.1": true, "127.0.0.1": true, "::1": true, "[fd00::1]": true, "8.8.8.8": false, "2001:4860:4860::8888": false,
		"api.stripe.com": false, "api.stripe.com.": false, "stripe.com": false, "crm.other": false,
	} {
		if got := isInternalHost(host, namespaces); got != want {
			t.Errorf("%s: got %v, want %v", host, got, want)
		}
	}
}
