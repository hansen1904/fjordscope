import { useEffect, useMemo, useState } from "react";
import { type Log, type Span, type Trace, type TraceResponse, type Usual, useApi } from "./api";
import { Button, icons, Input, SegmentedControl, ServiceLegend, SidePanel, StatusBadge, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Tooltip } from "./ds";
import { clock, dateTime, duration } from "./format";
import { slotColor, useSlot } from "./names";
import { href, setParams, useRoute } from "./route";
import { SpanDetails, SpanMeta } from "./Span";
import { around, span as timeSpan } from "./time";
import { buildTree, serviceTimes, type Tree, usualDurations } from "./trace";
import { FlameGraph, Waterfall, type Zoom } from "./TraceChart";
import { VisitLink } from "./VisitLink";
import { Card, CopyButton, Dot, icon, LinkButton, Notice, Page, ServiceName, useKeys } from "./ui";

const RETRY_MS = 5000;
const RETRIES = 9;

export function useTrace(id: string) {
  const [attempt, setAttempt] = useState(0);
  const { data, error, status, loading } = useApi<TraceResponse>(id ? `/api/traces/${encodeURIComponent(id)}${attempt ? `?attempt=${attempt}` : ""}` : null);
  const waiting = status === 404 && attempt < RETRIES;
  useEffect(() => setAttempt(0), [id]);
  useEffect(() => {
    if (!waiting || loading) return;
    const t = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
    return () => clearTimeout(t);
  }, [waiting, loading]);
  return { data: data?.trace.id.toLowerCase() === id.toLowerCase() ? data : undefined, error: waiting ? undefined : error, waiting };
}

export function TracePage({ id }: { id: string }) {
  const { data, error, waiting } = useTrace(id);
  const title = (
    <>
      <a href={href(["traces"])}>Traces</a> <span className="slash">/</span> Trace {id.slice(0, 8)} <CopyButton label="Copy trace ID" text={() => id} />
    </>
  );
  if (!data) {
    return (
      <Page title={title} actions={<></>}>
        {error ? (
          <Notice tone="error">{error}</Notice>
        ) : (
          <Notice tone="info">{waiting ? "This trace is not searchable yet. New traces take about 30 seconds. Checking again…" : "Loading the trace…"}</Notice>
        )}
      </Page>
    );
  }
  return <TraceView key={id} title={title} {...data} />;
}

type ViewProps = TraceResponse & { title: React.ReactNode };

function TraceView({ title, trace, logs, warnings, session }: ViewProps) {
  const { params } = useRoute();
  const tree = useMemo(() => buildTree(trace.spans), [trace]);
  const origins = trace.spans.filter((s) => s.errorStart);
  const view = params.get("view") === "flame" ? "flame" : "waterfall";
  const usualOf = useUsual(trace.id);
  const originUsual = origins[0] && usualOf(origins[0]);
  const [open, setOpen] = useState(innerWidth > 820);
  const [tab, setTab] = useState("info");
  const [width, setWidth] = useState(480);
  const search = useFind(tree);
  const { found } = search;

  const selected = trace.spans.find((s) => s.id === params.get("span")) ?? origins[0] ?? tree.order[0]!;
  const select = (s: Span) => {
    setParams({ span: s.id }, true);
    setOpen(true);
  };
  const step = (d: 1 | -1) => {
    const order = found?.length ? found : tree.order;
    const next = order[order.indexOf(selected) + d];
    if (next) select(next);
  };
  useKeys({ step, close: () => setOpen(false) });

  const start = Date.parse(trace.start);
  const end = start + trace.durationUs / 1000;
  const times = { ...around(start, end), env: trace.environment || [] };
  const root = tree.order[0]!;
  const http = root.attributes["http.response.status_code"] ?? root.attributes["http.status_code"];
  const services = [...new Set(trace.spans.map((s) => s.service))].sort();
  const linked = logs.filter((l) => !l.approximate).length;
  return (
    <Page
      fill
      title={title}
      actions={
        <>
          <span className="muted">Open around {clock(new Date(trace.start), true)}</span>
          {linked > 0 && (
            <LinkButton size="sm" icon={icon(icons.ScrollText)} href={href(["logs"], { ...times, f: `trace=${trace.id}` })}>
              Logs for this trace <span className="muted">{linked}</span>
            </LinkButton>
          )}
          {origins[0] && (
            <Tooltip content="Only traces that were stored. Sampling may have left some out.">
              <LinkButton
                icon={icon(icons.Waypoints)}
                href={href(["traces"], { f: [`service=${origins[0].service}`, `name=${origins[0].name}`, "status=error"], env: trace.environment || [] })}
              >
                Stored traces with this error
              </LinkButton>
            </Tooltip>
          )}
        </>
      }
    >
      <div className="trace" style={{ "--panel": open ? `${width}px` : "0px" } as React.CSSProperties}>
        <div className="trace-main">
          <p className="trace-summary">
            <Dot service={trace.service} />
            <b className="ui-heading">{trace.name}</b>
            <span className="muted">{[trace.service, trace.environment].filter(Boolean).join(" · ")}</span>
            {root.error && <StatusBadge tone="error">Error</StatusBadge>}
            {http && <span className="muted">HTTP {http}</span>}
            <span title={dateTime(new Date(trace.start), true)}>{dateTime(new Date(trace.start), true)}</span>
            <b>{duration(trace.durationUs)}</b>
            <span>
              {trace.spanCount} <span className="muted">{trace.spanCount === 1 ? "span" : "spans"}</span>
            </span>
            <span>
              {services.length} <span className="muted">{services.length === 1 ? "service" : "services"}</span>
            </span>
          </p>
          <VisitLink trace={trace} session={session} />
          {warnings.map((w) => (
            <Notice key={w}>{w}</Notice>
          ))}
          {origins[0] && (
            <button className="notice notice-error origin" onClick={() => select(origins[0]!)}>
              {icon(icons.CircleX)}
              <span>
                <b>
                  Error started in {origins[0].service} <code>{origins[0].name}</code>
                </b>{" "}
                {origins[0].statusMessage}
                {originUsual !== undefined && ` · took ${duration(origins[0].durationUs)}, usually ${duration(originUsual)}`}
                {origins.length > 1 && ` · and in ${origins.length - 1} more ${origins.length === 2 ? "span" : "spans"}`}
              </span>
            </button>
          )}
          {tree.missing.length > 0 && <Incomplete end={end} />}
          <Card className="trace-chart">
            <TraceSpans
              trace={trace}
              tree={tree}
              search={search}
              view={view}
              onView={(v) => setParams({ view: v === "waterfall" ? null : v }, true)}
              selected={selected}
              marked={open}
              onSelect={select}
              usualOf={usualOf}
            />
          </Card>
          <ServiceTimes spans={trace.spans} />
        </div>
        <SidePanel
          open={open}
          onOpenChange={setOpen}
          autoFocus={false}
          resizable
          width={width}
          onWidthChange={setWidth}
          meta={<SpanMeta span={selected} environment={trace.environment} />}
          title={selected.name}
          actions={
            <>
              <Button variant="ghost" iconOnly icon={icon(icons.ChevronUp)} title="Previous span (K)" onClick={() => step(-1)}>
                Previous span
              </Button>
              <Button variant="ghost" iconOnly icon={icon(icons.ChevronDown)} title="Next span (J)" onClick={() => step(1)}>
                Next span
              </Button>
            </>
          }
          footer={<PanelFooter trace={trace} logs={logs} />}
        >
          <SpanDetails trace={trace} logs={logs} span={selected} onSelect={select} tab={tab} onTab={setTab} />
        </SidePanel>
      </div>
    </Page>
  );
}

export type TraceViewName = "waterfall" | "flame";

export function useUsual(id: string) {
  const { data } = useApi<{ usual: Usual[] }>(id ? `/api/traces/${encodeURIComponent(id)}/usual` : null);
  return useMemo(() => usualDurations(data?.usual ?? []), [data]);
}

export function useFind(tree: Tree) {
  const [find, setFind] = useState("");
  const found = useMemo(() => {
    const words = find.trim().toLowerCase();
    if (!words) return null;
    return tree.order.filter((s) => `${s.service} ${s.name} ${Object.values(s.attributes).join(" ")}`.toLowerCase().includes(words));
  }, [find, tree]);
  return { find, setFind, found };
}

type TraceSpansProps = {
  trace: Trace;
  tree: Tree;
  search: ReturnType<typeof useFind>;
  view: TraceViewName;
  onView: (v: TraceViewName) => void;
  selected: Span;
  marked?: boolean;
  onSelect: (s: Span) => void;
  usualOf: (s: Span) => number | undefined;
};

export function TraceSpans({ trace, tree, search: { find, setFind, found }, view, onView, selected, marked = true, onSelect, usualOf }: TraceSpansProps) {
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [service, setService] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const highlighted = preview ?? service;
  const matches = useMemo(() => {
    if (found) return new Set(found.map((s) => s.id));
    return highlighted ? new Set(trace.spans.filter((s) => s.service === highlighted).map((s) => s.id)) : null;
  }, [found, highlighted, trace]);
  const services = [...new Set(trace.spans.map((s) => s.service))].sort();
  const Chart = view === "flame" ? FlameGraph : Waterfall;
  return (
    <>
      <div className="toolbar">
        <SegmentedControl
          aria-label="Trace view"
          value={view}
          onValueChange={(v) => onView(v === "flame" ? "flame" : "waterfall")}
          options={[
            { value: "waterfall", label: "Waterfall" },
            { value: "flame", label: "Flame graph" },
          ]}
        />
        <Input
          icon={icon(icons.Search)}
          placeholder="Find span"
          aria-label="Find span"
          value={find}
          suffix={found && <span className="muted">{found.length}</span>}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found?.length) onSelect(found[(found.indexOf(selected) + 1) % found.length]!);
            if (e.key === "Escape") setFind("");
          }}
        />
        <Button className="end" disabled={!zoom} onClick={() => setZoom(null)}>
          Reset zoom
        </Button>
      </div>
      <Legend services={services} value={service} onValue={setService} onPreview={setPreview} />
      <Chart tree={tree} total={Math.max(1, trace.durationUs)} zoom={zoom} onZoom={setZoom} selected={marked ? selected : undefined} onSelect={onSelect} matches={matches} usualOf={usualOf} />
      <p className="muted hint">
        {view === "waterfall" && (
          <>
            <span className="usual-key" aria-hidden="true" /> Usual is the median of the same operation in the hour before this trace, without failed spans. A dash means there is nothing fair to compare with.{" "}
          </>
        )}
        Drag across the spans to zoom into that time. Point at a service to highlight its spans.
      </p>
    </>
  );
}

function PanelFooter({ trace, logs }: { trace: Trace; logs: Log[] }) {
  const start = Math.floor(Date.parse(trace.start) / 1000) - 5;
  const end = Math.ceil(Date.parse(trace.start) / 1000 + trace.durationUs / 1e6) + 5;
  return (
    <>
      {logs.length > 0 && (
        <a className="panel-link" href={href(["logs"], { from: String(start), to: String(end), live: [], env: trace.environment || [] })}>
          Open in Logs explorer, {timeSpan(start, end)} {icon(icons.ArrowRight, 12)}
        </a>
      )}
      <span className="muted">Esc closes · J / K move</span>
    </>
  );
}

export function Incomplete({ end }: { end: number }) {
  const [now, setNow] = useState(Date.now);
  const age = Math.round((now - end) / 1000);
  const fresh = age < 60;
  useEffect(() => {
    if (!fresh) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [fresh]);
  return (
    <Notice tone="info">
      This trace looks incomplete. Some spans are missing their parent. Check context propagation.
      {fresh && (
        <>
          {" "}
          <b>More spans may still arrive:</b> this trace ended {Math.max(0, age)} s ago.
        </>
      )}
    </Notice>
  );
}

function Legend({ services, value, onValue, onPreview }: { services: string[]; value: string | null; onValue: (s: string | null) => void; onPreview: (s: string | null) => void }) {
  const slot = useSlot();
  return <ServiceLegend services={services.map((name) => ({ name, colorIndex: slot(name) }))} value={value} onValueChange={onValue} onPreviewChange={onPreview} />;
}

export function ServiceTimes({ spans }: { spans: Span[] }) {
  const slot = useSlot();
  const rows = useMemo(() => serviceTimes(spans), [spans]);
  const own = rows.filter((r) => !r.external);
  const total = own.reduce((n, r) => n + r.selfUs, 0) || 1;
  const sum = (k: "spans" | "started" | "passed") => own.reduce((n, r) => n + r[k], 0);
  return (
    <Card title="Time spent per service" end={<span className="muted">Self time: calls to other services are counted there</span>}>
      <Table density="summary" className="times">
        <TableHead>
          <TableHeaderCell className="grow">Service</TableHeaderCell>
          <TableHeaderCell numeric>Spans</TableHeaderCell>
          <TableHeaderCell numeric>Errors started</TableHeaderCell>
          <TableHeaderCell numeric>Passed on</TableHeaderCell>
          <TableHeaderCell numeric>Self time</TableHeaderCell>
          <TableHeaderCell numeric className="share">
            Share of time
          </TableHeaderCell>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={`${r.service}-${r.external}`} className={i === 0 ? "is-top" : ""}>
              <TableCell truncate>
                {r.external ? (
                  <span className="external">
                    <span className="mono">{r.external}</span> <span className="muted">external</span>
                  </span>
                ) : (
                  <ServiceName name={r.service} link />
                )}
              </TableCell>
              <TableCell numeric>{r.spans}</TableCell>
              <TableCell numeric>
                {r.started ? (
                  <b className="bad">
                    {icon(icons.CircleX, 12)} {r.started}
                  </b>
                ) : (
                  0
                )}
              </TableCell>
              <TableCell numeric>{r.passed}</TableCell>
              <TableCell numeric>{duration(r.selfUs)}</TableCell>
              <TableCell numeric>
                <span className="meter">
                  <span style={{ width: `${(r.selfUs / total) * 100}%`, background: slotColor(slot(r.service)) }} />
                </span>
                <span className="meter-n">{((r.selfUs / total) * 100).toFixed(1)}%</span>
              </TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell muted>Total</TableCell>
            <TableCell numeric>{sum("spans")}</TableCell>
            <TableCell numeric>{sum("started")}</TableCell>
            <TableCell numeric>{sum("passed")}</TableCell>
            <TableCell numeric>{duration(total)}</TableCell>
            <TableCell numeric>100%</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </Card>
  );
}
