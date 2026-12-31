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
	pod      *kubePod
	meter    metric.Meter
	name     string
	tracer   trace.Tracer
	duration metric.Float64Histogram
	log      func(ctx context.Context, at time.Time, level, msg string, extra ...string)
}

type shop struct {
	env                                       string
	storefront, checkout, inventory, notifier *service
	payment                                   func() *service
	orders                                    metric.Int64Counter
	stock                                     *stock
}

const releaseAfter = 10 * time.Minute

func main() {
	base := os.Getenv("INGEST_URL")
	if base == "" {
		base = "http://127.0.0.1:8427"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cluster.addSystem()
	prod, staging := newShop(ctx, base, "prod"), newShop(ctx, base, "staging")
	log.Printf("sending demo traffic to %s", base)
	cluster.report(ctx, base)
	go collectedLogs(ctx, base)
	fast, slow := time.NewTicker(400*time.Millisecond), time.NewTicker(3*time.Second)
	defer fast.Stop()
	defer slow.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-fast.C:
			go prod.order()
		case <-slow.C:
			go staging.order()
		}
	}
}

func collectedLogs(ctx context.Context, base string) {
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		for name, message := range map[string]string{"coredns": "[INFO] plugin/reload: Running configuration", "traefik": "configuration loaded"} {
			postJSONLine(base, "service_name", map[string]string{
				"service_name": name, "environment": "prod", "k8s.namespace.name": "kube-system", "k8s.pod.name": cluster.podName(name),
				"time": time.Now().Format(time.RFC3339Nano), "severity": "info", "message": message,
			})
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func newShop(ctx context.Context, base, env string) *shop {
	s := &shop{
		env:        env,
		storefront: newService(ctx, base, env, "storefront", "5.2.0"),
		checkout:   newService(ctx, base, env, "checkout", "3.8.1"),
		inventory:  newService(ctx, base, env, "inventory", "1.22.0"),
		notifier:   newService(ctx, base, env, "notifications", "0.9.4"),
	}
	before, after := newPayment(ctx, base, env, "2.14.0"), newPayment(ctx, base, env, "2.14.1")
	started := time.Now()
	before.pod.until = started.Add(releaseAfter)
	s.payment = func() *service {
		if time.Since(started) < releaseAfter {
			return before
		}
		return after
	}
	s.inventory.log = func(_ context.Context, at time.Time, level, msg string, _ ...string) {
		postJSONLine(base, "service_name", map[string]string{
			"service_name": "inventory", "environment": env, "k8s.namespace.name": shopNamespace(env), "k8s.pod.name": s.inventory.pod.name, "time": at.Format(time.RFC3339Nano), "severity": level, "message": msg,
		})
	}
	var err error
	s.orders, err = s.storefront.meter.Int64Counter("shop.orders")
	must(err)
	s.stock = newStock(s.inventory.meter)
	return s
}

func newPayment(ctx context.Context, base, env, version string) *service {
	p := newService(ctx, base, env, "payment", version)
	p.log = func(ctx context.Context, at time.Time, level, msg string, extra ...string) {
		fields := map[string]string{
			"app": "payment", "env": env, "namespace": shopNamespace(env), "pod": p.pod.name, "version": version, "time": at.Format(time.RFC3339Nano), "level": level, "message": msg,
		}
		if sc := trace.SpanContextFromContext(ctx); sc.IsValid() {
			fields["traceId"], fields["spanId"] = sc.TraceID().String(), sc.SpanID().String()
		}
		for i := 0; i+1 < len(extra); i += 2 {
			fields[extra[i]] = extra[i+1]
		}
		postJSONLine(base, "app", fields)
	}
	return p
}

const (
	provider      = "api.cardpay.example"
	exceptionType = "java.net.http.HttpTimeoutException"
	stacktrace    = `java.net.http.HttpTimeoutException: request timed out
	at java.net.http/jdk.internal.net.http.HttpClientImpl.send(HttpClientImpl.java:950)
	at java.net.http/jdk.internal.net.http.HttpClientFacade.send(HttpClientFacade.java:133)
	at com.fjordshop.payment.cardpay.CardpayClient.authorize(CardpayClient.java:88)
	at com.fjordshop.payment.authorize.AuthorizeService.charge(AuthorizeService.java:141)
	at com.fjordshop.payment.authorize.AuthorizeController.authorize(AuthorizeController.java:57)
	at java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(DirectMethodHandleAccessor.java:103)
	at java.base/java.lang.reflect.Method.invoke(Method.java:580)
	at org.springframework.web.servlet.DispatcherServlet.doDispatch(DispatcherServlet.java:1089)
	at org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:885)
	at jakarta.servlet.http.HttpServlet.service(HttpServlet.java:614)
	at java.base/java.lang.Thread.run(Thread.java:1583)`
)

func (s *shop) order() {
	id := 1000 + rand.IntN(9000)
	incident := s.env == "prod" && time.Now().Minute()%5 == 0
	fail := rand.Float64() < 0.005 || incident && rand.Float64() < 0.35
	storefront, checkout, inventory, payment := s.storefront, s.checkout, s.inventory, s.payment()

	storefront.handle(context.Background(), "POST /orders", func(ctx context.Context) bool {
		storefront.log(ctx, time.Now(), "INFO", fmt.Sprintf("received order %d", id))
		storefront.query(ctx, "redis", "GET session", 2)
		work(8)
		ok := storefront.call(ctx, checkout, "POST /checkout", func(ctx context.Context) bool {
			checkout.log(ctx, time.Now(), "INFO", fmt.Sprintf("starting checkout for order %d", id))
			checkout.query(ctx, "postgresql", "SELECT carts", 4)
			checkout.call(ctx, inventory, "POST /reserve", func(ctx context.Context) bool {
				for range 2 + rand.IntN(6) {
					inventory.query(ctx, "postgresql", "SELECT stock", 3)
				}
				inventory.query(ctx, "postgresql", "UPDATE stock", 6)
				inventory.log(ctx, time.Now(), "info", fmt.Sprintf("reserved %d items", s.stock.take()))
				return true
			})
			ok := checkout.call(ctx, payment, "POST /charge", func(ctx context.Context) bool {
				payment.log(ctx, time.Now(), "info", fmt.Sprintf("charging card for order %d", id))
				payment.query(ctx, "postgresql", "SELECT idempotency_keys", 3)
				if !s.authorize(ctx, payment, incident, fail) {
					payment.publish(ctx, s.notifier)
					return false
				}
				payment.query(ctx, "postgresql", "INSERT payments", 5)
				return true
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
		s.orders.Add(ctx, 1, metric.WithAttributes(attribute.String("outcome", outcome)))
		return ok
	})
}

func (s *shop) authorize(ctx context.Context, payment *service, incident, fail bool) bool {
	ctx, span := payment.tracer.Start(ctx, "POST "+provider+"/v1/authorizations", trace.WithSpanKind(trace.SpanKindClient), trace.WithAttributes(
		attribute.String("http.request.method", "POST"),
		attribute.String("server.address", provider),
		attribute.Int("server.port", 443),
		attribute.String("url.full", "https://"+provider+"/v1/authorizations"),
	))
	defer span.End()
	if incident {
		work(600)
		payment.log(ctx, time.Now(), "warn", "card provider is responding slowly")
	}
	work(40)
	if !fail {
		span.SetAttributes(attribute.Int("http.response.status_code", 200))
		return true
	}
	span.AddEvent("exception", trace.WithAttributes(
		attribute.String("exception.type", exceptionType),
		attribute.String("exception.message", "request timed out"),
		attribute.String("exception.stacktrace", stacktrace),
	))
	span.SetAttributes(attribute.String("error.type", exceptionType))
	span.SetStatus(codes.Error, "request timed out")
	payment.log(ctx, time.Now(), "error", "card provider timed out",
		"exception.type", exceptionType, "exception.message", "request timed out", "exception.stacktrace", stacktrace)
	if rand.Float64() < 0.02 {
		payment.log(context.Background(), time.Now(), "fatal", "all authorize workers are blocked on cardpay, exiting")
		cluster.crash(payment.pod)
	}
	return false
}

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
	for item := range s.items {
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

func (s *service) call(ctx context.Context, to *service, route string, fn func(context.Context) bool) bool {
	ctx, span := s.tracer.Start(ctx, "POST", trace.WithSpanKind(trace.SpanKindClient), trace.WithAttributes(
		attribute.String("http.request.method", "POST"),
		attribute.String("server.address", to.name),
	))
	if to.name != "inventory" || rand.Float64() > 0.02 {
		defer span.End()
	}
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

func (s *service) query(ctx context.Context, system, name string, ms float64) {
	_, span := s.tracer.Start(ctx, name, trace.WithSpanKind(trace.SpanKindClient), trace.WithAttributes(
		attribute.String("db.system.name", system),
		attribute.String("server.address", system+"-main"),
	))
	defer span.End()
	work(ms)
}

func (s *service) publish(ctx context.Context, to *service) {
	attrs := trace.WithAttributes(
		attribute.String("messaging.system", "kafka"),
		attribute.String("messaging.destination.name", "payment.failed"),
	)
	_, span := s.tracer.Start(ctx, "send payment.failed", trace.WithSpanKind(trace.SpanKindProducer), attrs)
	work(1)
	span.End()
	go func() {
		work(30)
		ctx, span := to.tracer.Start(context.Background(), "process payment.failed", trace.WithSpanKind(trace.SpanKindConsumer), attrs,
			trace.WithLinks(trace.Link{SpanContext: span.SpanContext()}))
		defer span.End()
		work(10)
		to.log(ctx, time.Now(), "INFO", "told the customer that the payment failed")
	}()
}

var about = map[string]struct{ language, namespace string }{
	"storefront":    {"nodejs", "sales"},
	"checkout":      {"go", "sales"},
	"inventory":     {"python", "warehouse"},
	"payment":       {"java", "payments"},
	"notifications": {"go", "payments"},
}

func newService(ctx context.Context, base, env, name, version string) *service {
	pod := cluster.deploy(shopNamespace(env), name, kubePod{cpu: 0.08, memory: 110, memoryLimit: 256, leaks: name == "payment"})
	res := resource.NewSchemaless(
		attribute.String("service.name", name),
		attribute.String("service.version", version),
		attribute.String("service.namespace", about[name].namespace),
		attribute.String("telemetry.sdk.language", about[name].language),
		attribute.String("deployment.environment.name", env),
		attribute.String("cloud.region", "eu-north-1"),
		attribute.String("k8s.namespace.name", pod.namespace),
		attribute.String("k8s.pod.name", pod.name),
	)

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

	return &service{pod: pod, meter: meter, name: name, tracer: tp.Tracer("demo"), duration: hist,
		log: func(ctx context.Context, at time.Time, level, msg string, _ ...string) {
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
