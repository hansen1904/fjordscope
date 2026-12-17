// Package web embeds the built frontend.
package web

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:dist
var dist embed.FS

// Handler serves the UI. The UI uses hash routes, so no fallback is needed.
func Handler() http.Handler {
	files, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	server := http.FileServerFS(files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		if _, err := fs.Stat(files, "index.html"); err != nil {
			http.Error(w, "The UI has not been built. Run: cd web && npm ci && npm run build", http.StatusNotFound)
			return
		}
		server.ServeHTTP(w, r)
	})
}
