import { type ReactNode, useState } from "react";
import { type Config, useApi } from "./api";
import { Explorer } from "./Explorer";
import { MetricsExplorer } from "./MetricsExplorer";
import { href, useRoute } from "./route";
import { ServiceList, ServiceMap, ServicePage } from "./Services";
import { TimePicker, TimeProvider } from "./time";
import { TraceView } from "./TraceView";

const ICONS: Record<string, string> = {
  services: "M4 5h16v5H4zM4 14h16v5H4z",
  map: "M5 4h5v5H5zM14 15h5v5h-5zM7.5 9v8.5H14",
  metrics: "M4 19h16M5 15l5-6 4 4 5-8",
  traces: "M4 6h10M8 12h12M12 18h6",
  logs: "M5 5h14M5 10h14M5 15h14M5 20h8",
};

export function App() {
  const config = useApi<Config>("/api/config");
  if (config.error) return <p className="notice error">✕ {config.error}</p>;
  if (!config.data) return null;
  return (
    <TimeProvider>
      <Shell config={config.data} />
    </TimeProvider>
  );
}

function Shell({ config }: { config: Config }) {
  const { path, params } = useRoute();
  const [page = "services", arg] = path;
  const nav = [
    ["services", "Services", true],
    ["map", "Service Map", config.traces],
    ["metrics", "Metrics", config.metrics],
    ["traces", "Traces", config.traces],
    ["logs", "Logs", config.logs],
  ] as const;
  let title: ReactNode = nav.find(([k]) => k === page)?.[1] ?? "Page not found";
  let body: ReactNode = <p className="empty center">There is nothing here.</p>;
  if (page === "services" && arg) {
    title = (
      <>
        <a href={href(["services"])}>Services</a> / {arg}
      </>
    );
    body = <ServicePage key={arg} name={arg} config={config} />;
  } else if (page === "services") body = <ServiceList />;
  else if (page === "map" && config.traces) body = <ServiceMap />;
  else if (page === "metrics" && config.metrics) body = <MetricsExplorer config={config} />;
  else if (page === "traces" && config.traces) body = <Explorer key="spans" signal="spans" config={config} />;
  else if (page === "logs" && config.logs) body = <Explorer key="logs" signal="logs" config={config} />;
  else if (page === "trace" && arg) {
    title = (
      <>
        <a href={href(["traces"])}>Traces</a> / {arg.slice(0, 8)}
      </>
    );
    body = (
      <div className="page">
        <div className="card">
          <TraceView key={arg} id={arg} spanId={params.get("span") ?? undefined} />
        </div>
      </div>
    );
  }
  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <a href={href(["services"])} className="logo">
          <img src="/icon.svg" alt="" width="26" height="26" /> <span>Fjordscope</span>
        </a>
        {nav
          .filter(([, , on]) => on)
          .map(([k, label]) => (
            <a key={k} href={href([k])} aria-current={page === k || (page === "trace" && k === "traces") ? "page" : undefined}>
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d={ICONS[k]} />
              </svg>
              <span>{label}</span>
            </a>
          ))}
        {config.traces && <TraceSearch />}
      </nav>
      <div className="main">
        <header>
          <h1>{title}</h1>
          {page !== "trace" && <TimePicker />}
        </header>
        <main>{body}</main>
      </div>
    </div>
  );
}

function TraceSearch() {
  const [id, setId] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (id.trim()) location.hash = href(["trace", id.trim()]);
        setId("");
      }}
    >
      <input value={id} onChange={(e) => setId(e.target.value)} placeholder="Go to trace ID" aria-label="Go to trace ID" />
    </form>
  );
}
