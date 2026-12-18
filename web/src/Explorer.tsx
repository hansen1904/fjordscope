import { type KeyboardEvent, useEffect, useState } from "react";
import { type Config, type Facet, type Histogram, type Log, type SpanRow, useApi } from "./api";
import { Attributes } from "./Attributes";
import { groupColor, VolumeChart } from "./Chart";
import { clock, count, dateTime, duration } from "./format";
import { Panel } from "./Panel";
import { href, setParams, useRoute } from "./route";
import { useTime } from "./time";
import { Level, TraceView } from "./TraceView";

type Signal = "logs" | "spans";
/** Facets that start open. Others start closed to keep the sidebar short. */
const OPEN = ["service", "level", "status", "name", "span_attr:http.response.status_code"];
const LABELS: Record<string, string> = { service: "Service", level: "Level", status: "Status", name: "Operation" };
export const fieldLabel = (f: string) => LABELS[f] ?? f.replace(/^(span|resource)_attr:/, "");

const split = (f: string) => {
  const i = f.indexOf("=");
  return { field: f.slice(0, i), value: f.slice(i + 1) };
};

/** The query string shared by the list, the histogram and the facets. */
function searchQuery(params: URLSearchParams, time: string): string {
  const q = new URLSearchParams(time);
  for (const k of ["q", "f", "minMs", "maxMs", "root"]) for (const v of params.getAll(k)) q.append(k, v);
  return q.toString();
}

function toggleFilter(params: URLSearchParams, field: string, value: string) {
  const f = `${field}=${value}`;
  const all = params.getAll("f");
  setParams({ f: all.includes(f) ? all.filter((x) => x !== f) : [...all, f], sel: null });
}

export function Explorer({ signal, config }: { signal: Signal; config: Config }) {
  const { params } = useRoute();
  const time = useTime();
  const query = searchQuery(params, time.query);
  const sort = params.get("sort") === "duration" ? "&sort=duration" : "";
  const base = `/api/explore/${signal}`;
  const list = useApi<{ rows: (Log | SpanRow)[]; limit: number }>(`${base}/list?${query}${sort}`);
  const histogram = useApi<Histogram>(`${base}/histogram?${query}`);
  const facets = useApi<{ facets: Facet[] }>(`${base}/facets?${query}`);
  const [selected, setSelected] = useState<Log | SpanRow | null>(null);
  const [facetsOpen, setFacetsOpen] = useState(false);

  const rows = list.data?.rows ?? [];
  const same = (a: Log | SpanRow, b: Log | SpanRow) =>
    a.time === b.time && a.spanId === b.spanId && ("message" in a && "message" in b ? a.message === b.message : true);
  const index = selected ? rows.findIndex((r) => same(r, selected)) : -1;
  const step = (d: 1 | -1) => {
    const next = rows[index + d];
    if (next) setSelected(next);
  };
  const filters = params.getAll("f");
  const addFilter = (field: string, value: string, exclude: boolean) => {
    const f = `${exclude ? "-" : ""}${field}=${value}`;
    if (!filters.includes(f)) setParams({ f: [...filters, f] });
    setSelected(null);
  };

  return (
    <div className="explorer">
      <SearchBar signal={signal} />
      {list.error && <p className="notice error">✕ {list.error}</p>}
      <div className="explorer-body">
        <button className="facet-toggle" aria-expanded={facetsOpen} onClick={() => setFacetsOpen(!facetsOpen)}>
          ☰ Filters
        </button>
        <div className={`facets ${facetsOpen ? "open" : ""}`} aria-busy={facets.loading && !time.live}>
          {signal === "spans" && <DurationFacet key={`${params.get("minMs")}-${params.get("maxMs")}`} />}
          {facets.data?.facets.map((f) => <FacetGroup key={f.field} facet={f} params={params} />)}
          {facets.error && !list.error && <p className="empty">Could not load filters</p>}
        </div>
        <div className="results">
          {histogram.data && <VolumeChart data={histogram.data} />}
          <div className="result-bar">
            <strong>{histogram.data ? count(histogram.data.total) : "–"}</strong> {signal === "logs" ? "logs" : "spans"}
            {list.data && histogram.data && histogram.data.total > rows.length && (
              <span className="muted">
                · showing the {params.get("sort") === "duration" ? "slowest" : "newest"} {rows.length}
              </span>
            )}
            {signal === "spans" && (
              <div className="right">
                <label className="check">
                  <input type="checkbox" checked={params.get("root") === "1"} onChange={(e) => setParams({ root: e.target.checked ? "1" : null })} />{" "}
                  Root spans only
                </label>
                <select aria-label="Sort" value={params.get("sort") ?? ""} onChange={(e) => setParams({ sort: e.target.value || null })}>
                  <option value="">Newest first</option>
                  <option value="duration">Slowest first</option>
                </select>
              </div>
            )}
          </div>
          <div className="scroll" aria-busy={list.loading && !time.live}>
            {signal === "logs" ? (
              <LogTable rows={rows as Log[]} index={index} onSelect={setSelected} />
            ) : (
              <SpanTable rows={rows as SpanRow[]} index={index} onSelect={setSelected} />
            )}
          </div>
          {list.data && !rows.length && (
            <p className="empty center">
              Nothing matches in this time range.{" "}
              {(filters.length > 0 || params.get("q")) && <button onClick={() => setParams({ f: null, q: null, minMs: null, maxMs: null, root: null })}>Clear filters</button>}
            </p>
          )}
        </div>
      </div>
      {selected && "message" in selected && (
        <LogPanel log={selected} config={config} onClose={() => setSelected(null)} onStep={step} onFilter={addFilter} />
      )}
      {selected && !("message" in selected) && (
        <Panel
          label="Trace"
          title={<a href={href(["trace", selected.traceId], { span: selected.spanId })}>Open full page ↗</a>}
          onClose={() => setSelected(null)}
          onStep={step}
        >
          <TraceView key={selected.spanId} id={selected.traceId} spanId={selected.spanId} />
        </Panel>
      )}
    </div>
  );
}

function SearchBar({ signal }: { signal: Signal }) {
  const { params } = useRoute();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);
  const filters = params.getAll("f");
  const remove = (f: string) => setParams({ f: filters.filter((x) => x !== f) });
  const [min, max] = [params.get("minMs"), params.get("maxMs")];
  return (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault();
        setParams({ q: draft.trim() || null });
      }}
    >
      <span aria-hidden="true">⌕</span>
      {filters.map((f) => {
        const { field, value } = split(f);
        const not = field.startsWith("-");
        return (
          <span key={f} className={`chip ${not ? "not" : ""}`}>
            {not && "NOT "}
            {fieldLabel(not ? field.slice(1) : field)}: {value || "none"}
            <button type="button" aria-label={`Remove filter ${f}`} onClick={() => remove(f)}>
              ✕
            </button>
          </span>
        );
      })}
      {(min || max) && (
        <span className="chip">
          Duration: {min ? duration(Number(min) * 1000) : "0"} – {max ? duration(Number(max) * 1000) : "∞"}
          <button type="button" aria-label="Remove duration filter" onClick={() => setParams({ minMs: null, maxMs: null })}>
            ✕
          </button>
        </span>
      )}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === "Backspace" && !draft && filters.length) remove(filters.at(-1)!);
        }}
        placeholder={signal === "logs" ? "Search logs, or write LogsQL" : "Search operations, or write LogsQL"}
        aria-label="Search"
      />
      {(filters.length > 0 || q || min || max) && (
        <button type="button" className="link" onClick={() => setParams({ f: null, q: null, minMs: null, maxMs: null })}>
          Clear
        </button>
      )}
    </form>
  );
}

function DurationFacet() {
  const { params } = useRoute();
  const [min, setMin] = useState(params.get("minMs") ?? "");
  const [max, setMax] = useState(params.get("maxMs") ?? "");
  return (
    <details open>
      <summary>Duration</summary>
      <form
        className="minmax"
        onSubmit={(e) => {
          e.preventDefault();
          setParams({ minMs: min || null, maxMs: max || null });
        }}
      >
        <input type="number" min="0" step="1" placeholder="Min" aria-label="Minimum duration in ms" value={min} onChange={(e) => setMin(e.target.value)} />
        <span>–</span>
        <input type="number" min="0" step="1" placeholder="Max" aria-label="Maximum duration in ms" value={max} onChange={(e) => setMax(e.target.value)} />
        <span>ms</span>
        <button>Apply</button>
      </form>
    </details>
  );
}

function FacetGroup({ facet, params }: { facet: Facet; params: URLSearchParams }) {
  const active = params.getAll("f").map(split).filter((f) => f.field === facet.field).map((f) => f.value);
  // Keep selected values visible, even when nothing matches them any more.
  const values = [...facet.values, ...active.filter((a) => !facet.values.some((v) => v.value === a)).map((value) => ({ value, count: 0 }))];
  const top = Math.max(1, ...values.map((v) => v.count));
  const colored = facet.field === "level" || facet.field === "status";
  if (!values.length) return null;
  return (
    <details open={OPEN.includes(facet.field) || active.length > 0}>
      <summary title={facet.field}>
        {fieldLabel(facet.field)} {active.length > 0 && <span className="n">{active.length}</span>}
      </summary>
      <ul>
        {values.map((v) => (
          <li key={v.value}>
            <label>
              <input type="checkbox" checked={active.includes(v.value)} onChange={() => toggleFilter(params, facet.field, v.value)} />
              {colored && <i style={{ background: groupColor(v.value) }} />}
              <span className="value" title={v.value}>
                {v.value || "none"}
              </span>
              <span className="count">{count(v.count)}</span>
              <span className="meter" style={{ width: `${(v.count / top) * 100}%` }} />
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}

const rowProps = (selected: boolean, open: () => void) => ({
  tabIndex: 0,
  "aria-selected": selected,
  onClick: open,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === "Enter") open();
  },
});

function LogTable({ rows, index, onSelect }: { rows: Log[]; index: number; onSelect: (l: Log) => void }) {
  if (!rows.length) return null;
  return (
    <table className="rows pick">
      <thead>
        <tr>
          <th>Date</th>
          <th>Level</th>
          <th>Service</th>
          <th className="wide">Message</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l, i) => (
          <tr key={i} className={`lv-${l.level || "none"}`} {...rowProps(i === index, () => onSelect(l))}>
            <td className="mono nowrap">{dateTime(new Date(l.time), true)}</td>
            <td>
              <Level level={l.level} />
            </td>
            <td className="nowrap">{l.service || "–"}</td>
            <td className="mono wide clip">{l.message || JSON.stringify(l.fields)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SpanTable({ rows, index, onSelect }: { rows: SpanRow[]; index: number; onSelect: (s: SpanRow) => void }) {
  if (!rows.length) return null;
  const top = Math.max(1, ...rows.map((r) => r.durationUs));
  return (
    <table className="rows pick">
      <thead>
        <tr>
          <th>Date</th>
          <th>Service</th>
          <th className="wide">Operation</th>
          <th>Duration</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s, i) => (
          <tr key={`${s.spanId}-${i}`} className={s.error ? "lv-error" : "lv-info"} {...rowProps(i === index, () => onSelect(s))}>
            <td className="mono nowrap">{dateTime(new Date(s.time), true)}</td>
            <td className="nowrap">{s.service}</td>
            <td className="wide clip">{s.name}</td>
            <td className="nowrap">
              <span className="dbar">
                <span style={{ width: `${(s.durationUs / top) * 100}%` }} />
              </span>{" "}
              {duration(s.durationUs)}
            </td>
            <td>
              <span className={`pill ${s.error ? "error" : "ok"}`}>
                {s.error && "✕ "}
                {s.httpStatus || (s.error ? "error" : "ok")}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type LogPanelProps = {
  log: Log;
  config: Config;
  onClose: () => void;
  onStep: (d: 1 | -1) => void;
  onFilter: (field: string, value: string, exclude: boolean) => void;
};

function LogPanel({ log, config, onClose, onStep, onFilter }: LogPanelProps) {
  const [tab, setTab] = useState<"attributes" | "trace">("attributes");
  const hasTrace = config.traces && log.traceId !== "";
  return (
    <Panel
      label="Log"
      title={
        <>
          <Level level={log.level} /> {clock(new Date(log.time), true)} {log.service && <a href={href(["services", log.service])}>{log.service}</a>}
        </>
      }
      onClose={onClose}
      onStep={onStep}
    >
      <pre className="message">{log.message}</pre>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "attributes"} onClick={() => setTab("attributes")}>
          Attributes
        </button>
        {hasTrace && (
          <button role="tab" aria-selected={tab === "trace"} onClick={() => setTab("trace")}>
            Trace
          </button>
        )}
      </div>
      {tab === "trace" && hasTrace ? (
        <TraceView key={`${log.traceId}-${log.spanId}`} id={log.traceId} spanId={log.spanId} />
      ) : (
        <Attributes fields={log.fields} onFilter={onFilter} />
      )}
    </Panel>
  );
}
