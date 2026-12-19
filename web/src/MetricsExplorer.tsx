import { useEffect, useMemo, useState } from "react";
import { type Config, type Metric, type Series, useApi } from "./api";
import { LineChart } from "./Chart";
import { bytes, number, percent, seconds } from "./format";
import { AGGREGATIONS, buildQuery, type Filter } from "./metricsql";
import { href, setParams, useRoute } from "./route";
import { useTime } from "./time";

const LIST_LIMIT = 200;

/** Guesses a unit from the metric name, following the Prometheus conventions. */
function formatter(metric: Metric | undefined, agg: string) {
  if (!metric) return number;
  if (metric.type === "counter" || agg === "count") return (v: number) => `${number(v)}/s`;
  if (/_seconds$/.test(metric.name)) return seconds;
  if (/_bytes$/.test(metric.name)) return bytes;
  if (/_ratio$/.test(metric.name)) return percent;
  return number;
}

const parseFilter = (f: string): Filter => {
  const exclude = f.startsWith("-");
  const body = exclude ? f.slice(1) : f;
  const i = body.indexOf("=");
  return { label: body.slice(0, i), value: body.slice(i + 1), exclude };
};

export function MetricsExplorer({ config }: { config: Config }) {
  const { params } = useRoute();
  const time = useTime();
  const names = useApi<{ metrics: Metric[]; truncated: boolean }>(`/api/metrics/names?${time.query}`);
  const expr = params.get("expr");
  const picked = params.get("m");
  const metric = names.data?.metrics.find((m) => m.name === picked) ?? (picked ? undefined : names.data?.metrics[0]);
  const aggs = metric ? AGGREGATIONS[metric.type] : [];
  const agg = aggs.find((a) => a.id === params.get("agg"))?.id ?? aggs[0]?.id ?? "";
  const by = params.getAll("by");
  const filters = params.getAll("f").map(parseFilter);
  const query = expr ?? (metric ? buildQuery(metric, agg, by, filters, time.end - time.start) : null);
  const result = useApi<{ step: number; total: number; series: Series[] }>(
    query ? `/api/metrics/query?${time.query}&query=${encodeURIComponent(query)}` : null,
  );
  const format = formatter(expr === null ? metric : undefined, agg);
  return (
    <div className="metrics">
      <MetricList metrics={names.data?.metrics} truncated={!!names.data?.truncated} current={expr === null ? metric?.name : undefined} />
      <div className="page">
        {names.error && <p className="notice error">✕ {names.error}</p>}
        {names.data && !metric && expr === null && (
          <p className="notice">▲ {picked ? `${picked} has no data in this time range.` : "No metrics found in this time range."}</p>
        )}
        {(metric || expr !== null) && (
          <div className="card">
            {expr !== null ? (
              <CodeEditor expr={expr} />
            ) : (
              metric && <Builder metric={metric} agg={agg} by={by} filters={filters} query={query!} />
            )}
          </div>
        )}
        {result.error && query && <p className="notice error">✕ {result.error}</p>}
        {result.data && query && (
          <Results
            data={result.data}
            title={expr ?? `${metric?.name ?? ""} · ${aggs.find((a) => a.id === agg)?.label ?? ""}`}
            format={format}
            config={config}
          />
        )}
      </div>
    </div>
  );
}

function MetricList({ metrics, truncated, current }: { metrics?: Metric[]; truncated: boolean; current?: string }) {
  const [find, setFind] = useState("");
  const words = find.toLowerCase().split(/\s+/);
  const found = (metrics ?? []).filter((m) => words.every((w) => m.name.toLowerCase().includes(w)));
  return (
    <div className="metric-list">
      <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a metric" aria-label="Find a metric" />
      <ul>
        {found.slice(0, LIST_LIMIT).map((m) => (
          <li key={m.name}>
            <button
              aria-current={m.name === current || undefined}
              onClick={() => setParams({ m: m.name, agg: null, by: null, f: null, expr: null })}
            >
              <span>{m.name}</span>
              <span className="pill">{m.type}</span>
            </button>
          </li>
        ))}
      </ul>
      {metrics && (
        <p className="muted">
          {found.length > LIST_LIMIT ? `First ${LIST_LIMIT} of ${found.length} metrics. Search to narrow it down.` : `${found.length} metrics`}
          {truncated && " There are more metrics than Fjordscope can list."}
        </p>
      )}
    </div>
  );
}

type BuilderProps = { metric: Metric; agg: string; by: string[]; filters: Filter[]; query: string };

function Builder({ metric, agg, by, filters, query }: BuilderProps) {
  const time = useTime();
  const { params } = useRoute();
  const raw = params.getAll("f");
  const base = `/api/metrics/labels?${time.query}&metric=${encodeURIComponent(metric.name)}`;
  const labels = useApi<{ labels: string[] }>(base).data?.labels ?? [];
  const [label, setLabel] = useState("");
  useEffect(() => setLabel(""), [metric.name]);
  const values = useApi<{ values: string[] }>(label ? `${base}&label=${encodeURIComponent(label)}` : null);
  return (
    <>
      <div className="builder">
        <strong>{metric.name}</strong>
        <select aria-label="Aggregation" value={agg} onChange={(e) => setParams({ agg: e.target.value })}>
          {AGGREGATIONS[metric.type].map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <div className="group">
          <span>by</span>
          {by.map((l) => (
            <span key={l} className="chip">
              {l}
              <button aria-label={`Stop grouping by ${l}`} onClick={() => setParams({ by: by.filter((x) => x !== l) })}>
                ✕
              </button>
            </span>
          ))}
          <select aria-label="Group by" value="" onChange={(e) => setParams({ by: [...by, e.target.value] })}>
            <option value="">{by.length ? "+ label" : "everything"}</option>
            {labels.filter((l) => !by.includes(l)).map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </div>
        <div className="group">
          <span>where</span>
          {filters.map((f, i) => (
            <span key={raw[i]} className={`chip ${f.exclude ? "not" : ""}`}>
              {f.exclude && "NOT "}
              {f.label}: {f.value || "none"}
              <button aria-label={`Remove filter ${raw[i]}`} onClick={() => setParams({ f: raw.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </span>
          ))}
          <select aria-label="Filter label" value={label} onChange={(e) => setLabel(e.target.value)}>
            <option value="">+ filter</option>
            {labels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          {label && (
            <select
              aria-label="Filter value"
              value=""
              onChange={(e) => {
                const f = `${label}=${e.target.value}`;
                if (!raw.includes(f)) setParams({ f: [...raw, f] });
                setLabel("");
              }}
            >
              <option value="">{values.loading ? "Loading…" : "is…"}</option>
              {!values.loading && values.data?.values.map((v) => <option key={v}>{v}</option>)}
            </select>
          )}
        </div>
        <button className="end" onClick={() => setParams({ expr: query })}>
          Edit as MetricsQL
        </button>
      </div>
      <p className="query mono">{query}</p>
    </>
  );
}

function CodeEditor({ expr }: { expr: string }) {
  const [draft, setDraft] = useState(expr);
  useEffect(() => setDraft(expr), [expr]);
  const run = () => draft.trim() && setParams({ expr: draft.trim() });
  return (
    <form
      className="builder"
      onSubmit={(e) => {
        e.preventDefault();
        run();
      }}
    >
      <textarea
        className="mono"
        aria-label="MetricsQL query"
        spellCheck={false}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run();
          }
        }}
      />
      <button>Run</button>
      <span className="muted">Ctrl+Enter or ⌘+Enter</span>
      <button type="button" className="end" onClick={() => setParams({ expr: null })}>
        Back to builder
      </button>
    </form>
  );
}

type ResultsProps = {
  data: { step: number; total: number; series: Series[] };
  title: string;
  format: (v: number) => string;
  config: Config;
};

function Results({ data, title, format, config }: ResultsProps) {
  const [hover, setHover] = useState<string | null>(null);
  const rows = useMemo(() => {
    const keyed = data.series.map((s) => ({ ...s, key: JSON.stringify(Object.entries(s.labels).sort()) }));
    // Colours go by name, not by rank, so they stay put while values change.
    const order = keyed.map((s) => s.key).sort();
    return keyed.map((s) => {
      const i = order.indexOf(s.key);
      const label = Object.entries(s.labels).map(([k, v]) => (k === "__name__" ? v : `${k}: ${v}`)).join(", ") || "all";
      return { ...s, label, color: i < 8 ? `var(--series-${i + 1})` : "var(--muted)" };
    });
  }, [data]);
  return (
    <>
      <LineChart title={title} label={title} lines={rows} step={data.step} format={format} height={320} highlight={hover} />
      {rows.length > 0 && (
        <div className="card flush scroll">
          <table className="rows big">
            <thead>
              <tr>
                <th className="wide">Series</th>
                <th className="num">Average</th>
                <th className="num">Min</th>
                <th className="num">Max</th>
                <th className="num">Latest</th>
                <th>Go to</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.key} onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)}>
                  <td>
                    <i style={{ background: s.color }} />{" "}
                    {Object.keys(s.labels).length === 0
                      ? "All"
                      : Object.entries(s.labels).map(([k, v]) => (
                          <span key={k} className="chip">
                            {k}: {v}
                          </span>
                        ))}
                  </td>
                  {[s.avg, s.min, s.max, s.last].map((v, i) => (
                    <td key={i} className="num">
                      {format(v)}
                    </td>
                  ))}
                  <td>
                    {s.service ? (
                      <>
                        <a href={href(["services", s.service])}>Service</a>{" "}
                        {config.traces && <a href={href(["traces"], { f: `service=${s.service}` })}>Traces</a>}{" "}
                        {config.logs && <a href={href(["logs"], { f: `service=${s.service}` })}>Logs</a>}
                      </>
                    ) : (
                      "–"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.total > rows.length && (
        <p className="muted">
          Showing the {rows.length} highest of {data.total} series. Add a filter to see others.
        </p>
      )}
    </>
  );
}
