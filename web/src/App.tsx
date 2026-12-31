import { useState } from "react";
import { type Config, useApi } from "./api";
import { icons } from "./ds";
import { Explorer } from "./Explorer";
import { KubernetesPage } from "./KubernetesPage";
import { MetricsExplorer } from "./MetricsExplorer";
import { NamesProvider } from "./names";
import { href, useRoute } from "./route";
import { ServiceMap } from "./ServiceMap";
import { ServicePage } from "./ServicePage";
import { ServiceList } from "./Services";
import { setTheme, type Theme, useTheme } from "./theme";
import { TimeProvider } from "./time";
import { TracePage } from "./TracePage";
import { icon, Notice, Page } from "./ui";
import { Visits } from "./Visits";

export function App() {
  const config = useApi<Config>("/api/config");
  if (config.error) return <Notice tone="error">{config.error}</Notice>;
  if (!config.data) return null;
  return (
    <TimeProvider>
      <NamesProvider>
        <Shell config={config.data} />
      </NamesProvider>
    </TimeProvider>
  );
}

function CurrentPage({ config }: { config: Config }) {
  const { path } = useRoute();
  const [page = "services", arg] = path;
  if (page === "services" && arg) return <ServicePage key={arg} name={arg} config={config} />;
  if (page === "services") return <ServiceList config={config} />;
  if (page === "map" && config.traces) return <ServiceMap />;
  if (page === "kubernetes" && config.metrics) return <KubernetesPage config={config} />;
  if (page === "metrics" && config.metrics) return <MetricsExplorer config={config} />;
  if (page === "traces" && config.traces) return <Explorer key="spans" signal="spans" config={config} />;
  if (page === "visits" && config.traces) return <Visits />;
  if (page === "logs" && config.logs) return <Explorer key="logs" signal="logs" config={config} />;
  if (page === "trace" && arg && config.traces) return <TracePage key={arg} id={arg} />;
  return (
    <Page title="Page not found" actions={<></>}>
      <p className="empty center">There is nothing here.</p>
    </Page>
  );
}

function Shell({ config }: { config: Config }) {
  const { path } = useRoute();
  const page = path[0] ?? "services";
  const nav = [
    ["services", "Services", icons.Server, true],
    ["map", "Service Map", icons.Network, config.traces],
    ["kubernetes", "Kubernetes", icons.Boxes, config.metrics],
    ["metrics", "Metrics", icons.ChartLine, config.metrics],
    ["traces", "Traces", icons.Waypoints, config.traces],
    ["visits", "Visits", icons.Footprints, config.traces],
    ["logs", "Logs", icons.ScrollText, config.logs],
  ] as const;
  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <a href={href(["services"])} className="logo">
          <img src="/icon.svg" alt="" width="24" height="24" /> <span>Fjordscope</span>
        </a>
        {nav
          .filter(([, , , on]) => on)
          .map(([k, label, Icon]) => (
            <a key={k} title={label} href={href([k])} aria-current={page === k || (page === "trace" && k === "traces") ? "page" : undefined}>
              {icon(Icon, 16)} <span>{label}</span>
            </a>
          ))}
        <div className="side-end">
          {config.traces && <TraceSearch />}
          <ThemeButton />
        </div>
      </nav>
      <div className="main">
        <CurrentPage config={config} />
      </div>
    </div>
  );
}

const THEMES: Record<Theme, { next: Theme; label: string; Icon: typeof icons.Sun }> = {
  system: { next: "light", label: "System theme", Icon: icons.Monitor },
  light: { next: "dark", label: "Light theme", Icon: icons.Sun },
  dark: { next: "system", label: "Dark theme", Icon: icons.Moon },
};

function ThemeButton() {
  const { next, label, Icon } = THEMES[useTheme()];
  return (
    <button className="side-button" title={`Switch to ${THEMES[next].label.toLowerCase()}`} onClick={() => setTheme(next)}>
      {icon(Icon, 16)} <span>{label}</span>
    </button>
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
