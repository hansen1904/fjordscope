# Fjordscope

Follow a problem from service to trace to logs, in one place.

Fjordscope is an open source troubleshooting UI for metrics, logs and traces
stored in VictoriaMetrics, VictoriaLogs and VictoriaTraces.

> **Status: early development.** Nothing here is ready for production use.

## Try the demo

You need Docker. This starts the three databases, a traffic generator and Fjordscope:

```sh
docker compose up --build
```

Open <http://localhost:8080>. New traces take about 30 seconds to appear.

In the demo, payments become slow and start failing for one minute in every
five. To find out why:

1. Open **payment** and click the spike in the latency chart to zoom in.
2. Tick **Failed only** and open a trace.
3. Read the logs next to the spans. Click a span to see only its logs.

The demo services log in different ways on purpose:

| Service | Format | Service field | Trace ID field |
|---|---|---|---|
| storefront, checkout | OpenTelemetry | `service.name` | `trace_id` |
| payment | JSON lines | `app` | `traceId` |
| inventory | JSON lines | `service_name` | none |

## Use your own databases

Copy `fjordscope.example.yml` to `fjordscope.yml`, set the URLs and run:

```sh
(cd web && npm ci && npm run build)
go build -o fjordscope .
./fjordscope -config fjordscope.yml
```

**Fjordscope has no login.** It listens on localhost by default. Anyone who can
reach it can read all the data it can query, so put it behind an authenticating
proxy before exposing it.

## Send data

Fjordscope only reads. Data goes straight to the databases, optionally through
one `vmauth` endpoint as in [the demo](deploy/demo/vmauth.yml). There, OTLP over
HTTP goes to:

- `/metrics/insert/opentelemetry/v1/metrics`
- `/logs/insert/opentelemetry/v1/logs` (protobuf only)
- `/traces/insert/opentelemetry/v1/traces`

## How logs are linked to traces

1. Logs whose trace ID matches, under any name listed in `fields.trace_id`.
2. For services with no such logs, entries without a trace ID that were written
   while that service was handling the trace. They are marked **approximate**,
   because under concurrent load they may belong to another request.

## Goals

- **Connect what you have.** Point Fjordscope at existing databases. Each one is optional.
- **Accept data from anywhere.** OpenTelemetry is the default. Other sources go
  through the ingestion protocols the databases already support.
- **Link signals despite different naming.** Configurable field mapping, so
  `service.name`, `service_name` and `app` can all mean the same service.

## Non-goals

- A general dashboard builder. Grafana and Perses already do this well.
- Support for other storage backends.

## Development

```sh
go test ./...
cd web && npm run dev   # proxies /api to localhost:8080
```

## License

[Apache-2.0](LICENSE)

Fjordscope is an independent project and is not affiliated with VictoriaMetrics.
