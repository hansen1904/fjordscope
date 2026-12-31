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

1. Open **payment** in prod and drag across a spike in the latency chart.
2. Choose **View traces**, tick **Error** under Status, and open a span.
3. Choose **Open full trace**. The red line says where the error started, and
   the **Logs & events** tab of that span says why.

The service map fills in after a minute or two.

The demo services log in different ways on purpose:

| Service | Format | Service field | Trace ID field |
|---|---|---|---|
| storefront, checkout | OpenTelemetry | `service.name` | `trace_id` |
| payment | JSON lines | `app` | `traceId` |
| inventory | JSON lines | `service_name` | none |

## Features

- **Services:** request rate, error rate and latency per environment, with the
  releases, operations and dependencies of each service. A service is anything
  that sends traces, request metrics or logs from an OpenTelemetry SDK. Sources
  that only have collected logs, such as Kubernetes workloads, are hidden until
  you pick **Only logs** under type, and link to their logs.
  Filter by clicking values on the left, or type terms such as
  `env:production namespace:portfolio health:critical -signal:logs`.
  Health is based on the error rate: a warning from 5% and critical from 10%.
  Services can also be filtered by `service-namespace` and `language`, and by any
  resource attribute you add under `service_filters` in the configuration.
  Databases, queues and external APIs that send no data themselves are found in
  the calls that services make, and `type:database` lists only those. An address
  is external when no service answers there and it looks public. An internal
  address that sends no traces is an unknown host. The numbers of these count
  stored spans, so they are too low when traces are sampled.
  The search suggests keys and values as you type, and shows each finished
  term as a box. A box whose value no source has is marked.
- **Service map:** calls between services. It needs VictoriaTraces to run with
  the experimental `-servicegraph.enableTask=true` flag, and spans of both kinds,
  client and server.
- **Kubernetes:** pods, deployments, nodes and namespaces with their status,
  restarts, CPU and memory. A pod leads to its logs, traces and service, and a
  service to its pods. It needs no access to the cluster: the data comes from
  [Kubernetes metrics](#kubernetes-metrics) in VictoriaMetrics.
- **Metrics explorer:** pick a metric, choose how to aggregate, group and filter
  it, or edit the query as [MetricsQL](https://docs.victoriametrics.com/metricsql/).
  Types and units are guessed from the Prometheus naming conventions.
- **Traces and logs explorers:** filters with counts, a volume histogram, and a
  side panel that keeps your place in the list. Press `j` and `k` to move between
  entries and `Esc` to close.
- **Trace view:** waterfall and flame graph, how long each span took compared with
  the usual, where an error started, time per service, span events and links, and
  the logs of each span.
- **Visits:** what one visitor opened, page by page across your sites, or drawn as
  one trace. It needs a session ID on the spans of your web servers, in the
  attribute `session.id` unless you map another one. Fjordscope only reads the
  ID, so your sites decide who gets one and when a visit ends. If your pages also
  [report time on screen, load times and clicks](docs/opentelemetry.md#what-pages-can-report),
  those are shown too.
- **Light and dark theme**, following the system unless you choose one.
- **Local time or UTC**, chosen in the time range menu. Every time follows it,
  charts included, and shared links keep it.
- **Shareable links:** environment, time range, filters and search are all in the URL.

The search box takes plain words or [LogsQL](https://docs.victoriametrics.com/victorialogs/logsql/).

## Use your own databases

Copy `fjordscope.example.yml` to `fjordscope.yml`, set the URLs and run:

```sh
(cd web && npm ci && npm run build)
go build -o fjordscope .
./fjordscope -config fjordscope.yml
```

Or use the container image, with your configuration mounted:

```sh
docker run --rm -p 127.0.0.1:8080:8080 \
  -v "$PWD/fjordscope.yml:/etc/fjordscope/fjordscope.yml:ro" \
  ghcr.io/hansen1904/fjordscope:0.1
```

Each release is tagged with its exact version (`0.1.0`), its minor version
(`0.1`, which moves to the newest patch) and `latest` (the newest release).
Before 1.0 a minor release can change the configuration, so pin `0.1` or an
exact version rather than `latest`.

The image is for amd64 and arm64. Inside the container Fjordscope listens on
all addresses on port 8080, and `GET /healthz` answers `ok` without contacting
the databases, for liveness and readiness probes.

**Fjordscope has no login.** The binary listens on localhost by default. Anyone who can
reach it can read all the data it can query, so put it behind an authenticating
proxy before exposing it.

## Send data

Fjordscope only reads. Data goes straight to the databases, optionally through
one `vmauth` endpoint as in [the demo](deploy/demo/vmauth.yml). There, OTLP over
HTTP goes to:

- `/metrics/insert/opentelemetry/v1/metrics`
- `/logs/insert/opentelemetry/v1/logs` (protobuf only)
- `/traces/insert/opentelemetry/v1/traces`

### Kubernetes metrics

The Kubernetes page reads either of these:

- The OpenTelemetry Collector's `k8s_cluster` receiver, once per cluster, and
  `kubeletstats` receiver, on every node. Set `allocatable_types_to_report:
  [cpu, memory]` on the first to see how much of a node is used.
- kube-state-metrics and cAdvisor, scraped as Prometheus metrics with their
  usual label names (`namespace`, `pod`, `node`).

A pod is linked to a service when its logs or traces carry the name of the pod,
as `k8s.pod.name` or another name listed in `fields.pod`.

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

## Contributing

Bug reports, ideas and pull requests are welcome.
[CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up the project, test a
change and send it in.

## License

[Apache-2.0](LICENSE)

Fjordscope is an independent project and is not affiliated with VictoriaMetrics.
