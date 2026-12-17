import { type ReactNode, useMemo, useState } from "react";
import { type Config, type Log, type Metrics, type Service, type TraceSummary, useApi } from "./api";
import { Chart } from "./Chart";
import { clock, dateTime, duration, percent, rate, seconds } from "./format";
import { Logs } from "./Logs";
import { href, type Route, useRoute } from "./route";
import { TracePage } from "./TracePage";

const RANGES = [
  ["900", "Last 15 minutes"],
  ["3600", "Last hour"],
  ["21600", "Last 6 hours"],
  ["86400", "Last 24 hours"],
  ["604800", "Last 7 days"],
] as const;

export function App() {
  const route = useRoute();
  const config = useApi<Config>("/api/config");
  const [page, name] = route.path;
  let body: ReactNode;
  if (config.error) body = <p className="notice error">✕ {config.error}</p>;
  else if (!config.data) body = null;
  else if (!page) body = <Ranged key="home" route={route} render={(r) => <ServiceList range={r} params={route.params} />} />;
  else if (page === "services" && name)
    body = <Ranged key={name} route={route} render={(r) => <ServicePage name={name} range={r} config={config.data!} route={route} />} />;
  else if (page === "traces" && name) body = <TracePage key={name} id={name} />;
  else body = <p className="empty">Page not found. <a href="#/">Go to services</a></p>;
  return (
    <>
      <header>
        <a href="#/" className="logo">
          <img src="/icon.svg" alt="" width="22" height="22" /> Fjordscope
        </a>
        <TraceSearch />
      </header>
      <main>{body}</main>
    </>
  );
}

function TraceSearch() {
  const [id, setId] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (id.trim()) location.hash = href(["traces", id.trim()]);
      }}
    >
      <input value={id} onChange={(e) => setId(e.target.value)} placeholder="Open a trace ID" aria-label="Open a trace ID" />
    </form>
  );
}

type Range = { start: number; end: number; query: string };

/** Owns the time range: a relative range, or a fixed one picked from a chart. */
function Ranged({ route, render }: { route: Route; render: (r: Range) => ReactNode }) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const { path, params } = route;
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  const fixed = from > 0 && to > from;
  const span = RANGES.some(([v]) => v === params.get("range")) ? params.get("range")! : "3600";
  const range = useMemo(() => {
    const start = fixed ? from : now - Number(span);
    const end = fixed ? to : now;
    return { start, end, query: `start=${start}&end=${end}` };
  }, [fixed, from, to, now, span]);
  return (
    <>
      <div className="filters">
        {fixed ? (
          <>
            <span>
              {dateTime(new Date(from * 1000))} to {clock(new Date(to * 1000))}
            </span>
            <a href={href(path, { range: params.get("range") ?? undefined })}>Clear</a>
          </>
        ) : (
          <>
            <select
              aria-label="Time range"
              value={span}
              onChange={(e) => {
                setNow(Math.floor(Date.now() / 1000));
                location.hash = href(path, { range: e.target.value });
              }}
            >
              {RANGES.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
            <button onClick={() => setNow(Math.floor(Date.now() / 1000))}>Refresh</button>
          </>
        )}
      </div>
      {render(range)}
    </>
  );
}

function ServiceList({ range, params }: { range: Range; params: URLSearchParams }) {
  const { data, error, loading } = useApi<{ services: Service[]; warnings: string[] }>(`/api/services?${range.query}`);
  const keep = { range: params.get("range") ?? undefined, from: params.get("from") ?? undefined, to: params.get("to") ?? undefined };
  return (
    <>
      <h1>Services</h1>
      {error && <p className="notice error">✕ {error}</p>}
      {data?.warnings.map((w) => <p key={w} className="notice">▲ {w}</p>)}
      {data?.services.length === 0 && <p className="empty">No services found in this time range</p>}
      {!!data?.services.length && (
        <div className="card scroll" aria-busy={loading}>
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th className="num">Requests</th>
                <th className="num">Errors</th>
                <th className="num">p95 latency</th>
                <th>Signals</th>
              </tr>
            </thead>
            <tbody>
              {data.services.map((s) => (
                <tr key={s.name}>
                  <td>
                    <a href={href(["services", s.name], keep)}>{s.name}</a>
                  </td>
                  <td className="num">{s.rate === null ? "–" : rate(s.rate)}</td>
                  <td className="num">
                    {s.errorRatio !== null && s.errorRatio >= 0.05 && <span className="level error">✕ </span>}
                    {s.errorRatio === null ? "–" : percent(s.errorRatio)}
                  </td>
                  <td className="num">{s.p95 === null ? "–" : seconds(s.p95)}</td>
                  <td className="muted">{s.signals.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ServicePage({ name, range, config, route }: { name: string; range: Range; config: Config; route: Route }) {
  const base = `/api/services/${encodeURIComponent(name)}`;
  const metrics = useApi<Metrics>(config.metrics ? `${base}/metrics?${range.query}` : null);
  const pick = (from: number, to: number) => {
    location.hash = href(route.path, { range: route.params.get("range") ?? undefined, from: String(from), to: String(to) });
  };
  const charts = [
    ["Requests", "rate", rate],
    ["Errors", "errorRatio", percent],
    ["p95 latency", "p95", seconds],
  ] as const;
  return (
    <>
      <nav className="crumbs">
        <a href="#/">Services</a>
      </nav>
      <h1>{name}</h1>
      {metrics.error && <p className="notice error">✕ Metrics: {metrics.error}</p>}
      {metrics.data && (
        <div className="charts" aria-busy={metrics.loading}>
          {charts.map(([title, key, format]) => (
            <Chart
              key={key}
              title={title}
              points={metrics.data!.series[key]}
              step={metrics.data!.step}
              range={[range.start, range.end]}
              format={format}
              onPick={pick}
            />
          ))}
        </div>
      )}
      <div className="split">
        {config.traces && <TraceList base={base} range={range} />}
        {config.logs && <LogList base={base} range={range} linkTraces={config.traces} />}
      </div>
    </>
  );
}

function TraceList({ base, range }: { base: string; range: Range }) {
  const [errors, setErrors] = useState(false);
  const [minMs, setMinMs] = useState("");
  const [slowest, setSlowest] = useState(false);
  const { data, error, loading } = useApi<{ traces: TraceSummary[]; limit: number }>(
    `${base}/traces?${range.query}${errors ? "&errors=1" : ""}${minMs ? `&minMs=${minMs}` : ""}`,
  );
  const traces = slowest ? data?.traces.toSorted((a, b) => b.durationUs - a.durationUs) : data?.traces;
  return (
    <section className="card">
      <h2>Traces</h2>
      <div className="filters">
        <label>
          <input type="checkbox" checked={errors} onChange={(e) => setErrors(e.target.checked)} /> Failed only
        </label>
        <select aria-label="Minimum duration" value={minMs} onChange={(e) => setMinMs(e.target.value)}>
          <option value="">Any duration</option>
          {[100, 250, 500, 1000, 5000].map((v) => (
            <option key={v} value={v}>
              Over {duration(v * 1000)}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={slowest} onChange={(e) => setSlowest(e.target.checked)} /> Slowest first
        </label>
      </div>
      {error && <p className="notice error">✕ {error}</p>}
      {traces?.length === 0 && <p className="empty">No matching traces</p>}
      {!!traces?.length && (
        <div className="scroll" aria-busy={loading}>
          <table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Request</th>
                <th className="num">Duration</th>
                <th className="num">Failed spans</th>
              </tr>
            </thead>
            <tbody>
              {traces.map((t) => (
                <tr key={t.id}>
                  <td className="muted">{dateTime(new Date(t.start))}</td>
                  <td>
                    <a href={href(["traces", t.id])}>
                      {t.service} {t.name}
                    </a>
                  </td>
                  <td className="num">{duration(t.durationUs)}</td>
                  <td className="num">{t.errorCount ? <span className="level error">✕ {t.errorCount}</span> : "0"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && traces.length >= data.limit && <p className="muted">Showing {data.limit} traces. Narrow the time range to see others.</p>}
        </div>
      )}
    </section>
  );
}

function LogList({ base, range, linkTraces }: { base: string; range: Range; linkTraces: boolean }) {
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const { data, error, loading } = useApi<{ logs: Log[]; limit: number }>(`${base}/logs?${range.query}&q=${encodeURIComponent(q)}`);
  return (
    <section className="card">
      <h2>Logs</h2>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draft);
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search, or write LogsQL" aria-label="Search logs" />
        <button>Search</button>
      </form>
      {error && <p className="notice error">✕ {error}</p>}
      {data?.logs.length === 0 && <p className="empty">No matching logs</p>}
      {!!data?.logs.length && (
        <div aria-busy={loading}>
          <Logs logs={data.logs} linkTraces={linkTraces} />
          {data.logs.length >= data.limit && <p className="muted">Showing the newest {data.limit} entries.</p>}
        </div>
      )}
    </section>
  );
}
