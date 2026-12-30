package config

import "testing"

func TestParse(t *testing.T) {
	c, err := parse([]byte("backends: {logs: 'http://localhost:9428'}\nfields: {service: [svc]}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Fields.Service) != 1 || c.Fields.Service[0] != "svc" {
		t.Errorf("service override not applied: %v", c.Fields.Service)
	}
	if len(c.Fields.TraceID) == 0 {
		t.Error("trace_id default was lost")
	}
	c, err = parse([]byte("backends: {logs: 'http://x'}\nservice_filters: [{key: team, fields: [team, owner]}]"))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.AttributeFilters(); len(got) != 3 || got[2].Key != "team" {
		t.Errorf("want the configured filter after the built-in ones, got %v", got)
	}
	for _, bad := range []string{"", "backends: {logs: localhost}", "backend: {logs: 'http://x'}", "backends: {logs: 'http://x'}\nfields: {service: []}",
		"backends: {logs: 'http://x'}\nservice_filters: [{key: Team, fields: [team]}]",
		"backends: {logs: 'http://x'}\nservice_filters: [{key: env, fields: [team]}]",
		"backends: {logs: 'http://x'}\nservice_filters: [{key: team}]",
		"backends: {logs: 'http://x'}\nservice_filters: [{key: team, fields: [a]}, {key: team, fields: [b]}]"} {
		if _, err := parse([]byte(bad)); err == nil {
			t.Errorf("expected an error for %q", bad)
		}
	}
}
