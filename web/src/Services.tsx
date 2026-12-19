import { useState } from "react";
import { type Config, type Edge, type Metrics, type Resource, type Service, useApi } from "./api";
import { LineChart } from "./Chart";
import { count, duration, percent, rate, seconds } from "./format";
import { href } from "./route";
import { useTime } from "./time";

const BAD = 0.05;

type Key = "name" | "rate" | "errorRatio" | "p95";
const COLUMNS: [Key, string][] = [
  ["name", "Service"],
  ["rate", "Requests"],
  ["errorRatio", "Error rate"],
  ["p95", "p95 latency"],
];

export function useServices() {
  const time = useTime();
  return useApi<{ services: Service[]; warnings: string[] }>(`/api/services?${time.query}`);
}

export function ServiceList() {
  const { data, error } = useServices();
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<[Key, 1 | -1]>(["name", 1]);
  const rows = (data?.services ?? [])
    .filter((s) => s.name.toLowerCase().includes(find.toLowerCase()))
    .sort((a, b) => {
      const [k, d] = sort;
      return d * (k === "name" ? a.name.localeCompare(b.name) : (a[k] ?? -1) - (b[k] ?? -1));
    });
  return (
    <div className="page">
      {error && <p className="notice error">✕ {error}</p>}
      {data?.warnings.map((w) => (
        <p key={w} className="notice">
          ▲ {w}
        </p>
      ))}
      <div className="search">
        <span aria-hidden="true">⌕</span>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search services" aria-label="Search services" />
        <span className="muted">{rows.length} services</span>
      </div>
      <div className="card flush scroll">
        <table className="rows big">
          <thead>
            <tr>
              {COLUMNS.map(([k, label]) => (
                <th key={k} aria-sort={sort[0] === k ? (sort[1] === 1 ? "ascending" : "descending") : "none"}>
                  <button className="sort" onClick={() => setSort([k, sort[0] === k ? (-sort[1] as 1 | -1) : k === "name" ? 1 : -1])}>
                    {label} {sort[0] === k ? (sort[1] === 1 ? "↑" : "↓") : ""}
                  </button>
                </th>
              ))}
              <th>Go to</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.name}>
                <td>
                  <a href={href(["services", s.name])}>
                    <b>{s.name}</b>
                  </a>
                </td>
                <td>{s.rate === null ? "–" : rate(s.rate)}</td>
                <td>{s.errorRatio === null ? "–" : <ErrorRate value={s.errorRatio} />}</td>
                <td>{s.p95 === null ? "–" : seconds(s.p95)}</td>
                <td className="nowrap">
                  {s.signals.includes("traces") && <a href={href(["traces"], { f: `service=${s.name}` })}>Traces</a>}{" "}
                  {s.signals.includes("logs") && <a href={href(["logs"], { f: `service=${s.name}` })}>Logs</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !rows.length && <p className="empty center">No services found</p>}
      </div>
    </div>
  );
}

export function ErrorRate({ value }: { value: number }) {
  return value >= BAD ? <span className="pill error">✕ {percent(value)}</span> : <>{percent(value)}</>;
}

export function ServicePage({ name, config }: { name: string; config: Config }) {
  const time = useTime();
  const base = `/api/services/${encodeURIComponent(name)}`;
  const metrics = useApi<Metrics>(config.metrics ? `${base}/metrics?${time.query}` : null);
  const resources = useApi<{ resources: Resource[] }>(config.traces ? `${base}/resources?${time.query}` : null);
  const map = useApi<{ edges: Edge[] }>(config.traces ? `/api/map?${time.query}` : null);
  const summary = useServices().data?.services.find((s) => s.name === name);
  const f = `service=${name}`;
  const stats: [string, string, boolean][] = [
    ["Requests", summary?.rate == null ? "–" : rate(summary.rate), false],
    ["Error rate", summary?.errorRatio == null ? "–" : percent(summary.errorRatio), (summary?.errorRatio ?? 0) >= BAD],
    ["p95 latency", summary?.p95 == null ? "–" : seconds(summary.p95), false],
  ];
  const neighbours = (label: string, names: string[]) =>
    names.length > 0 && (
      <p>
        <span className="muted">{label}</span>{" "}
        {names.map((n) => (
          <a key={n} className="chip" href={href(["services", n])}>
            {n}
          </a>
        ))}
      </p>
    );
  const edges = map.data?.edges ?? [];
  return (
    <div className="page">
      <div className="summary">
        {config.metrics &&
          stats.map(([label, value, bad]) => (
            <div key={label} className="stat">
              <span>{label}</span>
              <strong className={bad ? "t-error" : ""}>
                {bad && "✕ "}
                {value}
              </strong>
            </div>
          ))}
        <div className="links">
          {config.traces && (
            <>
              <a className="button" href={href(["traces"], { f })}>
                View traces
              </a>
              <a className="button" href={href(["traces"], { f: [f, "status=error"] })}>
                View errors
              </a>
            </>
          )}
          {config.logs && (
            <a className="button" href={href(["logs"], { f })}>
              View logs
            </a>
          )}
          {config.metrics && (
            <a className="button" href={href(["metrics"])}>
              View metrics
            </a>
          )}
        </div>
      </div>
      {metrics.error && <p className="notice error">✕ Metrics: {metrics.error}</p>}
      {metrics.data && (
        <div className="charts">
          {(
            [
              ["Requests", "rate", rate, "var(--series-1)"],
              ["Error rate", "errorRatio", percent, "var(--critical)"],
              ["p95 latency", "p95", seconds, "var(--series-1)"],
            ] as const
          ).map(([title, key, format, color]) => (
            <LineChart
              key={key}
              title={title}
              label={title}
              lines={[{ key, label: title, color, points: metrics.data!.series[key] }]}
              step={metrics.data!.step}
              format={format}
            />
          ))}
        </div>
      )}
      {(edges.some((e) => e.parent === name) || edges.some((e) => e.child === name)) && (
        <section className="card deps">
          {neighbours("Called by", edges.filter((e) => e.child === name).map((e) => e.parent))}
          {neighbours("Calls", edges.filter((e) => e.parent === name).map((e) => e.child))}
        </section>
      )}
      {config.traces && (
        <section className="card flush">
          <h3>Resources</h3>
          {resources.error && <p className="notice error">✕ {resources.error}</p>}
          {resources.data?.resources.length === 0 && <p className="empty center">No spans in this time range</p>}
          {!!resources.data?.resources.length && (
            <div className="scroll">
              <table className="rows big">
                <thead>
                  <tr>
                    <th className="wide">Operation</th>
                    <th>Spans</th>
                    <th>p50</th>
                    <th>p95</th>
                    <th>Error rate</th>
                  </tr>
                </thead>
                <tbody>
                  {resources.data.resources.map((r) => (
                    <tr key={r.name}>
                      <td>
                        <a href={href(["traces"], { f: [f, `name=${r.name}`] })}>{r.name}</a>
                      </td>
                      <td>{count(r.hits)}</td>
                      <td>{duration(r.p50Us)}</td>
                      <td>{duration(r.p95Us)}</td>
                      <td>
                        <ErrorRate value={r.errorRatio} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const NODE = { w: 170, h: 52, gapX: 90, gapY: 24 };

/** Places each service one column to the right of its furthest caller. */
export function columns(edges: Edge[]): Map<string, number> {
  const col = new Map<string, number>();
  for (const e of edges) col.set(e.parent, 0).set(e.child, 0);
  // The limit stops services that call each other from moving right forever.
  for (let i = 0; i < col.size; i++) {
    let moved = false;
    for (const e of edges) {
      const next = col.get(e.parent)! + 1;
      if (e.parent !== e.child && next > col.get(e.child)! && next < col.size) {
        col.set(e.child, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return col;
}

export function ServiceMap() {
  const time = useTime();
  const { data, error } = useApi<{ edges: Edge[] }>(`/api/map?${time.query}`);
  const services = new Map((useServices().data?.services ?? []).map((s) => [s.name, s]));
  if (error) return <p className="notice error">✕ {error}</p>;
  if (!data) return null;
  if (!data.edges.length)
    return (
      <div className="page">
        <p className="empty center">
          No calls between services found. The map needs VictoriaTraces to run with <code>-servicegraph.enableTask=true</code>, and takes about a
          minute to fill in.
        </p>
      </div>
    );
  const place = new Map<string, { x: number; y: number }>();
  const used = new Map<number, number>();
  for (const [name, c] of [...columns(data.edges)].sort(([a], [b]) => a.localeCompare(b))) {
    const row = used.get(c) ?? 0;
    used.set(c, row + 1);
    place.set(name, { x: 20 + c * (NODE.w + NODE.gapX), y: 20 + row * (NODE.h + NODE.gapY) });
  }
  const width = Math.max(...[...place.values()].map((p) => p.x)) + NODE.w + 20;
  const height = Math.max(...[...place.values()].map((p) => p.y)) + NODE.h + 20;
  return (
    <div className="page">
      <div className="card scroll">
        <svg className="map" width={width} height={height} role="group" aria-label="Service map">
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 8 4 0 8z" />
            </marker>
          </defs>
          {data.edges
            .filter((e) => e.parent !== e.child)
            .map((e) => {
              const a = place.get(e.parent)!;
              const b = place.get(e.child)!;
              const [x1, y1, x2, y2] = [a.x + NODE.w, a.y + NODE.h / 2, b.x - 2, b.y + NODE.h / 2];
              const mid = (x1 + x2) / 2;
              return (
                <g key={`${e.parent}>${e.child}`}>
                  <path className="edge" d={`M${x1},${y1}C${mid},${y1} ${mid},${y2} ${x2},${y2}`} markerEnd="url(#arrow)" />
                  <text x={mid} y={(y1 + y2) / 2 - 6} textAnchor="middle">
                    {count(e.callCount)}
                  </text>
                </g>
              );
            })}
          {[...place].map(([name, p]) => {
            const s = services.get(name);
            const bad = (s?.errorRatio ?? 0) >= BAD;
            return (
              <a key={name} href={href(["services", name])} aria-label={`${name}${bad ? ", high error rate" : ""}`}>
                <rect className={bad ? "bad" : ""} x={p.x} y={p.y} width={NODE.w} height={NODE.h} rx={6} />
                <text className="title" x={p.x + 12} y={p.y + 22}>
                  {bad && "✕ "}
                  {name.length > 20 ? `${name.slice(0, 19)}…` : name}
                </text>
                <text x={p.x + 12} y={p.y + 40}>
                  {s?.rate == null ? "no metrics" : `${rate(s.rate)} · ${percent(s.errorRatio ?? 0)} errors`}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
      <p className="muted">Arrows show calls from one service to another, with the number of calls.</p>
    </div>
  );
}
