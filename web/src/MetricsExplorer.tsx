import { useEffect, useMemo, useState } from "react";
import { type Config, type Metric, type Series, useApi } from "./api";
import { Button, ENV_NOT_SET, FilterChip, Input, LineChart, Select, StatusBadge, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./ds";
import { bytes, number, percent, seconds } from "./format";
import { AGGREGATIONS, buildQuery, type Filter } from "./metricsql";
import { href, setParams, useRoute } from "./route";
import { align } from "./ServicePage";
import { useTime, zoomTo } from "./time";
import { slotAt, slotColor, useSlot } from "./names";
import { Card, Notice, Page } from "./ui";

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
  const labels = useApi<{ labels: string[] }>(metric ? `/api/metrics/labels?${time.query}&metric=${encodeURIComponent(metric.name)}` : null).data?.labels;
  const env = useMemo(() => {
    if (!time.env) return undefined;
    // Leave out labels that this metric does not have, to keep the query short.
    const known = config.environmentLabels.filter((l) => labels?.includes(l));
    return { labels: known.length ? known : config.environmentLabels, value: time.env === ENV_NOT_SET ? "" : time.env };
  }, [time.env, labels, config]);
  const query = expr ?? (metric && (labels || !env) ? buildQuery(metric, agg, by, filters, time.end - time.start, env) : null);
  const result = useApi<{ step: number; total: number; series: Series[] }>(
    query ? `/api/metrics/query?${time.query}&query=${encodeURIComponent(query)}` : null,
  );
  const format = formatter(expr === null ? metric : undefined, agg);
  return (
    <Page fill env title="Metrics">
      <div className="metrics">
        <MetricList metrics={names.data?.metrics} truncated={!!names.data?.truncated} current={expr === null ? metric?.name : undefined} />
        <div className="metric-main">
          {names.error && <Notice tone="error">{names.error}</Notice>}
          {names.data && !metric && expr === null && (
            <Notice tone="info">{picked ? `${picked} has no data in this environment and time range.` : "No metrics found in this environment and time range."}</Notice>
          )}
          {expr !== null && time.env && <Notice tone="info">A query you write yourself is not limited to the chosen environment.</Notice>}
          {(metric || expr !== null) && (
            <Card className="pad">
              {expr !== null ? <CodeEditor expr={expr} /> : metric && <Builder metric={metric} labels={labels ?? []} agg={agg} by={by} filters={filters} query={query ?? ""} />}
            </Card>
          )}
          {result.error && query && <Notice tone="error">{result.error}</Notice>}
          {result.data && query && (
            <Results data={result.data} title={expr ?? `${metric?.name ?? ""} · ${aggs.find((a) => a.id === agg)?.label ?? ""}`} format={format} config={config} />
          )}
        </div>
      </div>
    </Page>
  );
}

function MetricList({ metrics, truncated, current }: { metrics?: Metric[]; truncated: boolean; current?: string }) {
  const [find, setFind] = useState("");
  const words = find.toLowerCase().split(/\s+/);
  const found = (metrics ?? []).filter((m) => words.every((w) => m.name.toLowerCase().includes(w)));
  return (
    <div className="metric-list">
      <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a metric" aria-label="Find a metric" />
      <ul>
        {found.slice(0, LIST_LIMIT).map((m) => (
          <li key={m.name}>
            <button
              aria-current={m.name === current || undefined}
              onClick={() => setParams({ m: m.name, agg: null, by: null, f: null, expr: null })}
            >
              <span>{m.name}</span>
              <StatusBadge size="sm">{m.type}</StatusBadge>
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

type BuilderProps = { metric: Metric; labels: string[]; agg: string; by: string[]; filters: Filter[]; query: string };
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

function Builder({ metric, labels, agg, by, filters, query }: BuilderProps) {
  const time = useTime();
  const { params } = useRoute();
  const raw = params.getAll("f");
  const [label, setLabel] = useState("");
  useEffect(() => setLabel(""), [metric.name]);
  const values = useApi<{ values: string[] }>(
    label ? `/api/metrics/labels?${time.query}&metric=${encodeURIComponent(metric.name)}&label=${encodeURIComponent(label)}` : null,
  );
  const swap = (i: number, to?: string) => setParams({ f: raw.flatMap((f, j) => (i !== j ? [f] : to ? [to] : [])) });
  return (
    <>
      <div className="builder">
        <b className="mono">{metric.name}</b>
        <Select width={170} aria-label="Aggregation" value={agg} options={AGGREGATIONS[metric.type].map((a) => ({ value: a.id, label: a.label }))} onValueChange={(v) => setParams({ agg: v })} />
        <span className="muted">by</span>
        {by.map((l) => (
          <span key={l} className="group-chip">
            {l}
            <button aria-label={`Stop grouping by ${l}`} onClick={() => setParams({ by: by.filter((x) => x !== l) })}>
              ×
            </button>
          </span>
        ))}
        {/* The key resets the menu after each choice. */}
        <Select key={by.join()} width={150} aria-label="Group by" placeholder={by.length ? "+ label" : "everything"} options={options(labels.filter((l) => !by.includes(l)))} onValueChange={(v) => setParams({ by: [...by, v] })} />
        <span className="muted">where</span>
        {filters.map((f, i) => (
          <FilterChip
            key={raw[i]}
            field={f.label}
            value={f.value || "not set"}
            exclude={f.exclude}
            onRemove={() => swap(i)}
            onClick={() => swap(i, `${f.exclude ? "" : "-"}${f.label}=${f.value}`)}
          />
        ))}
        <Select key={`${raw.join()}-${label === ""}`} width={150} aria-label="Filter label" placeholder="+ filter" value={label || undefined} options={options(labels)} onValueChange={setLabel} />
        {label && values.data && !values.loading && (
          <Select
            key={label}
            width={180}
            defaultOpen
            aria-label="Filter value"
            placeholder="is…"
            options={options(values.data.values.filter(Boolean))}
            onValueChange={(v) => {
              const f = `${label}=${v}`;
              if (!raw.includes(f)) setParams({ f: [...raw, f] });
              setLabel("");
            }}
          />
        )}
        <Button className="end" size="sm" onClick={() => setParams({ expr: query })}>
          Edit as MetricsQL
        </Button>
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
      <Button type="submit" variant="primary">
        Run query
      </Button>
      <span className="muted">Ctrl+Enter or ⌘+Enter</span>
      <Button className="end" onClick={() => setParams({ expr: null })}>
        Back to builder
      </Button>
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
  const time = useTime();
  const [hover, setHover] = useState<string | null>(null);
  const serviceSlot = useSlot();
  const rows = useMemo(() => {
    const keyed = data.series.map((s) => ({ ...s, key: JSON.stringify(Object.entries(s.labels).sort()) }));
    // One line per service takes the colour the service has everywhere else.
    const services = new Set(keyed.map((s) => s.service).filter(Boolean)).size === keyed.length;
    // Colours go by name, not by rank, so they stay put while values change.
    const order = keyed.map((s) => s.key).sort();
    return keyed.map((s) => {
      const i = order.indexOf(s.key);
      const label = Object.entries(s.labels).map(([k, v]) => (k === "__name__" ? v : `${k}: ${v}`)).join(", ") || "all";
      return { ...s, label, slot: services ? serviceSlot(s.service!) : slotAt(i) };
    });
  }, [data, serviceSlot]);
  const { times, values } = useMemo(() => align(rows.map((r) => r.points), data.step, time.start, time.end), [rows, data, time.start, time.end]);
  return (
    <>
      <Card className="pad">
        <LineChart
          title={title}
          times={times}
          series={rows.map((r, i) => ({ name: r.label, values: values[i]!, colorIndex: r.slot }))}
          hideLegend
          endLabels={false}
          highlight={hover}
          height={300}
          formatValue={format}
          onZoom={([a, b]) => zoomTo(a / 1000, b / 1000)}
        />
      </Card>
      {rows.length > 0 && (
        <div className="card scroll">
          <Table density="summary" className="wide">
            <TableHead>
              <TableHeaderCell className="grow">Series</TableHeaderCell>
              <TableHeaderCell numeric>Average</TableHeaderCell>
              <TableHeaderCell numeric>Min</TableHeaderCell>
              <TableHeaderCell numeric>Max</TableHeaderCell>
              <TableHeaderCell numeric>Latest</TableHeaderCell>
              <TableHeaderCell className="goto">Go to</TableHeaderCell>
            </TableHead>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.key} onMouseEnter={() => setHover(s.label)} onMouseLeave={() => setHover(null)}>
                  <TableCell truncate title={s.label}>
                    <i className="key" style={{ background: slotColor(s.slot) }} /> <span className="mono">{s.label}</span>
                  </TableCell>
                  {[s.avg, s.min, s.max, s.last].map((v, i) => (
                    <TableCell key={i} numeric>
                      {format(v)}
                    </TableCell>
                  ))}
                  <TableCell className="goto">
                    {s.service ? (
                      <>
                        <a href={href(["services", s.service])}>Service</a> {config.traces && <a href={href(["traces"], { f: `service=${s.service}` })}>Traces</a>}{" "}
                        {config.logs && <a href={href(["logs"], { f: `service=${s.service}` })}>Logs</a>}
                      </>
                    ) : (
                      "–"
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
