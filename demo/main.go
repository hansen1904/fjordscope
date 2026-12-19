// Command demo generates traffic for a small fictional shop.
//
// The services deliberately log in different ways, to exercise field mapping:
//   - storefront, checkout: OpenTelemetry logs (service.name, trace_id)
//   - payment:              JSON lines with other names (app, traceId, level, message)
//   - inventory:            JSON lines without any trace ID
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	otellog "go.opentelemetry.io/otel/log"
	"go.opentelemetry.io/otel/metric"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

type service struct {
	meter    metric.Meter
	name     string
	tracer   trace.Tracer
	duration metric.Float64Histogram
	log      func(ctx context.Context, at time.Time, level, msg string)
}

func main() {
	base := os.Getenv("INGEST_URL")
	if base == "" {
		base = "http://127.0.0.1:8427"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	storefront := newService(ctx, base, "storefront")
	checkout := newService(ctx, base, "checkout")
	payment := newService(ctx, base, "payment")
	inventory := newService(ctx, base, "inventory")

	payment.log = func(ctx context.Context, at time.Time, level, msg string) {
		sc := trace.SpanContextFromContext(ctx)
		postJSONLine(base, "app", map[string]string{
			"app": "payment", "time": at.Format(time.RFC3339Nano), "level": level, "message": msg,
			"traceId": sc.TraceID().String(), "spanId": sc.SpanID().String(),
		})
	}
	inventory.log = func(_ context.Context, at time.Time, level, msg string) {
		postJSONLine(base, "service_name", map[string]string{
			"service_name": "inventory", "time": at.Format(time.RFC3339Nano), "severity": level, "message": msg,
		})
	}

	orders, err := storefront.meter.Int64Counter("shop.orders")
	must(err)
	stock := newStock(inventory.meter)

	log.Printf("sending demo traffic to %s", base)
	ticker := time.NewTicker(400 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			go order(storefront, checkout, payment, inventory, orders, stock)
		}
	}
}

// order simulates one request. It sleeps through the work so that span, log
// and metric timestamps are all real.
func order(storefront, checkout, payment, inventory *service, orders metric.Int64Counter, stock *stock) {
	id := 1000 + rand.IntN(9000)
	// For one minute in every five the payment provider is slow and sometimes fails.
	incident := time.Now().Minute()%5 == 0
	fail := rand.Float64() < 0.01 || incident && rand.Float64() < 0.35

	storefront.handle(context.Background(), "POST /orders", func(ctx context.Context) bool {
		storefront.log(ctx, time.Now(), "INFO", fmt.Sprintf("received order %d", id))
		work(8)
		ok := storefront.call(ctx, checkout, "POST /checkout", func(ctx context.Context) bool {
			checkout.log(ctx, time.Now(), "INFO", fmt.Sprintf("starting checkout for order %d", id))
			checkout.call(ctx, inventory, "POST /reserve", func(ctx context.Context) bool {
				work(15)
				inventory.log(ctx, time.Now(), "info", fmt.Sprintf("reserved %d items", stock.take()))
				return true
			})
			ok := checkout.call(ctx, payment, "POST /charge", func(ctx context.Context) bool {
				payment.log(ctx, time.Now(), "info", fmt.Sprintf("charging card for order %d", id))
				if incident {
					work(600)
					payment.log(ctx, time.Now(), "warn", "card provider is responding slowly")
				}
				work(40)
				if fail {
					payment.log(ctx, time.Now(), "error", "card provider timed out")
				}
				return !fail
			})
			if !ok {
				checkout.log(ctx, time.Now(), "ERROR", fmt.Sprintf("payment failed for order %d", id))
			}
			work(5)
			return ok
		})
		outcome := "failed"
		if ok {
			outcome = "confirmed"
			storefront.log(ctx, time.Now(), "INFO", fmt.Sprintf("order %d confirmed", id))
		}
		orders.Add(ctx, 1, metric.WithAttributes(attribute.String("outcome", outcome)))
		return ok
	})
}

// stock is a warehouse that is refilled when an item runs low.
type stock struct {
	mu    sync.Mutex
	items map[string]int64
}

func newStock(m metric.Meter) *stock {
	s := &stock{items: map[string]int64{"boots": 400, "jacket": 300, "tent": 120, "stove": 200}}
	_, err := m.Int64ObservableGauge("shop.stock", metric.WithInt64Callback(func(_ context.Context, o metric.Int64Observer) error {
		s.mu.Lock()
		defer s.mu.Unlock()
		for item, n := range s.items {
			o.Observe(n, metric.WithAttributes(attribute.String("item", item)))
		}
		return nil
	}))
	must(err)
	return s
}

func (s *stock) take() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 1 + rand.Int64N(4)
	for item := range s.items { // map order is random, so this picks any item
		s.items[item] -= n
		if s.items[item] < 20 {
			s.items[item] += 400
		}
		break
	}
	return n
}

func work(ms float64) {
	time.Sleep(time.Duration(ms * (0.6 + rand.ExpFloat64()*0.5) * float64(time.Millisecond)))
}

// call makes a request to another service, with a client span around it as
// OpenTelemetry HTTP instrumentation does.
func (s *service) call(ctx context.Context, to *service, route string, fn func(context.Context) bool) bool {
	ctx, span := s.tracer.Start(ctx, "POST", trace.WithSpanKind(trace.SpanKindClient), trace.WithAttributes(
		attribute.String("http.request.method", "POST"),
		attribute.String("server.address", to.name),
	))
	defer span.End()
	work(1)
	ok := to.handle(ctx, route, fn)
	span.SetAttributes(attribute.Int("http.response.status_code", map[bool]int{true: 200, false: 500}[ok]))
	if !ok {
		span.SetStatus(codes.Error, "500")
	}
	return ok
}

func (s *service) handle(ctx context.Context, route string, fn func(context.Context) bool) bool {
	start := time.Now()
	ctx, span := s.tracer.Start(ctx, route, trace.WithSpanKind(trace.SpanKindServer))
	ok := fn(ctx)
	status := 200
	if !ok {
		status = 500
		span.SetStatus(codes.Error, "request failed")
	}
	attrs := []attribute.KeyValue{
		attribute.String("http.route", route[5:]),
		attribute.String("http.request.method", "POST"),
		attribute.Int("http.response.status_code", status),
	}
	span.SetAttributes(attrs...)
	span.End()
	s.duration.Record(ctx, time.Since(start).Seconds(), metric.WithAttributes(attrs...))
	return ok
}

func newService(ctx context.Context, base, name string) *service {
	res := resource.NewSchemaless(attribute.String("service.name", name))

	te, err := otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL(base+"/traces/insert/opentelemetry/v1/traces"))
	must(err)
	tp := sdktrace.NewTracerProvider(sdktrace.WithResource(res), sdktrace.WithBatcher(te, sdktrace.WithBatchTimeout(time.Second)))

	me, err := otlpmetrichttp.New(ctx, otlpmetrichttp.WithEndpointURL(base+"/metrics/insert/opentelemetry/v1/metrics"))
	must(err)
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithResource(res), sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(5*time.Second))))
	meter := mp.Meter("demo")
	hist, err := meter.Float64Histogram("http.server.request.duration", metric.WithUnit("s"),
		metric.WithExplicitBucketBoundaries(.005, .01, .025, .05, .075, .1, .25, .5, .75, 1, 2.5, 5, 7.5, 10))
	must(err)

	le, err := otlploghttp.New(ctx, otlploghttp.WithEndpointURL(base+"/logs/insert/opentelemetry/v1/logs"))
	must(err)
	logger := sdklog.NewLoggerProvider(sdklog.WithResource(res), sdklog.WithProcessor(sdklog.NewBatchProcessor(le))).Logger("demo")

	return &service{meter: meter, name: name, tracer: tp.Tracer("demo"), duration: hist,
		log: func(ctx context.Context, at time.Time, level, msg string) {
			var r otellog.Record
			r.SetTimestamp(at)
			r.SetBody(attribute.StringValue(msg))
			r.SetSeverityText(level)
			r.SetSeverity(otellog.SeverityInfo)
			if level == "ERROR" {
				r.SetSeverity(otellog.SeverityError)
			}
			logger.Emit(ctx, r)
		}}
}

func postJSONLine(base, stream string, fields map[string]string) {
	b, _ := json.Marshal(fields)
	resp, err := http.Post(base+"/logs/insert/jsonline?_time_field=time&_msg_field=message&_stream_fields="+stream, "application/stream+json", bytes.NewReader(b))
	if err != nil {
		log.Printf("sending log: %v", err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		log.Printf("sending log: %s", resp.Status)
	}
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
