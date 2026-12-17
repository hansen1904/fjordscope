# Fjordscope

Follow a problem from service to trace to logs, in one place.

Fjordscope is an open source troubleshooting UI for metrics, logs and traces
stored in VictoriaMetrics, VictoriaLogs and VictoriaTraces.

> **Status: early development.** Nothing here is ready for production use.

## Goals

- **Connect what you have.** Point Fjordscope at existing databases. Each one is optional.
- **Accept data from anywhere.** OpenTelemetry is the default. Other sources go
  through the ingestion protocols the databases already support.
- **Link signals despite different naming.** Configurable field mapping, so
  `service.name`, `service_name` and `app` can all mean the same service.

## Non-goals

- A general dashboard builder. Grafana and Perses already do this well.
- Support for other storage backends.

## License

[Apache-2.0](LICENSE)

Fjordscope is an independent project and is not affiliated with VictoriaMetrics.
