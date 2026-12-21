// Command fjordscope serves the Fjordscope UI and API.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/hansen1904/fjordscope/internal/api"
	"github.com/hansen1904/fjordscope/internal/config"
	"github.com/hansen1904/fjordscope/web"
)

func main() {
	configPath := flag.String("config", "fjordscope.yml", "path to the configuration file")
	listen := flag.String("listen", "127.0.0.1:8080", "address to listen on; Fjordscope has no login of its own")
	flag.Parse()

	cfg, err := config.Load(*configPath)
	if err != nil {
		log.Fatalf("loading %s: %v", *configPath, err)
	}
	srv := &http.Server{Addr: *listen, Handler: newHandler(cfg), ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Printf("Fjordscope is listening on http://%s", *listen)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// newHandler serves the API, the UI and /healthz. /healthz does not contact the
// databases, so a slow database never gets Fjordscope restarted.
func newHandler(cfg config.Config) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.Handle("/api/", api.New(cfg).Handler())
	mux.Handle("/", web.Handler())
	return mux
}
