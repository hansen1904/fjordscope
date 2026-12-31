import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Config, type Kubernetes, type KubeKind, type KubeResource, type KubeUsage, type Log, useApi } from "./api";
import { Button, FilterChip, type FilterGroup, FilterList, icons, Input, Kbd, LineChart, type PanelWidth, Select, SidePanel, StatusBadge, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./ds";
import { formatFilter, parseFilter } from "./fields";
import { bytes, clock } from "./format";
import { compareKube, cores, facetsOf, HIGH_USAGE, isKind, KIND_LABELS, KINDS, kubeCounts, kubeId, type KubeSort, matchesKube, podsOf, share, telemetryFilters } from "./kubeResources";
import { StepButtons } from "./LogPanel";
import { href, setParams, useRoute } from "./route";
import { align } from "./ServicePage";
import { useTime } from "./time";
import { Card, CopyButton, icon, LevelBadge, LinkButton, Notice, Page, ServiceName, useKeys } from "./ui";

const SORTS: { value: KubeSort; label: string }[] = [
  { value: "problems", label: "Problems first" },
  { value: "name", label: "Name" },
  { value: "cpu", label: "Most CPU" },
  { value: "memory", label: "Most memory" },
  { value: "restarts", label: "Most restarts" },
];
const HEALTH_LABELS: Record<string, string> = { critical: "Critical", warning: "Warning", ok: "OK", unknown: "Unknown" };
const TONES: Record<string, "error" | "warn"> = { critical: "error", warning: "warn" };
const ONE: Record<KubeKind, string> = { pod: "Pod", deployment: "Deployment", node: "Node", namespace: "Namespace" };
const COLLAPSED = "fjordscope.kubernetes-filters";
const GREY = 8;
const LATEST_LOGS = 10;

const Status = ({ r }: { r: KubeResource }) => (
  <StatusBadge size="sm" tone={TONES[r.health] ?? "neutral"}>
    {r.status}
  </StatusBadge>
);

const Restarts = ({ r }: { r: KubeResource }) =>
  r.restarts === null ? (
    <>–</>
  ) : (
    <>
      {r.recentRestarts > 0 && (
        <span className="warned" title="In this time range">
          {r.recentRestarts} new ·{" "}
        </span>
      )}
      {r.restarts}
    </>
  );

function Usage({ used, limit, format }: { used: number | null; limit: number | null; format: (v: number) => string }) {
  const part = share(used, limit);
  if (used === null) return <>–</>;
  return (
    <>
      {format(used)}
      {part !== null && <span className={part >= HIGH_USAGE ? "warned" : "muted"}> {wholePercent(part)}</span>}
    </>
  );
}

const wholePercent = (v: number) => `${Math.round(v * 100)}%`;
const linkTo = (r: KubeResource) => href(["kubernetes"], { kind: r.kind, sel: kubeId(r) });
const readyText = (r: KubeResource) => (r.ready === null || r.desired === null ? "–" : `${r.ready}/${r.desired}`);

type Column = { title: string; width?: number; numeric?: boolean; cell: (r: KubeResource) => ReactNode };
const NAMESPACE: Column = { title: "Namespace", width: 120, cell: (r) => <span className="muted">{r.namespace}</span> };
const STATUS: Column = { title: "Status", width: 108, cell: (r) => <Status r={r} /> };
const READY: Column = { title: "Ready", width: 62, numeric: true, cell: readyText };
const PODS: Column = { title: "Pods", width: 70, numeric: true, cell: (r) => r.pods };
const RESTARTS: Column = { title: "Restarts", width: 98, numeric: true, cell: (r) => <Restarts r={r} /> };
const CPU: Column = { title: "CPU cores", width: 102, numeric: true, cell: (r) => <Usage used={r.cpu} limit={r.cpuLimit} format={cores} /> };
const MEMORY: Column = { title: "Memory", width: 124, numeric: true, cell: (r) => <Usage used={r.memory} limit={r.memoryLimit} format={bytes} /> };
const NODE: Column = { title: "Node", width: 116, cell: (r) => <span className="muted">{r.node || "–"}</span> };
const COLUMNS: Record<KubeKind, Column[]> = {
  pod: [STATUS, NAMESPACE, READY, RESTARTS, CPU, MEMORY, NODE],
  deployment: [STATUS, NAMESPACE, READY, RESTARTS, CPU, MEMORY],
  node: [STATUS, PODS, RESTARTS, CPU, MEMORY],
  namespace: [STATUS, PODS, RESTARTS, CPU, MEMORY],
};

export function KubernetesPage({ config }: { config: Config }) {
  const time = useTime();
  const { params } = useRoute();
  const { data, error, loading } = useApi<Kubernetes>(`/api/kubernetes?start=${time.start}&end=${time.end}`);
  const [sort, setSort] = useState<KubeSort>("problems");
  const [width, setWidth] = useState<PanelWidth>("66.67%");
  const [folded, setFolded] = useState<boolean | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  const all = data?.resources ?? [];
  const kind = isKind(params.get("kind")) ? (params.get("kind") as KubeKind) : "pod";
  const query = params.get("q") ?? "";
  const [text, setText] = useState(query);
  useEffect(() => setText(query), [query]);
  const raw = params.getAll("f");
  const filters = raw.map(parseFilter).filter((f) => facetsOf(kind).some((k) => k === f.field));
  const rows = all.filter((r) => matchesKube(r, kind, filters, text)).sort(compareKube(sort));
  const sel = params.get("sel");
  const selected = sel ? all.find((r) => kubeId(r) === sel) : undefined;
  const found = rows.findIndex((r) => kubeId(r) === sel);
  const select = (r: KubeResource | null) => setParams({ sel: r && kubeId(r) }, true);
  const step = (d: 1 | -1) => {
    const next = rows[found < 0 ? 0 : found + d];
    if (next) select(next);
  };
  useKeys({ step, close: () => select(null), search: () => search.current?.focus() });
  useEffect(() => {
    if (found >= 0) body.current?.rows[found]?.scrollIntoView({ block: "nearest" });
  }, [found]);

  if (data && !data.found) {
    return (
      <Page title="Kubernetes">
        <NoMetrics />
      </Page>
    );
  }

  const toggle = (field: string, value: string) => {
    if (field === "resource") {
      setParams({ kind: value, sel: null });
      return;
    }
    const f = formatFilter(field, value);
    setParams({ f: raw.includes(f) ? raw.filter((x) => x !== f) : [...raw, f], sel: null });
  };
  const groups: FilterGroup[] = [
    {
      key: "resource",
      title: "resource",
      hint: "One at a time",
      values: KINDS.map((k) => ({ value: k, label: KIND_LABELS[k], count: all.filter((r) => r.kind === k).length, checked: k === kind })),
    },
    ...facetsOf(kind)
      .map((field) => ({ field, counts: kubeCounts(all, kind, filters, text, field) }))
      .filter(({ field, counts }) => field !== "cluster" || counts.some((c) => c.value))
      .map(({ field, counts }) => ({
        key: field,
        title: field,
        values: counts.map((v) => ({
          ...v,
          label: field === "health" ? HEALTH_LABELS[v.value] : v.value || "not set",
          checked: filters.some((f) => f.field === field && f.value === v.value),
          tone: field === "health" ? TONES[v.value] : undefined,
          mono: field !== "health",
        })),
      })),
  ];
  const columns = selected ? COLUMNS[kind].slice(0, 1) : COLUMNS[kind];
  const problems = (health: string) => rows.filter((r) => r.health === health).length;
  const filtered = filters.length > 0 || text !== "";
  const narrow = innerWidth < (selected ? 1500 : 900);
  return (
    <Page fill title="Kubernetes">
      <div className="explorer">
        {error && <Notice tone="error">{error}</Notice>}
        {data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
        {sel && data && !selected && <Notice tone="info">The selected resource has no metrics at the end of this time range.</Notice>}
        <div className="explorer-body">
          <FilterList
            groups={groups}
            onToggle={toggle}
            collapsed={folded ?? (localStorage.getItem(COLLAPSED) === "1" || narrow)}
            onCollapsedChange={(c) => {
              setFolded(c);
              localStorage.setItem(COLLAPSED, c ? "1" : "0");
            }}
          />
          <div className="results">
            <div className="search">
              <Input
                ref={search}
                mono
                wrapperClassName="kube-search"
                icon={icon(icons.Search)}
                suffix={<Kbd>/</Kbd>}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setParams({ q: e.target.value || null }, true);
                }}
                aria-label="Search Kubernetes"
                placeholder={kind === "pod" ? "Search pods by name, namespace, workload or service" : `Search ${KIND_LABELS[kind].toLowerCase()} by name`}
              />
              {filters.length > 0 && (
                <div className="chips">
                  {filters.map((f) => (
                    <FilterChip key={f.raw} field={f.field} value={f.value || "not set"} exclude={false} onRemove={() => toggle(f.field, f.value)} />
                  ))}
                </div>
              )}
            </div>
            <div className="toolbar">
              {problems("critical") > 0 && <b className="bad">{problems("critical")} critical</b>}
              {problems("warning") > 0 && <b className="warned">{problems("warning")} warning</b>}
              <span className="end muted">Sort</span>
              <Select width={184} aria-label="Sort" options={SORTS} value={sort} onValueChange={(v) => setSort(v as KubeSort)} />
            </div>
            <div className="card list">
              <div className="list-head">
                <b className="ui-heading">{KIND_LABELS[kind]}</b>
                <span>{data ? rows.length : "–"}</span>
                <span className="muted">at the end of the time range</span>
              </div>
              <div className="list-scroll" style={selected ? { marginRight: `min(${typeof width === "number" ? `${width}px` : width}, 70%)` } : undefined} aria-busy={loading && !time.live}>
                {rows.length > 0 && (
                  <Table selectable aria-label={KIND_LABELS[kind]} className={selected ? "kube is-narrow" : `kube kube-${kind}`}>
                    <TableHead>
                      <TableHeaderCell>Name</TableHeaderCell>
                      {columns.map((c) => (
                        <TableHeaderCell key={c.title} numeric={c.numeric} style={{ width: c.width }}>
                          {c.title}
                        </TableHeaderCell>
                      ))}
                    </TableHead>
                    <TableBody ref={body}>
                      {rows.map((r, i) => (
                        <TableRow key={kubeId(r)} selected={i === found} tabIndex={i === Math.max(0, found) ? 0 : -1} onSelect={() => select(r)}>
                          <TableCell truncate>
                            <span title={r.name}>{r.name}</span>
                          </TableCell>
                          {columns.map((c) => (
                            <TableCell key={c.title} numeric={c.numeric} truncate={!c.numeric && c !== STATUS}>
                              {c.cell(r)}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {data && !rows.length && (
                  <p className="empty center">
                    {filtered ? `No ${KIND_LABELS[kind].toLowerCase()} match.` : `No metrics about ${KIND_LABELS[kind].toLowerCase()} here.`}
                    {filtered && (
                      <Button size="sm" onClick={() => setParams({ f: null, q: null })}>
                        Clear filters
                      </Button>
                    )}
                  </p>
                )}
              </div>
              {selected && <ResourcePanel key={sel} r={selected} all={all} config={config} width={width} onWidth={setWidth} onClose={() => select(null)} onStep={step} />}
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}

type PanelProps = { r: KubeResource; all: KubeResource[]; config: Config; width: PanelWidth; onWidth: (w: number) => void; onClose: () => void; onStep: (d: 1 | -1) => void };

function ResourcePanel({ r, all, config, width, onWidth, onClose, onStep }: PanelProps) {
  const pods = podsOf(r, all).sort(compareKube("problems"));
  const related = (kind: KubeKind, name: string, namespace = "") => {
    const target = all.find((x) => x.kind === kind && x.cluster === r.cluster && x.name === name && x.namespace === namespace);
    return target ? <a href={linkTo(target)}>{name}</a> : name;
  };
  const telemetry = telemetryFilters(r, pods);
  const link = (page: string, f: string[]) => href([page], { f, env: [] });
  const services = [...new Map([r, ...(r.kind === "deployment" ? pods : [])].flatMap((p) => p.services).map((s) => [`${s.name}~${s.environment}`, s])).values()];
  const facts: [string, ReactNode][] = [];
  if (r.cluster) facts.push(["Cluster", r.cluster]);
  if (r.namespace) facts.push(["Namespace", related("namespace", r.namespace)]);
  if (r.workload) facts.push([r.workloadKind, r.workloadKind === "Deployment" ? related("deployment", r.workload, r.namespace) : r.workload]);
  if (r.node) facts.push(["Node", related("node", r.node)]);
  if (r.ready !== null) facts.push([r.kind === "pod" ? "Containers ready" : "Pods available", readyText(r)]);
  if (r.kind === "node" || r.kind === "namespace") facts.push(["Pods", r.pods]);
  facts.push(["Restarts", <Restarts r={r} />]);
  if (services.length)
    facts.push([
      services.length === 1 ? "Service" : "Services",
      <span className="buttons">
        {services.map((s) => (
          <a key={`${s.name}~${s.environment}`} href={href(["services", s.name], { env: s.environment || [] })}>
            {s.name}
            {services.some((o) => o !== s && o.name === s.name) && ` (${s.environment || "not set"})`}
          </a>
        ))}
      </span>,
    ]);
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
          <Status r={r} />
          <span>{[ONE[r.kind], r.namespace].filter(Boolean).join(" · ")}</span>
        </>
      }
      title={r.name}
      actions={<StepButtons onStep={onStep} what={r.kind} />}
    >
      <div className="details">
        <div className="details-top">
          {telemetry && (config.logs || config.traces) && (
            <div className="buttons">
              {config.logs && (
                <LinkButton icon={icon(icons.ScrollText)} href={link("logs", telemetry)}>
                  Logs
                </LinkButton>
              )}
              {config.traces && (
                <LinkButton icon={icon(icons.Waypoints)} href={link("traces", telemetry)}>
                  Traces
                </LinkButton>
              )}
            </div>
          )}
          <dl className="facts">
            {facts.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <UsageCharts r={r} />
          {r.kind !== "pod" && (
            <Card title="Pods" note={String(pods.length)} className="kube-card">
              <PodTable pods={pods} showNamespace={r.kind === "node"} />
            </Card>
          )}
          {r.kind === "pod" && config.logs && <LatestLogs filters={telemetry!} all={link("logs", telemetry!)} />}
        </div>
      </div>
    </SidePanel>
  );
}

const byteUnit = (v: number) => 1024 ** Math.max(0, Math.floor(Math.log2(Math.max(1, v)) / 10));

function UsageCharts({ r }: { r: KubeResource }) {
  const time = useTime();
  const q = new URLSearchParams({ kind: r.kind, cluster: r.cluster, namespace: r.namespace, name: r.name, start: String(time.start), end: String(time.end) });
  const { data, error, loading } = useApi<KubeUsage>(`/api/kubernetes/usage?${q}`);
  const [cursor, setCursor] = useState<number | null>(null);
  const lines = useMemo(() => (data ? align([data.series.cpu, data.series.memory], data.step, time.start, time.end) : null), [data, time.start, time.end]);
  if (error) return <Notice tone="error">{error}</Notice>;
  const chart = (title: string, stored: (number | null)[], used: number | null, limit: number | null, format: (v: number) => string, unit = 1) => (
    <section className="card chart-card">
      <h2 className="muted">{title}</h2>
      <p>
        <strong>{used === null ? "–" : format(used)}</strong>
        <span className="muted">{limit ? `${wholePercent(used! / limit)} of ${format(limit)}${r.kind === "node" ? "" : " limit"}` : r.kind === "pod" || r.kind === "deployment" ? "no limit known" : ""}</span>
      </p>
      <LineChart
        aria-label={title}
        times={lines?.times ?? []}
        series={[
          { name: "Used", values: stored.map((v) => (v === null ? null : v / unit)), colorIndex: 0, area: true },
          ...(limit ? [{ name: r.kind === "node" ? "Capacity" : "Limit", values: (lines?.times ?? []).map(() => limit / unit), colorIndex: GREY, dashed: true }] : []),
        ]}
        formatValue={(v) => format(v * unit)}
        height={140}
        cursorIndex={cursor}
        onCursorChange={setCursor}
        endLabels={false}
        tableToggle={false}
        legendPosition="head"
        loading={loading && !time.live}
      />
    </section>
  );
  return (
    <div className="kube-charts">
      {chart("CPU cores", lines?.values[0] ?? [], r.cpu, r.cpu === null ? null : r.cpuLimit, cores)}
      {chart("Memory", lines?.values[1] ?? [], r.memory, r.memory === null ? null : r.memoryLimit, bytes, byteUnit(r.memoryLimit ?? r.memory ?? 0))}
    </div>
  );
}

export function PodTable({ pods, showNamespace }: { pods: KubeResource[]; showNamespace?: boolean }) {
  if (!pods.length) return <p className="empty">No pods at the end of this time range.</p>;
  const columns = [STATUS, showNamespace ? NAMESPACE : READY, RESTARTS, CPU, MEMORY];
  return (
    <div className="scroll">
      <Table density="summary" className="kube-pods">
        <TableHead>
          <TableHeaderCell>Pod</TableHeaderCell>
          {columns.map((c) => (
            <TableHeaderCell key={c.title} numeric={c.numeric} style={{ width: c.width }}>
              {c.title}
            </TableHeaderCell>
          ))}
        </TableHead>
        <TableBody>
          {pods.map((p) => (
            <TableRow key={kubeId(p)}>
              <TableCell truncate>
                <a href={linkTo(p)} title={p.name}>
                  {p.name}
                </a>
              </TableCell>
              {columns.map((c) => (
                <TableCell key={c.title} numeric={c.numeric} truncate={c === NAMESPACE}>
                  {c.cell(p)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function LatestLogs({ filters, all }: { filters: string[]; all: string }) {
  const { start, end } = useTime();
  const q = new URLSearchParams({ start: String(start), end: String(end) });
  for (const f of filters) q.append("f", f);
  const { data, error } = useApi<{ rows: Log[] }>(`/api/explore/logs/list?${q}`);
  return (
    <Card title="Latest logs" end={<a href={all}>See all</a>} className="kube-card">
      {error && <Notice tone="error">{error}</Notice>}
      {data?.rows.slice(0, LATEST_LOGS).map((l, i) => (
        <a key={i} className="context-row plain" href={`${all}&${new URLSearchParams({ sel: `${l.time}~${l.spanId}` })}`}>
          <span className="mono muted">{clock(new Date(l.time), true)}</span>
          <LevelBadge level={l.level} />
          <span className="mono context-text">{l.message}</span>
        </a>
      ))}
      {data && !data.rows.length && <p className="empty">No logs from this pod in this time range.</p>}
    </Card>
  );
}

const COLLECTOR = `receivers:
  k8s_cluster:
    allocatable_types_to_report: [cpu, memory]
  kubeletstats:
    auth_type: serviceAccount
    endpoint: \${env:K8S_NODE_IP}:10250
service:
  pipelines:
    metrics:
      receivers: [otlp, k8s_cluster, kubeletstats]`;

function NoMetrics() {
  return (
    <Card className="setup">
      <h2 className="ui-title">{icon(icons.Boxes, 20)} No Kubernetes metrics in this time range</h2>
      <p>Fjordscope reads the state of the cluster from VictoriaMetrics, and needs no access to the cluster itself. Send it metrics from one of these:</p>
      <ol>
        <li>
          <b>The OpenTelemetry Collector</b>, with the k8s_cluster receiver running once per cluster and the kubeletstats receiver on every node.
          <div className="code">
            <pre tabIndex={0}>{COLLECTOR}</pre>
            <CopyButton label="Copy" text={() => COLLECTOR} />
          </div>
        </li>
        <li>
          <b>kube-state-metrics and cAdvisor</b>, scraped as Prometheus metrics.
        </li>
      </ol>
    </Card>
  );
}

export function ServicePods({ name }: { name: string }) {
  const time = useTime();
  const { data } = useApi<Kubernetes>(`/api/kubernetes?${time.query}&service=${encodeURIComponent(name)}`);
  if (!data?.resources.length) return null;
  return (
    <Card title="Pods" note={<>that <ServiceName name={name} dot={false} /> ran on, with their state at the end of the time range</>}>
      <PodTable pods={data.resources.toSorted(compareKube("problems"))} />
    </Card>
  );
}
