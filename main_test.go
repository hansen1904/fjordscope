package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hansen1904/fjordscope/internal/config"
)

func TestHealthzNeedsNoDatabase(t *testing.T) {
	cfg := config.Config{}
	cfg.Backends.Logs = "http://127.0.0.1:1"
	rec := httptest.NewRecorder()
	newHandler(cfg).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "ok" {
		t.Fatalf("GET /healthz = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}
}

func TestHealthzOnlyAnswersGet(t *testing.T) {
	rec := httptest.NewRecorder()
	newHandler(config.Config{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/healthz", nil))
	if rec.Code == http.StatusOK {
		t.Fatalf("POST /healthz = 200, want an error")
	}
}
