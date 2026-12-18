import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { type Log, type Span, type Trace, useApi } from "./api";
import { Attributes } from "./Attributes";
import { clock, dateTime, duration, serviceColor } from "./format";
import { href } from "./route";

type Node = { span: Span; depth: number; row: number };

/**
 * Orders spans as a tree and gives each a flame graph row below its parent,
 * moving it further down when it would overlap a span that ran in parallel.
 * Spans whose parent is missing become roots.
 */
export function layout(spans: Span[]): Node[] {
  const ids = new Set(spans.map((s) => s.id));
  const children = new Map<string, Span[]>();
  for (const s of spans) {
    const parent = ids.has(s.parentId) && s.parentId !== s.id ? s.parentId : "";
    const list = children.get(parent);
    if (list) list.push(s);
    else children.set(parent, [s]);
  }
  const out: Node[] = [];
  const seen = new Set<Span>();
  const rows: Span[][] = [];
  const overlaps = (a: Span, b: Span) => a.offsetUs < b.offsetUs + b.durationUs && b.offsetUs < a.offsetUs + a.durationUs;
  const add = (root: Span) => {
    const stack = [{ span: root, depth: 0, min: 0 }];
    while (stack.length) {
      const { span, depth, min } = stack.pop()!;
      if (seen.has(span)) continue;
      seen.add(span);
      let row = min;
      while (rows[row]?.some((s) => overlaps(s, span))) row++;
      (rows[row] ??= []).push(span);
      out.push({ span, depth, row });
      for (const c of (children.get(span.id) ?? []).toReversed()) stack.push({ span: c, depth: depth + 1, min: row + 1 });
    }
  };
  for (const s of children.get("") ?? []) add(s);
  for (const s of spans) add(s); // broken data: spans in a parent cycle
  return out;
}

/** Time spent in each service itself, not counting time covered by child spans. */
function selfTimes(spans: Span[]): Map<string, number> {
  const out = new Map<string, number>();
  const children = Map.groupBy(spans, (s) => s.parentId);
  for (const s of spans) {
    let covered = 0;
    let until = s.offsetUs;
    const end = s.offsetUs + s.durationUs;
    for (const c of (children.get(s.id) ?? []).toSorted((a, b) => a.offsetUs - b.offsetUs)) {
      const from = Math.max(until, c.offsetUs);
      const to = Math.min(end, c.offsetUs + c.durationUs);
      if (to > from) {
        covered += to - from;
        until = to;
      }
    }
    out.set(s.service, (out.get(s.service) ?? 0) + s.durationUs - covered);
  }
  return out;
}

// New traces are not searchable right away, so a missing trace is retried for
// about 45 seconds before giving up.
const RETRY_MS = 5000;
const RETRIES = 9;

const VIEWS = [
  ["flame", "Flame Graph"],
  ["waterfall", "Waterfall"],
] as const;

export function TraceView({ id, spanId }: { id: string; spanId?: string }) {
  const [attempt, setAttempt] = useState(0);
  const { data, error, status, loading } = useApi<{ trace: Trace; logs: Log[]; warnings: string[] }>(
    `/api/traces/${encodeURIComponent(id)}${attempt ? `?attempt=${attempt}` : ""}`,
  );
  const waiting = status === 404 && attempt < RETRIES;
  useEffect(() => {
    if (!waiting || loading) return;
    const t = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
    return () => clearTimeout(t);
  }, [waiting, loading]);
  const [view, setView] = useState<"flame" | "waterfall">("flame");
  const [tab, setTab] = useState<"info" | "logs">("info");
  const [picked, setPicked] = useState<string | null>(spanId ?? null);
  const [allLogs, setAllLogs] = useState(true);
  const nodes = useMemo(() => (data ? layout(data.trace.spans) : []), [data]);
  const shares = useMemo(() => {
    const times = [...selfTimes(data?.trace.spans ?? [])].sort((a, b) => b[1] - a[1]);
    const sum = times.reduce((a, [, t]) => a + t, 0) || 1;
    return times.map(([service, t]) => [service, t / sum] as const);
  }, [data]);
  if (waiting) return <p className="empty">This trace is not searchable yet. New traces take about 30 seconds. Checking again…</p>;
  if (error) return <p className="notice error">✕ {error}</p>;
  if (!data) return <p className="empty">Loading trace…</p>;

  const { trace } = data;
  const names = trace.spans.map((s) => s.service);
  const color = (service: string) => serviceColor(service, names);
  const total = Math.max(1, trace.durationUs);
  const selected = trace.spans.find((s) => s.id === picked) ?? nodes[0]!.span;
  const logs = allLogs
    ? data.logs
    : data.logs.filter((l) => (l.spanId ? l.spanId === selected.id : l.service === selected.service));
  const place = (s: Span): CSSProperties => ({ left: `${(s.offsetUs / total) * 100}%`, width: `${(s.durationUs / total) * 100}%` });
  const describe = (s: Span) => `${s.service}: ${s.name}, ${duration(s.durationUs)}${s.error ? ", failed" : ""}`;

  return (
    <div className="trace">
      <div className="trace-head">
        <h2>
          <i style={{ background: color(trace.service) }} /> {trace.service} <span>{trace.name}</span>
        </h2>
        <p>
          <strong>{duration(trace.durationUs)}</strong> · {dateTime(new Date(trace.start))} · {trace.spanCount} spans
          {trace.errorCount > 0 && <span className="pill error">✕ {trace.errorCount} failed</span>}
        </p>
        <p className="muted">
          Trace <code>{trace.id}</code>
        </p>
      </div>
      {data.warnings.map((w) => (
        <p key={w} className="notice">
          ▲ {w}
        </p>
      ))}
      <div className="toolbar">
        <div className="seg" role="group" aria-label="View">
          {VIEWS.map(([v, label]) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
        </div>
        <div className="legend" title="Share of execution time spent in each service">
          {shares.map(([service, share]) => (
            <span key={service}>
              <i style={{ background: color(service) }} /> {service} <b>{share < 0.005 ? "<1" : Math.round(share * 100)}%</b>
            </span>
          ))}
        </div>
      </div>

      <div className={`ruler ${view}`} aria-hidden="true">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f}>{f === 0 ? "0" : duration(total * f)}</span>
        ))}
      </div>
      {view === "flame" ? (
        <div className="flame" style={{ height: (Math.max(...nodes.map((n) => n.row)) + 1) * 24 }}>
          {nodes.map(({ span, row }) => (
            <button
              key={span.id}
              className={span.error ? "failed" : ""}
              aria-pressed={selected === span}
              aria-label={describe(span)}
              title={describe(span)}
              style={{ ...place(span), top: row * 24, "--c": color(span.service) } as CSSProperties}
              onClick={() => setPicked(span.id)}
            >
              {span.error && "✕ "}
              <b>{span.service}</b> {span.name} <span>{duration(span.durationUs)}</span>
            </button>
          ))}
        </div>
      ) : (
        <ul className="spans">
          {nodes.map(({ span, depth }) => (
            <li key={span.id}>
              <button className="span" aria-pressed={selected === span} title={describe(span)} onClick={() => setPicked(span.id)}>
                <span className="name" style={{ paddingLeft: Math.min(depth, 12) * 12 }}>
                  <i style={{ background: color(span.service) }} />
                  <span>
                    <b>{span.service}</b> {span.name}
                  </span>
                </span>
                <span className="track">
                  <span className="bar" style={{ ...place(span), background: color(span.service) }} />
                </span>
                <span className="dur">
                  {span.error && <span className="t-error">✕ </span>}
                  {duration(span.durationUs)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="span-head">
        <i style={{ background: color(selected.service) }} />
        <a href={href(["services", selected.service])}>{selected.service}</a> {selected.name}
        <span className="muted">
          {duration(selected.durationUs)} ({((selected.durationUs / total) * 100).toFixed(1)}% of trace)
        </span>
        {selected.error && <span className="pill error">✕ {selected.tags["otel.status_description"] || "failed"}</span>}
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "info"} onClick={() => setTab("info")}>
          Info
        </button>
        <button role="tab" aria-selected={tab === "logs"} onClick={() => setTab("logs")}>
          Logs <span className="n">{data.logs.length}</span>
        </button>
      </div>
      {tab === "info" ? (
        <Attributes fields={selected.tags} />
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={!allLogs} onChange={(e) => setAllLogs(!e.target.checked)} /> Only the selected span
          </label>
          {logs.length ? <TraceLogs logs={logs} /> : <p className="empty">No logs found</p>}
        </>
      )}
    </div>
  );
}

function TraceLogs({ logs }: { logs: Log[] }) {
  return (
    <div className="scroll">
      <table className="rows">
        <tbody>
          {logs.map((l, i) => (
            <tr key={i} className={`lv-${l.level || "none"}`}>
              <td className="mono nowrap">{clock(new Date(l.time), true)}</td>
              <td>
                <Level level={l.level} />
              </td>
              <td className="nowrap">{l.service}</td>
              <td className="mono wide">
                {l.message}{" "}
                {l.approximate && (
                  <span className="pill dashed" title="This entry has no trace ID. It was matched on service and time.">
                    approximate
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ICON: Record<string, string> = { error: "✕ ", warn: "▲ " };
export const Level = ({ level }: { level: string }) => (
  <span className={`pill ${level}`}>
    {ICON[level]}
    {level || "none"}
  </span>
);
