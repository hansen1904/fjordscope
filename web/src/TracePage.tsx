import { type CSSProperties, useMemo, useState } from "react";
import { type Log, type Span, type Trace, useApi } from "./api";
import { dateTime, duration } from "./format";
import { Fields, Logs } from "./Logs";

type Row = { span: Span; depth: number };

/** Orders spans as a tree. Spans whose parent is missing become roots. */
function tree(spans: Span[]): Row[] {
  const ids = new Set(spans.map((s) => s.id));
  const children = new Map<string, Span[]>();
  for (const s of spans) {
    const parent = ids.has(s.parentId) && s.parentId !== s.id ? s.parentId : "";
    children.set(parent, [...(children.get(parent) ?? []), s]);
  }
  const rows: Row[] = [];
  const seen = new Set<Span>();
  const visit = (span: Span, depth: number) => {
    if (seen.has(span)) return;
    seen.add(span);
    rows.push({ span, depth });
    for (const c of children.get(span.id) ?? []) visit(c, depth + 1);
  };
  for (const root of children.get("") ?? []) visit(root, 0);
  for (const s of spans) visit(s, 0); // broken data: spans in a parent cycle
  return rows;
}

export function TracePage({ id }: { id: string }) {
  const { data, error } = useApi<{ trace: Trace; logs: Log[]; warnings: string[] }>(`/api/traces/${encodeURIComponent(id)}`);
  const [selected, setSelected] = useState<Span | null>(null);
  const rows = useMemo(() => (data ? tree(data.trace.spans) : []), [data]);
  if (error) return <p className="notice error">✕ {error}</p>;
  if (!data) return <p className="empty">Loading trace…</p>;

  const { trace } = data;
  const services = [...new Set(trace.spans.map((s) => s.service))].sort();
  const color = (service: string) => {
    const i = services.indexOf(service);
    return i < 8 ? `var(--series-${i + 1})` : "var(--muted)";
  };
  const total = Math.max(1, trace.durationUs);
  const logs = selected
    ? data.logs.filter((l) => (l.spanId ? l.spanId === selected.id : l.service === selected.service))
    : data.logs;

  return (
    <>
      <nav className="crumbs">
        <a href="#/">Services</a> / <a href={`#/services/${encodeURIComponent(trace.service)}`}>{trace.service}</a>
      </nav>
      <h1>{trace.name}</h1>
      <p className="meta">
        {dateTime(new Date(trace.start))} · {duration(trace.durationUs)} · {trace.spanCount} spans
        {trace.errorCount > 0 && <span className="level error"> · ✕ {trace.errorCount} failed</span>} · <code>{trace.id}</code>
      </p>
      {data.warnings.map((w) => (
        <p key={w} className="notice">▲ {w}</p>
      ))}
      <div className="split">
        <section className="card">
          <h2>Spans</h2>
          <div className="axis" aria-hidden="true">
            <div>
              <span>0</span>
              <span>{duration(total / 2)}</span>
              <span>{duration(total)}</span>
            </div>
          </div>
          <ul className="spans">
            {rows.map(({ span, depth }) => (
              <li key={span.id}>
                <button
                  className="span"
                  aria-pressed={selected === span}
                  onClick={() => setSelected(selected === span ? null : span)}
                  title={`${span.service}: ${span.name}, ${duration(span.durationUs)}`}
                >
                  <span className="name" style={{ paddingLeft: Math.min(depth, 12) * 14 }}>
                    <i style={{ background: color(span.service) }} />
                    <span>
                      <b>{span.service}</b> {span.name}
                    </span>
                  </span>
                  <span className="track">
                    <span
                      className="bar"
                      style={
                        {
                          left: `${(span.offsetUs / total) * 100}%`,
                          width: `${(span.durationUs / total) * 100}%`,
                          background: color(span.service),
                        } as CSSProperties
                      }
                    />
                  </span>
                  <span className="dur">
                    {span.error && <span className="level error">✕ </span>}
                    {duration(span.durationUs)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <div className="fields">
              <h3>
                {selected.service} {selected.name}
              </h3>
              <Fields fields={selected.tags} />
            </div>
          )}
        </section>
        <section className="card">
          <h2>
            Logs{" "}
            {selected && (
              <button className="link" onClick={() => setSelected(null)}>
                Only {selected.service} {selected.name}. Show all
              </button>
            )}
          </h2>
          {logs.length ? <Logs logs={logs} showService /> : <p className="empty">No logs found for this {selected ? "span" : "trace"}</p>}
        </section>
      </div>
    </>
  );
}
