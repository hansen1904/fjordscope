import { useState } from "react";
import { type Service, useApi } from "./api";
import { icons, Input, Select, Sparkline, Tab, TabList, TabPanel, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Tabs } from "./ds";
import { percent, rate, seconds } from "./format";
import { useNames } from "./names";
import { href, setParams, useRoute } from "./route";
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

export function ServiceList() {
  const { data, error } = useServices();
  const { names } = useNames();
  const { params } = useRoute();
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<Sort>("problems");
  const logsOnly = params.get("show") === "logs";
  const matches = (s: Service) => `${s.name} ${s.namespace}`.toLowerCase().includes(find.trim().toLowerCase());
  const services = (data?.services ?? []).filter((s) => s.instrumented);
  const sources = (data?.services ?? []).filter((s) => !s.instrumented);
  const rows = services.filter(matches).sort(compare(sort));
  const distinct = (list: Service[]) => new Set(list.map((s) => s.name)).size;
  const bad = distinct(services.filter(isBad));
  if (data && names && !names.services.length && !data.warnings.length) {
    return (
      <Page env title="Services">
        <Setup />
      </Page>
    );
  }
  const trend = (s: Service, label: string, values: (number | null)[] | null, format: (v: number) => string, problem = false) =>
    values ? <Sparkline values={values} tone={problem ? "error" : "neutral"} aria-label={`${s.name}: ${trendText(label, values, format)}`} /> : null;
  return (
    <Page env title="Services">
      {error && <Notice tone="error">{error}</Notice>}
      {data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      <Tabs value={logsOnly ? "logs" : "services"} onValueChange={(v) => setParams({ show: v === "logs" ? "logs" : null })}>
        <TabList aria-label="What to list">
          <Tab value="services" count={data ? distinct(services) : undefined}>
            Services
          </Tab>
          <Tab value="logs" count={data ? distinct(sources) : undefined}>
            Only logs
          </Tab>
        </TabList>
        <div className="toolbar">
          <Input
            icon={icon(icons.Search)}
            placeholder={logsOnly ? "Filter by name or namespace" : "Filter services"}
            aria-label={logsOnly ? "Filter sources" : "Filter services"}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          {data && !logsOnly && bad > 0 && <b className="bad">{bad} with many errors</b>}
          {!logsOnly && (
            <>
              <span className="end muted">Sort</span>
              <Select width={184} aria-label="Sort" options={SORTS} value={sort} onValueChange={(v) => setSort(v as Sort)} />
            </>
          )}
        </div>
        <TabPanel value="logs">
          <LogSources rows={sources.filter(matches).sort(byNamespace)} find={find} loaded={!!data} />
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
                {find ? "No service matches." : sources.length ? "No service sends traces or request metrics here. The other sources only have logs." : "No services in this environment and time range."}
              </p>
            )}
          </div>
        </TabPanel>
      </Tabs>
      <p className="muted hint">
        {logsOnly
          ? "These only have logs, collected from their output, such as Kubernetes workloads. Services that send traces, request metrics or logs from an OpenTelemetry SDK are listed under Services."
          : `Services send traces, request metrics or logs from an OpenTelemetry SDK. Error rates of ${percent(BAD)} or more are marked. Services without numbers send no request metrics.`}
      </p>
    </Page>
  );
}

function LogSources({ rows, find, loaded }: { rows: Service[]; find: string; loaded: boolean }) {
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
      {loaded && !rows.length && <p className="empty center">{find ? "Nothing matches." : "Every source in this environment and time range sends more than logs."}</p>}
    </div>
  );
}
