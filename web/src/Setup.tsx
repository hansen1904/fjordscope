import { useEffect } from "react";
import { type Status, useApi } from "./api";
import { icons, StatusBadge } from "./ds";
import { setParams } from "./route";
import { useTime } from "./time";
import { Card, CopyButton, icon, Notice } from "./ui";

const GUIDE = "https://github.com/hansen1904/fjordscope#readme";
const EXAMPLE = `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=http://<victoriametrics>:8428/opentelemetry/v1/metrics
OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://<victorialogs>:9428/insert/opentelemetry/v1/logs
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://<victoriatraces>:10428/insert/opentelemetry/v1/traces
OTEL_SERVICE_NAME=my-service
OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=prod,service.version=1.0.0`;

const DATABASES = [
  ["metrics", "VictoriaMetrics"],
  ["logs", "VictoriaLogs"],
  ["traces", "VictoriaTraces"],
] as const;

/** Shown while no service has sent anything. Fjordscope only reads, so data goes to the databases. */
export function Setup() {
  const { refresh, end } = useTime();
  const status = useApi<Status>(`/api/status?at=${end}`);
  useEffect(() => {
    const t = setInterval(() => !document.hidden && refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);
  return (
    <Card className="setup">
      <h2 className="ui-title">
        {icon(icons.Server, 20)} No services in this time range
      </h2>
      <p>
        Fjordscope reads from your databases. If they already have older data,{" "}
        <button className="link" onClick={() => setParams({ range: "7d", from: null, to: null })}>
          look at the last 7 days
        </button>
        . Otherwise, three steps:
      </p>
      <ol>
        <li>
          <b>Check the connections</b>
          {status.error && <Notice tone="error">{status.error}</Notice>}
          <ul className="connections">
            {DATABASES.map(([key, name]) => {
              const s = status.data?.[key];
              return (
                <li key={key}>
                  <span>{name}</span> <span className="muted">{key}</span>
                  {s === "connected" && <StatusBadge icon={icon(icons.Check, 12)}>Connected</StatusBadge>}
                  {s === "failed" && <StatusBadge tone="error">Not connected</StatusBadge>}
                  {s === "off" && <StatusBadge>Not set up</StatusBadge>}
                </li>
              );
            })}
          </ul>
          <p className="muted">The addresses are in the Fjordscope configuration file. Details of a failed connection are in its log.</p>
        </li>
        <li>
          <b>Send OpenTelemetry data to the databases</b>
          <div className="code">
            <pre tabIndex={0}>{EXAMPLE}</pre>
            <CopyButton label="Copy" text={() => EXAMPLE} />
          </div>
          <p className="muted">
            An OpenTelemetry Collector or vmauth in front of the databases works too. Set deployment.environment.name so that prod and staging stay apart.
          </p>
        </li>
        <li>
          <b>Send a request to your service.</b> <span className="muted">It appears here within a minute. This page updates by itself.</span>
        </li>
      </ol>
      <Notice tone="info">Waiting for the first data.</Notice>
      <p>
        <a href="https://opentelemetry.io/docs/languages/" target="_blank" rel="noreferrer">
          OpenTelemetry docs for your language
        </a>{" "}
        <a href={GUIDE} target="_blank" rel="noreferrer">
          Fjordscope setup guide
        </a>
      </p>
    </Card>
  );
}
