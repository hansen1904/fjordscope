import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { type PageView, useApi, type Visit, type VisitRequest, type VisitResponse, type VisitTraces } from "./api";
import { Button, Checkbox, FilterList, icons, Input, Kbd, type PanelWidth, SegmentedControl, SidePanel, StatusBadge, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./ds";
import { clock, duration } from "./format";
import { StepButtons } from "./LogPanel";
import { slotColor, useSlot } from "./names";
import { href, setParams, useRoute } from "./route";
import { useTime } from "./time";
import { useTrace, useUsual } from "./TracePage";
import { buildTree, usualDurations } from "./trace";
import { useWidth, Waterfall, type Zoom } from "./TraceChart";
import { CopyButton, icon, LinkButton, Notice, Page, ServiceName, useKeys } from "./ui";
import { countOthers, countPages, endOf, type Group, groupByPage, isFailed, isServerError, joinVisit, label, pageFacts, requestsOf, spread, visitLength } from "./visit";

const at = (time: string) => clock(new Date(time));
const lengthOf = (v: Visit) => visitLength(Date.parse(v.end) - Date.parse(v.start));
const pathOf = (page: string) => page.slice(Math.max(0, page.indexOf("/")));

export function Visits() {
  const { params } = useRoute();
  const time = useTime();
  const { data, error, loading } = useApi<{ visits: Visit[]; truncated: boolean }>(`/api/visits?${time.query}`);
  const [width, setWidth] = useState<PanelWidth>("66.67%");
  const [folded, setFolded] = useState(innerWidth < 1500);
  const search = useRef<HTMLInputElement>(null);
  const slot = useSlot();

  const all = data?.visits ?? [];
  const text = params.get("q") ?? "";
  const sites = params.getAll("site");
  const failed = params.get("failed") === "1";
  const words = text.trim().toLowerCase();
  const rows = all.filter(
    (v) =>
      (!words || v.id.toLowerCase().startsWith(words) || v.pages.some((p) => p.toLowerCase().includes(words))) &&
      sites.every((s) => v.services.includes(s)) &&
      (!failed || v.failed > 0),
  );
  const id = params.get("visit");
  const select = (visit: string | null) => setParams({ visit, request: null }, true);
  const step = (d: 1 | -1) => {
    const found = rows.findIndex((v) => v.id === id);
    const next = rows[found < 0 ? 0 : found + d];
    if (next) select(next.id);
  };
  useKeys({ step, close: () => select(null), search: () => search.current?.focus() });
  const services = [...new Set([...all.flatMap((v) => v.services), ...sites])].sort();
  return (
    <Page fill env title="Visits">
      <div className="explorer visits">
        <Input
          ref={search}
          mono
          icon={icon(icons.Search)}
          suffix={<Kbd>/</Kbd>}
          value={text}
          onChange={(e) => setParams({ q: e.target.value }, true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") (e.target as HTMLElement).blur();
          }}
          aria-label="Search visits"
          placeholder="Search visits by page, host or session ID"
        />
        {error && <Notice tone="error">{error}</Notice>}
        {data?.truncated && <Notice>There were too many requests to read them all, so older visits are missing or cut short. Choose a shorter time range.</Notice>}
        <div className="explorer-body">
          <FilterList
            collapsed={folded}
            onCollapsedChange={setFolded}
            onToggle={(group, value) => setParams(group === "failed" ? { failed: failed ? null : "1" } : { site: sites.includes(value) ? sites.filter((s) => s !== value) : [...sites, value] })}
            groups={[
              {
                key: "site",
                title: "Site",
                hint: "Visits that reached every ticked site",
                values: services.map((s) => ({ value: s, label: s, count: all.filter((v) => v.services.includes(s)).length, checked: sites.includes(s), colorIndex: slot(s) })),
              },
              { key: "failed", title: "Status", values: [{ value: "failed", label: "Has a failed request", count: all.filter((v) => v.failed).length, checked: failed }] },
            ]}
          />
          <div className="results">
            <div className="card list">
              <div className="list-head">
                <b className="ui-heading">Visits</b>
                <span>{data ? rows.length.toLocaleString("en") : "–"}</span>
                <span className="muted">newest first</span>
              </div>
              <div className="list-scroll" style={id ? { marginRight: `min(${typeof width === "number" ? `${width}px` : width}, 70%)` } : undefined} aria-busy={loading && !time.live}>
                {rows.length > 0 && <Rows visits={rows} selected={id} onSelect={select} />}
                {data && !rows.length && <Empty filtered={all.length > 0} />}
              </div>
              {id && <VisitPanel key={id} id={id} width={width} onWidth={setWidth} onStep={step} onClose={() => select(null)} />}
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}

function Rows({ visits, selected, onSelect }: { visits: Visit[]; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <Table selectable aria-label="Visits">
      <TableHead>
        <TableHeaderCell style={{ width: 84 }}>Started</TableHeaderCell>
        <TableHeaderCell style={{ width: 56 }} numeric>Pages</TableHeaderCell>
        <TableHeaderCell style={{ width: 104 }} numeric>Length</TableHeaderCell>
        <TableHeaderCell style={{ width: 84 }}>Failed</TableHeaderCell>
        <TableHeaderCell style={{ width: 210 }}>Sites</TableHeaderCell>
        <TableHeaderCell>First page</TableHeaderCell>
      </TableHead>
      <TableBody>
        {visits.map((v) => (
          <TableRow key={v.id} selected={v.id === selected} tabIndex={0} onSelect={() => onSelect(v.id)}>
            <TableCell mono muted>{at(v.start)}</TableCell>
            <TableCell numeric>{v.pages.length}</TableCell>
            <TableCell numeric>{v.pages.length > 1 ? lengthOf(v) : "–"}</TableCell>
            <TableCell>{v.failed > 0 && <Failed count={v.failed} serious={v.error} />}</TableCell>
            <TableCell truncate>
              <span className="visit-sites">{v.services.map((s) => <ServiceName key={s} name={s} />)}</span>
            </TableCell>
            <TableCell mono truncate>{v.pages[0] ? pathOf(v.pages[0]) : "–"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  if (filtered)
    return (
      <p className="empty center">
        No visits match.
        <Button size="sm" onClick={() => setParams({ q: null, site: null, failed: null })}>
          Clear filters
        </Button>
      </p>
    );
  return (
    <div className="empty center">
      <p className="visit-help">
        <b>No visits in this time range.</b> Requests are put together into a visit by a session ID on the spans of your web servers, in the attribute <code>session.id</code> unless the configuration says otherwise. New
        traces take about 30 seconds to appear.
      </p>
    </div>
  );
}

const Failed = ({ count, serious }: { count: number; serious: boolean }) => (
  <StatusBadge size="sm" tone={serious ? "error" : "warn"}>
    {count} failed
  </StatusBadge>
);

type PanelProps = { id: string; width: PanelWidth; onWidth: (w: number) => void; onStep: (d: 1 | -1) => void; onClose: () => void };

function VisitPanel({ id, width, onWidth, onStep, onClose }: PanelProps) {
  const { query } = useTime();
  const { data, error } = useApi<VisitResponse>(`/api/visits/${encodeURIComponent(id)}?${query}`);
  const visit = data?.visit;
  const onScreen = data?.requests.reduce((n, r) => n + (r.view?.visibleMs ?? 0), 0);
  return (
    <SidePanel
      open
      onOpenChange={(o) => !o && onClose()}
      autoFocus={false}
      resizable
      width={width}
      onWidthChange={onWidth}
      meta={
        <>
          {visit && <span className="mono">{at(visit.start)}–{at(visit.end)}</span>}
          <span>{[visit?.environment, `session ${id.slice(0, 8)}`].filter(Boolean).join(" · ")}</span>
          {!!onScreen && <span>on screen for {visitLength(onScreen)}</span>}
          <CopyButton label="Copy session ID" text={() => id} />
        </>
      }
      title={visit ? `${countPages(visit.pages.length)} on ${visit.services.length} ${visit.services.length === 1 ? "site" : "sites"}${visit.pages.length > 1 ? ` in ${lengthOf(visit)}` : ""}` : "Visit"}
      actions={<StepButtons onStep={onStep} what="visit" />}
    >
      <div className="visit-body">
        {data ? <VisitBody {...data} /> : error ? <Notice tone="info">{error}</Notice> : <p className="muted">Loading the visit…</p>}
      </div>
    </SidePanel>
  );
}

function VisitBody({ visit, requests, truncated }: VisitResponse) {
  const { params } = useRoute();
  const picked = params.get("request");
  const asTrace = params.get("view") === "trace";
  const groups = useMemo(() => groupByPage(requests), [requests]);
  const pages = groups.flatMap((g) => g.page ?? []);
  const others = groups.flatMap((g) => g.files);
  const withFiles = groups.flatMap((g, i) => (g.files.length ? [i] : []));
  const [unfolded, setUnfolded] = useState(() => groups.flatMap((g, i) => (g.files.some((r) => r.traceId === picked) ? [i] : [])));
  const pick = (r: VisitRequest) => setParams({ request: picked === r.traceId ? null : r.traceId }, true);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".visit-row[aria-expanded=true]")?.scrollIntoView({ block: "center" });
  }, [asTrace]);
  const longest = Math.max(...requests.map((r) => r.durationUs));
  let n = 0;
  return (
    <>
      {truncated && <Notice>This visit has more requests than are shown here.</Notice>}
      {pages.length > 0 && <Strip visit={visit} pages={pages} picked={picked} onPick={pick} />}
      <div className="visit-bar">
        <SegmentedControl
          aria-label="How to show the visit"
          value={asTrace ? "trace" : "pages"}
          onValueChange={(v) => setParams({ view: v === "trace" ? v : null }, true)}
          options={[
            { value: "pages", label: "Pages in order" },
            { value: "trace", label: "Whole visit as one trace" },
          ]}
        />
        {!asTrace && others.length > 0 && (
          <Checkbox className="end" checked={withFiles.every((i) => unfolded.includes(i))} onCheckedChange={(c) => setUnfolded(c ? withFiles : [])}>
            Show {countOthers(others)}
          </Checkbox>
        )}
      </div>
      {asTrace ? (
        <VisitTrace visit={visit} groups={groups} picked={picked} />
      ) : (
        <div ref={list} className="visit-list">
          {groups.map((g, i) => {
            const before = groups[i - 1]?.page;
            const head = requestsOf(g)[0]!;
            const last = groups[i - 1] && requestsOf(groups[i - 1]!)[0]!;
            const moved = last?.service !== head.service || last.host !== head.host;
            return (
              <Fragment key={head.traceId}>
                {before && g.page && (
                  <p className="visit-gap">
                    <i />
                    <span>
                      {visitLength(Math.max(0, Date.parse(g.page.time) - endOf(before)))} later{moved ? ", on another site" : ""}
                    </span>
                  </p>
                )}
                {moved && (
                  <p className="visit-site">
                    <ServiceName name={head.service} /> <span className="muted">{head.host}</span>
                  </p>
                )}
                {g.page && <Row request={g.page} n={++n} longest={longest} open={picked === g.page.traceId} onOpen={() => pick(g.page!)} />}
                {g.page?.view && <OnPage view={g.page.view} />}
                {g.files.length > 0 && (
                  <Files
                    group={g}
                    open={unfolded.includes(i)}
                    onToggle={() => setUnfolded((u) => (u.includes(i) ? u.filter((x) => x !== i) : [...u, i]))}
                    picked={picked}
                    onOpen={pick}
                    longest={longest}
                  />
                )}
              </Fragment>
            );
          })}
        </div>
      )}
      <p className="muted hint">
        Only requests that reached the servers and were stored are here. A page or file from a cache leaves no trace, and{" "}
        {pages.some((p) => p.view) ? "time on screen only counts while the page is visible." : "the time between two pages does not say what the visitor did."}
      </p>
    </>
  );
}

const CIRCLES_APART = 28;

function Strip({ visit, pages, picked, onPick }: { visit: Visit; pages: VisitRequest[]; picked: string | null; onPick: (r: VisitRequest) => void }) {
  const slot = useSlot();
  const start = Date.parse(visit.start);
  const total = Math.max(1, Date.parse(visit.end) - start);
  const [track, width] = useWidth();
  const lefts = spread(pages.map((p) => ((Date.parse(p.time) - start) / total) * width), width, CIRCLES_APART);
  return (
    <div className="visit-strip" role="group" aria-label="The visit over time">
      <div className="visit-track" ref={track}>
        {pages.map((p, i) => (
          <button
            key={p.traceId}
            title={`${at(p.time)} ${p.host}${label(p)}`}
            aria-label={`Page ${i + 1}, ${label(p)}`}
            aria-pressed={picked === p.traceId}
            style={{ left: lefts[i], "--c": slotColor(slot(p.service)) } as React.CSSProperties}
            onClick={() => onPick(p)}
          >
            {i + 1}
          </button>
        ))}
      </div>
      <p className="visit-ends muted">
        <span>{at(visit.start)}</span>
        <span>{at(visit.end)}</span>
      </p>
    </div>
  );
}

type RowProps = { request: VisitRequest; n?: number; longest: number; open: boolean; onOpen: () => void };

function Row({ request: r, n, longest, open, onOpen }: RowProps) {
  const slot = useSlot();
  const color = slotColor(slot(r.service));
  return (
    <>
      <button className={`visit-row ${n ? "" : "is-file"}`} aria-expanded={open} onClick={onOpen} style={{ "--c": color } as React.CSSProperties}>
        <span className="visit-n">{n}</span>
        <span className="visit-time mono muted">{clock(new Date(r.time), true)}</span>
        <span className="visit-path mono" title={label(r)}>{label(r)}</span>
        <span className="visit-code">
          {isFailed(r) ? <StatusBadge size="sm" tone={isServerError(r) ? "error" : "warn"}>{r.status || "Error"}</StatusBadge> : <span className="muted">{r.status || "–"}</span>}
        </span>
        <span className="visit-ms">
          <span className="mini">
            <span style={{ width: `${Math.max(4, (r.durationUs / Math.max(1, longest)) * 100)}%`, background: isServerError(r) ? "var(--status-error)" : color }} />
          </span>
          {duration(r.durationUs)}
        </span>
        <span className="visit-chevron">{icon(open ? icons.ChevronDown : icons.ChevronRight)}</span>
      </button>
      {open && <RequestTrace request={r} />}
    </>
  );
}

function OnPage({ view }: { view: PageView }) {
  const facts = pageFacts(view);
  return (
    <div className="visit-view">
      {facts.length > 0 && <p>{facts.join(" · ")}</p>}
      {view.clicks.length > 0 && (
        <ul aria-label="Clicks">
          {view.clicks.map((c, i) => (
            <li key={i}>
              {icon(icons.MousePointerClick, 12)}
              <span className="visit-when mono">{clock(new Date(c.time))}</span>
              <span className="visit-click" title={[c.name, c.target].filter(Boolean).join(" → ")}>
                Clicked <b>{c.name || "a link"}</b> {c.target && <span className="mono">{c.target}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type FilesProps = { group: Group; open: boolean; onToggle: () => void; picked: string | null; onOpen: (r: VisitRequest) => void; longest: number };

function Files({ group: { page, files }, open, onToggle, picked, onOpen, longest }: FilesProps) {
  const failed = files.filter(isFailed);
  return (
    <>
      <button className="visit-files" aria-expanded={open} onClick={onToggle}>
        {icon(open ? icons.ChevronDown : icons.ChevronRight, 12)} {countOthers(files)}
        {!page && " before the first page"} {failed.length > 0 && <Failed count={failed.length} serious={failed.some(isServerError)} />}
      </button>
      {open && files.map((f) => <Row key={f.traceId} request={f} longest={longest} open={picked === f.traceId} onOpen={() => onOpen(f)} />)}
    </>
  );
}

const OpenInTraces = ({ request: r }: { request: VisitRequest }) => (
  <LinkButton icon={icon(icons.Waypoints)} href={href(["traces"], { sel: `${r.time}~${r.spanId}` })}>
    Open in Traces <span className="mono muted">{r.traceId.slice(0, 8)}</span>
  </LinkButton>
);

function RequestTrace({ request }: { request: VisitRequest }) {
  const { data, error } = useTrace(request.traceId);
  const trace = data?.trace;
  const tree = useMemo(() => buildTree(trace?.spans ?? []), [trace]);
  const usualOf = useUsual(trace?.id ?? "");
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [picked, setPicked] = useState(request.spanId);
  const origin = trace?.spans.find((s) => s.errorStart);
  return (
    <section className="visit-trace whole-trace" aria-label="Trace of this request">
      <div className="whole-trace-head">
        <b>Trace of this request</b>
        {trace && (
          <span className="muted">
            {trace.spanCount} {trace.spanCount === 1 ? "span" : "spans"} · {duration(trace.durationUs)}
          </span>
        )}
        <span className="buttons">
          {zoom && (
            <Button size="sm" onClick={() => setZoom(null)}>
              Reset zoom
            </Button>
          )}
          <Button size="sm" onClick={() => setParams({ view: "trace" }, true)}>
            See in the whole visit
          </Button>
          <OpenInTraces request={request} />
        </span>
      </div>
      {!trace && <Notice tone="info">{error ?? "Loading the trace…"}</Notice>}
      {origin && (
        <div className="notice notice-error">
          {icon(icons.CircleX)}
          <span>
            <b>
              Error started in {origin.service} <code>{origin.name}</code>
            </b>{" "}
            {origin.statusMessage}
          </span>
        </div>
      )}
      {trace && (
        <Waterfall
          tree={tree}
          total={Math.max(1, trace.durationUs)}
          zoom={zoom}
          onZoom={setZoom}
          selected={trace.spans.find((s) => s.id === picked)}
          onSelect={(s) => setPicked(s.id)}
          matches={null}
          usualOf={usualOf}
        />
      )}
    </section>
  );
}

function VisitTrace({ visit, groups, picked }: { visit: Visit; groups: Group[]; picked: string | null }) {
  const { env } = useTime();
  const query = new URLSearchParams({ start: String(Math.floor(Date.parse(visit.start) / 1000)), end: String(Math.ceil(Date.parse(visit.end) / 1000) + 1), ...(env ? { env } : {}) });
  const { data, error } = useApi<VisitTraces>(`/api/visits/${encodeURIComponent(visit.id)}/traces?${query}`);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="muted">Loading the traces of this visit…</p>;
  return <JoinedTrace visit={visit} groups={groups} picked={picked} {...data} />;
}

type JoinedProps = VisitTraces & { visit: Visit; groups: Group[]; picked: string | null };

function JoinedTrace({ visit, groups, picked, traces, usual, truncated }: JoinedProps) {
  const joined = useMemo(() => joinVisit(groups, traces), [groups, traces]);
  const tree = useMemo(() => buildTree(joined.spans), [joined]);
  const known = useMemo(() => usualDurations(usual), [usual]);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [chosen, setChosen] = useState(() => `page-${Math.max(0, groups.findIndex((g) => requestsOf(g).some((r) => r.traceId === picked)))}`);
  const selected = joined.spans.find((s) => s.id === chosen) ?? joined.spans[0];
  const request = selected && joined.origins.get(selected.id)?.request;
  const spans = traces.reduce((n, t) => n + t.spans.length, 0);
  return (
    <div className="visit-whole">
      <div className="whole-trace-head">
        <span className="muted">
          {visit.requests} {visit.requests === 1 ? "request" : "requests"} · {spans} {spans === 1 ? "span" : "spans"} · {lengthOf(visit)}
        </span>
        <span className="buttons">
          {zoom && (
            <Button size="sm" onClick={() => setZoom(null)}>
              Reset zoom
            </Button>
          )}
          {request && <OpenInTraces request={request} />}
        </span>
      </div>
      {truncated && <Notice>Not every trace of this visit could be shown. A request without its trace is a single bar.</Notice>}
      <Waterfall
        tree={tree}
        folded={joined.folded}
        waits={joined.waits}
        lengthLabel="This visit"
        total={joined.total}
        zoom={zoom}
        onZoom={setZoom}
        selected={selected}
        onSelect={(s) => setChosen(s.id)}
        matches={null}
        usualOf={(s) => {
          const origin = joined.origins.get(s.id);
          return origin && known(origin.span ?? { ...s, name: origin.request.name });
        }}
      />
      <p className="muted hint">
        Each row is a page. Unfold it to see its trace and its files. A dashed line is a wait drawn shorter than it was, with its real length beside the next request.
      </p>
    </div>
  );
}
