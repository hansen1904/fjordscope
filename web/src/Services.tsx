import { type ReactNode, useEffect, useState } from "react";
import { type Service, useApi } from "./api";
import { Button, type FilterGroup, FilterList, icons, Input, Select, Sparkline, Tab, TabList, TabPanel, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Tabs } from "./ds";
import { percent, rate, seconds } from "./format";
import { useNames } from "./names";
import { href, setParams, useRoute } from "./route";
import { facetCounts, joinEnvironment, type Key, KEYS, matches, parseQuery, splitEnvironment, toggleTerm } from "./serviceQuery";
import { Setup } from "./Setup";
import { useTime } from "./time";
import { BAD, ErrorRate, icon, Notice, Page, ServiceName } from "./ui";

type Sort = "problems" | "name" | "rate" | "errorRatio" | "p95";
const SORTS: { value: Sort; label: string }[] = [
  { value: "problems", label: "Problems first" },
  { value: "name", label: "Name" },
  { value: "rate", label: "Most requests" },
  { value: "errorRatio", label: "Highest error rate" },
  { value: "p95", label: "Slowest" },
];

export const isBad = (s: Pick<Service, "errorRatio">) => (s.errorRatio ?? 0) >= BAD;

export function useServices() {
  const time = useTime();
  return useApi<{ services: Service[]; warnings: string[] }>(`/api/services?${time.query}`);
}

function compare(sort: Sort) {
  const byName = (a: Service, b: Service) => a.name.localeCompare(b.name) || a.environment.localeCompare(b.environment);
  return (a: Service, b: Service) => {
    if (sort === "problems") {
      if (isBad(a) !== isBad(b)) return isBad(a) ? -1 : 1;
      return isBad(a) ? b.errorRatio! - a.errorRatio! || byName(a, b) : byName(a, b);
    }
    return sort === "name" ? byName(a, b) : (b[sort] ?? -1) - (a[sort] ?? -1) || byName(a, b);
  };
}

/** "last 15 minutes, from 0.2% to 30%" for people who can't see the line. */
function trendText(what: string, values: (number | null)[], format: (v: number) => string) {
  const known = values.filter((v) => v !== null);
  return known.length ? `${what} over time, from ${format(known[0]!)} to ${format(known.at(-1)!)}` : `${what} over time, no data`;
}

/** Log-only sources by namespace, then name. Those without one come last. */
function byNamespace(a: Service, b: Service) {
  if (!a.namespace !== !b.namespace) return a.namespace ? -1 : 1;
  return a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name) || a.environment.localeCompare(b.environment);
}

const COLLAPSED = "fjordscope.service-filters";
const TITLES: Record<Key, string> = { env: "env", namespace: "namespace", status: "status", signal: "signal", service: "service" };
const LABELS: Record<string, string> = { errors: "Many errors", ok: "OK", "no-metrics": "No request metrics", metrics: "request metrics", "not-set": "not set", none: "not set" };
/** The filters shown for each tab. Sources with only logs have no status or signals to choose from. */
const GROUPS: Record<"services" | "logs", Key[]> = { services: ["env", "status", "signal", "namespace"], logs: ["env", "namespace"] };

export function ServiceList() {
  const time = useTime();
  // Every environment, so the env filter can count them all.
  const { data, error } = useApi<{ services: Service[]; warnings: string[] }>(`/api/services?start=${time.start}&end=${time.end}`);
  const { names } = useNames();
  const { params } = useRoute();
  const [sort, setSort] = useState<Sort>("problems");
  const [folded, setFolded] = useState<boolean | null>(null);
  const tab = params.get("show") === "logs" ? "logs" : "services";
  const rest = params.get("q") ?? "";
  const query = parseQuery(joinEnvironment(time.env, rest));
  const all = data?.services ?? [];
  const kind = (t: string) => all.filter((s) => s.instrumented === (t === "services"));
  const found = (t: string) => kind(t).filter((s) => matches(s, query));
  const rows = found("services").sort(compare(sort));
  const distinct = (list: Service[]) => new Set(list.map((s) => s.name)).size;
  const bad = distinct(rows.filter(isBad));
  if (data && names && !names.services.length && !data.warnings.length) {
    return (
      <Page env title="Services">
        <Setup />
      </Page>
    );
  }
  const toggle = (key: string, value: string) => {
    const env = splitEnvironment(`env:${value}`).env;
    if (key === "env") setParams({ env: env === time.env ? null : env });
    else setParams({ q: toggleTerm(rest, key as Key, value) || null });
  };
  const groups: FilterGroup[] = GROUPS[tab].map((key) => {
    const chosen = query.terms.filter((t) => t.key === key && !t.exclude).map((t) => t.value);
    const counts = facetCounts(kind(tab), query, key);
    // Keep chosen values visible, even when nothing matches them any more.
    const gone = chosen.filter((c) => !counts.some((v) => v.value === c)).map((value) => ({ value, count: 0 }));
    return {
      key,
      title: TITLES[key],
      hint: key === "env" ? "One at a time, for every page" : undefined,
      values: [...counts, ...gone].map((v) => ({
        ...v,
        label: LABELS[v.value] && key !== "service" ? LABELS[v.value] : v.value,
        checked: chosen.includes(v.value),
        tone: key === "status" && v.value === "errors" ? ("error" as const) : undefined,
        mono: key === "env" || key === "namespace",
      })),
    };
  });
  const trend = (s: Service, label: string, values: (number | null)[] | null, format: (v: number) => string, problem = false) =>
    values ? <Sparkline values={values} tone={problem ? "error" : "neutral"} aria-label={`${s.name}: ${trendText(label, values, format)}`} /> : null;
  const searching = query.terms.length + query.words.length > 0;
  const clear = searching && (
    <Button size="sm" onClick={() => setParams({ q: null, env: null })}>
      Clear search
    </Button>
  );
  return (
    <Page env title="Services">
      {error && <Notice tone="error">{error}</Notice>}
      {data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      <div className="explorer-body">
        <FilterList
          groups={groups}
          onToggle={toggle}
          collapsed={folded ?? (localStorage.getItem(COLLAPSED) === "1" || innerWidth < 900)}
          onCollapsedChange={(c) => {
            setFolded(c);
            localStorage.setItem(COLLAPSED, c ? "1" : "0");
          }}
        />
        <div className="results">
          <ServiceSearch env={time.env} rest={rest} />
          {query.unknown.length > 0 && (
            <Notice tone="info">
              Unknown {query.unknown.length === 1 ? "key" : "keys"} {query.unknown.join(", ")}. Search by {KEYS.join(", ")}, or type words to find names.
            </Notice>
          )}
          <Tabs value={tab} onValueChange={(v) => setParams({ show: v === "logs" ? "logs" : null })}>
            <TabList aria-label="What to list">
              <Tab value="services" count={data ? distinct(found("services")) : undefined}>
                Services
              </Tab>
              <Tab value="logs" count={data ? distinct(found("logs")) : undefined}>
                Only logs
              </Tab>
            </TabList>
            {tab === "services" && (
              <div className="toolbar">
                {data && bad > 0 && <b className="bad">{bad} with many errors</b>}
                <span className="end muted">Sort</span>
                <Select width={184} aria-label="Sort" options={SORTS} value={sort} onValueChange={(v) => setSort(v as Sort)} />
              </div>
            )}
            <TabPanel value="logs">
              <LogSources rows={found("logs").sort(byNamespace)} clear={clear} loaded={!!data} />
            </TabPanel>
            <TabPanel value="services">
              <div className="card scroll">
                <Table density="summary" className="services">
                  <TableHead>
                    <TableHeaderCell className="grow">Service</TableHeaderCell>
                    <TableHeaderCell>Environment</TableHeaderCell>
                    <TableHeaderCell numeric>Requests</TableHeaderCell>
                    <TableHeaderCell numeric>Error rate</TableHeaderCell>
                    <TableHeaderCell numeric>p95 latency</TableHeaderCell>
                  </TableHead>
                  <TableBody>
                    {rows.map((s) => {
                      const link = href(["services", s.name], s.environment ? { env: s.environment } : {});
                      return (
                        <TableRow key={`${s.name}/${s.environment}`} className={isBad(s) ? "is-top" : ""} tabIndex={-1} onClick={(e) => !(e.target as HTMLElement).closest("a") && (location.hash = link)}>
                          <TableCell truncate>
                            <a className="plain" href={link}>
                              <ServiceName name={s.name} dot={false} />
                            </a>
                          </TableCell>
                          <TableCell muted>{s.environment || "not set"}</TableCell>
                          <TableCell numeric>
                            <span className="with-trend">
                              {s.rate === null ? "–" : rate(s.rate)}
                              {trend(s, "Requests", s.rateTrend, rate)}
                            </span>
                          </TableCell>
                          <TableCell numeric>
                            <span className="with-trend">
                              <ErrorRate value={s.errorRatio} />
                              {trend(s, "Error rate", s.errorTrend, percent, isBad(s))}
                            </span>
                          </TableCell>
                          <TableCell numeric>
                            <span className="with-trend">
                              {s.p95 === null ? "–" : seconds(s.p95)}
                              {trend(s, "p95 latency", s.p95Trend, seconds)}
                            </span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {data && !rows.length && (
                  <p className="empty center">
                    {searching ? "No service matches the search." : kind("logs").length ? "No service sends traces or request metrics here. The other sources only have logs." : "No services in this time range."}
                    {clear}
                  </p>
                )}
              </div>
            </TabPanel>
          </Tabs>
        </div>
      </div>
      <p className="muted hint">
        {tab === "logs"
          ? "These only have logs, collected from their output, such as Kubernetes workloads. Services that send traces, request metrics or logs from an OpenTelemetry SDK are listed under Services."
          : `Services send traces, request metrics or logs from an OpenTelemetry SDK. Error rates of ${percent(BAD)} or more are marked. Services without numbers send no request metrics.`}
      </p>
    </Page>
  );
}

function LogSources({ rows, clear, loaded }: { rows: Service[]; clear: ReactNode; loaded: boolean }) {
  return (
    <div className="card scroll">
      <Table density="summary" className="services sources">
        <TableHead>
          <TableHeaderCell className="grow">Name</TableHeaderCell>
          <TableHeaderCell>Namespace</TableHeaderCell>
          <TableHeaderCell>Environment</TableHeaderCell>
          <TableHeaderCell className="link-column">Logs</TableHeaderCell>
        </TableHead>
        <TableBody>
          {rows.map((s) => {
            const logs = href(["logs"], { f: `service=${s.name}`, ...(s.environment ? { env: s.environment } : {}) });
            return (
              <TableRow key={`${s.name}/${s.environment}`} tabIndex={-1} onClick={(e) => !(e.target as HTMLElement).closest("a") && (location.hash = logs)}>
                <TableCell truncate>
                  <ServiceName name={s.name} dot={false} />
                </TableCell>
                <TableCell muted truncate>
                  {s.namespace || "–"}
                </TableCell>
                <TableCell muted>{s.environment || "not set"}</TableCell>
                <TableCell className="link-column">
                  <a className="fs-btn fs-btn-ghost fs-btn-sm" href={logs} aria-label={`View logs of ${s.name}`}>
                    {icon(icons.ScrollText, 12)} View logs
                  </a>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {loaded && !rows.length && (
        <p className="empty center">
          {clear ? "Nothing matches the search." : "Every source in this time range sends more than logs."}
          {clear}
        </p>
      )}
    </div>
  );
}

/**
 * The search box. It shows the environment as an env: term, though the
 * environment lives in its own place in the URL, shared by every page.
 */
function ServiceSearch({ env, rest }: { env: string; rest: string }) {
  const [draft, setDraft] = useState(joinEnvironment(env, rest));
  // Follow changes made elsewhere, such as a click on a filter, but not while
  // the text already says the same, so typing is never undone.
  useEffect(() => {
    setDraft((d) => {
      const typed = splitEnvironment(d);
      return (typed.env ?? "") === env && typed.rest === rest ? d : joinEnvironment(env, rest);
    });
  }, [env, rest]);
  return (
    <div className="search service-search">
      <Input
        mono
        wrapperClassName="grow"
        icon={icon(icons.Search)}
        aria-label="Search services"
        placeholder="Search names, or filter: env:production namespace:portfolio status:errors -signal:logs"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const typed = splitEnvironment(e.target.value);
          setParams({ env: typed.env, q: typed.rest || null }, true);
        }}
      />
    </div>
  );
}
