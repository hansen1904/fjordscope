import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Config, type Edge, type Service, SERVICE_TYPES, useApi } from "./api";
import { Attention } from "./Attention";
import { whereToLook } from "./callChain";
import { Button, FilterChip, type FilterGroup, FilterList, icons, Select, Sparkline, Tab, TabList, TabPanel, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Tabs } from "./ds";
import { CRITICAL, HEALTH, health, isProblem, percent, rate, seconds, WARNING } from "./format";
import { useNames } from "./names";
import { currentParams, href, setParams, useRoute } from "./route";
import { facetCounts, finished, joinEnvironment, type Key, KEYS, matches, parseQuery, splitEnvironment, splitTyping, suggest, termOf as parseTerm, termText, tokens, toggleTerm, valuesOf } from "./serviceQuery";
import { Setup } from "./Setup";
import { useTime } from "./time";
import { ErrorRate, icon, Notice, Page, ServiceName } from "./ui";

type Sort = "problems" | "name" | "rate" | "errorRatio" | "p95";
const SORTS: { value: Sort; label: string }[] = [
  { value: "problems", label: "Problems first" },
  { value: "name", label: "Name" },
  { value: "rate", label: "Most requests" },
  { value: "errorRatio", label: "Highest error rate" },
  { value: "p95", label: "Slowest" },
];

export function useServices() {
  const time = useTime();
  return useApi<{ services: Service[]; warnings: string[] }>(`/api/services?${time.query}`);
}

function compare(sort: Sort) {
  const byName = (a: Service, b: Service) => a.name.localeCompare(b.name) || a.environment.localeCompare(b.environment);
  return (a: Service, b: Service) => {
    if (sort === "problems") {
      const [x, y] = [isProblem(a.errorRatio), isProblem(b.errorRatio)];
      if (x !== y) return x ? -1 : 1;
      return x ? b.errorRatio! - a.errorRatio! || byName(a, b) : byName(a, b);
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
/** Shown instead of the value. By key, as a namespace can also be called metrics. */
const LABELS: Record<Key, Record<string, string> | undefined> = {
  env: { "not-set": "not set" },
  namespace: { none: "not set" },
  health: { critical: "Critical", warning: "Warning", ok: "OK", unknown: "Unknown" },
  signal: { metrics: "request metrics" },
  type: { service: "Service", database: "Database", queue: "Queue", external: "External API", unknown: "Unknown host" },
  service: {},
};
const HINTS: Partial<Record<Key, string>> = { env: "One at a time, for every page", health: "Based on the error rate", type: "All but services are found in traces" };
const TONES: Record<string, "error" | "warn"> = { critical: "error", warning: "warn" };
const FIXED: Record<string, readonly string[] | undefined> = { health: HEALTH, signal: ["metrics", "traces", "logs"], type: SERVICE_TYPES };
const inOrder = <T extends { value: string }>(values: T[], order: readonly string[]) => values.toSorted((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
const isInferred = (s: Service) => s.type !== "service";
/** The filters shown for each tab. Sources with only logs have no health or signals to choose from. */
const GROUPS: Record<"services" | "logs", Key[]> = { services: ["env", "type", "health", "signal", "namespace"], logs: ["env", "namespace"] };

export function ServiceList({ config }: { config: Config }) {
  const attributes = config.serviceFilters;
  const time = useTime();
  const map = useApi<{ edges: Edge[] }>(config.traces ? `/api/map?start=${time.start}&end=${time.end}` : null);
  const edges = map.data?.edges ?? [];
  // Every environment, so the env filter can count them all.
  const { data, error } = useApi<{ services: Service[]; warnings: string[] }>(`/api/services?start=${time.start}&end=${time.end}&inferred=1`);
  const { names } = useNames();
  const { params } = useRoute();
  const [sort, setSort] = useState<Sort>("problems");
  const [folded, setFolded] = useState<boolean | null>(null);
  const tab = params.get("show") === "logs" ? "logs" : "services";
  const rest = params.get("q") ?? "";
  const query = parseQuery(joinEnvironment(time.env, rest), [...KEYS, ...attributes]);
  const all = data?.services ?? [];
  const kind = (t: string) => all.filter((s) => (s.instrumented || isInferred(s)) === (t === "services"));
  const found = (t: string) => kind(t).filter((s) => matches(s, query));
  const rows = found("services").sort(compare(sort));
  const distinct = (list: Service[]) => new Set(list.map((s) => s.name)).size;
  // A service counts once, under its worst environment.
  const worst = !config.traces || map.data || map.error ? whereToLook(rows.filter((s) => !isInferred(s)), edges) : undefined;
  const critical = new Set(rows.filter((s) => health(s.errorRatio) === "critical").map((s) => s.name));
  const warning = new Set(rows.filter((s) => health(s.errorRatio) === "warning" && !critical.has(s.name)).map((s) => s.name));
  if (data && names && !names.services.length && !data.warnings.length) {
    return (
      <Page env title="Services">
        <Setup />
      </Page>
    );
  }
  const toggle = (key: string, value: string) => {
    const env = splitEnvironment(termText("env", value)).env;
    if (key === "env") setParams({ env: env === time.env ? null : env });
    else setParams({ q: toggleTerm(rest, key, value) || null });
  };
  // Attributes that nothing here has would only be noise, unless one is searched for.
  const has = (key: Key) => kind(tab).some((s) => s.attributes[key]?.length);
  const shown = attributes.filter((key) => has(key) || query.terms.some((t) => t.key === key));
  const groups: FilterGroup[] = [...GROUPS[tab], ...shown].map((key) => {
    const chosen = query.terms.filter((t) => t.key === key && !t.exclude).map((t) => t.value);
    const counts = facetCounts(kind(tab), query, key);
    // Keep chosen values visible, even when nothing matches them any more.
    const gone = chosen.filter((c) => !counts.some((v) => v.value === c)).map((value) => ({ value, count: 0 }));
    return {
      key,
      title: key,
      hint: HINTS[key],
      values: (key === "health" || key === "type" ? inOrder([...counts, ...gone], FIXED[key]!) : [...counts, ...gone]).map((v) => ({
        ...v,
        label: LABELS[key]?.[v.value] ?? (attributes.includes(key) && v.value === "none" ? "not set" : v.value),
        checked: chosen.includes(v.value),
        tone: key === "health" ? TONES[v.value] : undefined,
        mono: key === "env" || key === "namespace" || attributes.includes(key),
      })),
    };
  });
  const trend = (s: Service, label: string, values: (number | null)[] | null, format: (v: number) => string, tone?: "error" | "warn") =>
    values ? <Sparkline values={values} tone={tone ?? "neutral"} aria-label={`${s.name}: ${trendText(label, values, format)}`} /> : null;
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
      {tab === "services" && config.metrics && worst && <Attention key={`${worst.name}/${worst.environment}`} service={worst} rows={all.filter((s) => !isInferred(s))} edges={edges} config={config} />}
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
          <ServiceSearch env={time.env} rest={rest} rows={kind(tab)} known={all} attributes={attributes} shown={shown} />
          {query.unknown.length > 0 && (
            <Notice tone="info">
              Unknown {query.unknown.length === 1 ? "key" : "keys"} {query.unknown.join(", ")}. Search by {[...KEYS, ...shown].join(", ")}, or type words to find names.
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
                {critical.size > 0 && <b className="bad">{critical.size} critical</b>}
                {warning.size > 0 && <b className="warned">{warning.size} warning</b>}
                <span className="end muted">Sort</span>
                <Select width={184} aria-label="Sort" options={SORTS} value={sort} onValueChange={(v) => setSort(v as Sort)} />
              </div>
            )}
            <TabPanel value="logs">
              <LogSources rows={found("logs").sort(byNamespace)} clear={clear} loaded={!!data} />
            </TabPanel>
            <TabPanel value="services">
              <div className="card scroll">
                <Table density="summary" className="services typed">
                  <TableHead>
                    <TableHeaderCell className="grow">Service</TableHeaderCell>
                    <TableHeaderCell className="type-column">Type</TableHeaderCell>
                    <TableHeaderCell className="env-column">Environment</TableHeaderCell>
                    <TableHeaderCell numeric>Requests</TableHeaderCell>
                    <TableHeaderCell numeric>Error rate</TableHeaderCell>
                    <TableHeaderCell numeric>p95 latency</TableHeaderCell>
                  </TableHead>
                  <TableBody>
                    {rows.map((s) => {
                      const env: Record<string, string> = s.environment ? { env: s.environment } : {};
                      const link = isInferred(s) ? href(["traces"], { f: s.filter, ...env }) : href(["services", s.name], env);
                      return (
                        <TableRow key={`${s.name}/${s.environment}/${s.type}`} className={isProblem(s.errorRatio) ? "is-top" : ""} tabIndex={-1} onClick={(e) => !(e.target as HTMLElement).closest("a") && (location.hash = link)}>
                          <TableCell truncate>
                            <a className="plain" href={link}>
                              <ServiceName name={s.name} dot={false} />
                            </a>
                          </TableCell>
                          <TableCell muted>
                            {LABELS.type![s.type]}
                            {s.system && ` · ${s.system}`}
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
                              {trend(s, "Error rate", s.errorTrend, percent, TONES[health(s.errorRatio)])}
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
          : `Services send traces, request metrics or logs from an OpenTelemetry SDK. Their health is a warning from an error rate of ${percent(WARNING)} and critical from ${percent(CRITICAL)}. It is unknown for services that send no request metrics. Databases, queues, external APIs and unknown hosts are found in the calls that services make, and their numbers count stored spans. Unknown hosts are internal addresses that send no traces.`}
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

const KEY_HINTS: Record<string, string> = {
  env: "environment, for every page",
  type: "service, database, queue or external",
  namespace: "where it runs",
  health: "critical, warning, ok or unknown",
  signal: "metrics, traces or logs",
  service: "exact name",
  "service-namespace": "group of services",
  language: "of the OpenTelemetry SDK",
};

/**
 * The search box. Finished terms show as boxes, so a typo shows at once:
 * a term with an unknown value is marked. The environment shows as an env:
 * box, though it lives in its own place in the URL, shared by every page.
 */
function ServiceSearch({ env, rest, rows, known, attributes, shown }: { env: string; rest: string; rows: Service[]; known: Service[]; attributes: Key[]; shown: Key[] }) {
  const keys = [...KEYS, ...attributes];
  const termOf = (token: string) => parseTerm(token, keys);
  const [text, setText] = useState(() => tokens(rest).filter((t) => !termOf(t)).join(" "));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const typed = tokens(text);
  const boxes = tokens(joinEnvironment(env, rest)).filter((t) => termOf(t) && !typed.includes(t));
  const typing = finished(text) ? "" : (typed.at(-1) ?? "");
  const suggestions = open ? suggest(typing, rows, parseQuery(joinEnvironment(env, rest), keys), [...KEYS, ...shown]) : [];
  const listId = "service-suggestions";

  // Follow changes made elsewhere, such as a click on a filter, but keep what
  // is being typed while the URL still has it.
  useEffect(() => {
    setText((t) => {
      const last = finished(t) ? null : tokens(t).at(-1);
      const kept = tokens(t).every((x) => tokens(rest).includes(x) || x === last || termOf(x)?.key === "env");
      return kept ? t : tokens(rest).filter((x) => !termOf(x)).join(" ");
    });
  }, [rest]);

  /** The URL as it is now, with the boxes it holds beside what is typed. */
  const now = () => {
    const p = currentParams();
    const [e, r] = [p.get("env") ?? "", p.get("q") ?? ""];
    return { env: e, rest: tokens(r), boxes: tokens(joinEnvironment(e, r)).filter((t) => termOf(t) && !typed.includes(t)) };
  };
  /** Puts the boxes and the text into the URL. A finished env: term sets the environment. */
  const apply = (next: string, terms: string[] = []) => {
    const all = [...now().boxes.filter((b) => termOf(b)?.key !== "env" || termOf(b)?.exclude), ...terms];
    const envTerm = terms.map(termOf).filter((t) => t?.key === "env" && !t.exclude).at(-1);
    // A word filters as it is typed. A term waits until it is finished.
    const unfinished = finished(next) ? "" : (tokens(next).at(-1) ?? "");
    const live = tokens(next).filter((t) => !(termOf(t)?.key === "env" && !termOf(t)?.exclude) && !(t === unfinished && t.includes(":")));
    const q = [...new Set([...all.filter((t) => !(termOf(t)?.key === "env" && !termOf(t)?.exclude)), ...live])].join(" ");
    setText(next);
    setParams({ q: q || null, ...(envTerm ? { env: splitEnvironment(termText("env", envTerm.value)).env } : {}) }, true);
  };
  const change = (value: string) => {
    const done = splitTyping(value, keys);
    apply(done.text, done.terms);
    setActive(-1);
    setOpen(true);
  };
  const remove = (box: string) => {
    if (box === joinEnvironment(now().env, "")) setParams({ env: null });
    else setParams({ q: now().rest.filter((t) => t !== box).join(" ") || null });
    input.current?.focus();
  };
  const flip = (box: string) => {
    const t = termOf(box)!;
    const flipped = termText(t.key, t.value, !t.exclude);
    if (t.key === "env" && !t.exclude) setParams({ env: null, q: [...now().rest, flipped].join(" ") });
    else setParams({ q: now().rest.map((x) => (x === box ? flipped : x)).join(" ") || null });
  };
  const accept = (s: { text: string; value?: string }) => {
    const before = typing ? text.slice(0, text.length - typing.length) : text;
    change(before + s.text + (s.value === undefined ? "" : " "));
    input.current?.focus();
  };
  const knows = (box: string) => {
    const t = termOf(box)!;
    return FIXED[t.key]?.includes(t.value) ?? known.some((r) => valuesOf(r, t.key).includes(t.value));
  };
  return (
    <div className="search service-search">
      <div className="fs-input is-mono service-search-box" onClick={() => input.current?.focus()}>
        <span className="fs-input-icon">{icon(icons.Search)}</span>
        {boxes.map((b) => {
          const t = termOf(b)!;
          const ok = knows(b);
          return (
            <span key={b} title={ok ? undefined : `No source in this time range has ${t.key} ${t.value}`}>
              <FilterChip className={ok ? "is-term" : "is-term is-unknown"} field={t.key} value={t.value} exclude={t.exclude} onRemove={() => remove(b)} onClick={() => flip(b)} />
            </span>
          );
        })}
        <input
          ref={input}
          role="combobox"
          aria-label="Search services"
          aria-expanded={suggestions.length > 0}
          aria-controls={suggestions.length ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 && suggestions[active] ? `${listId}-${active}` : undefined}
          placeholder={boxes.length ? "" : "Search names, or filter: env:production namespace:portfolio health:critical"}
          value={text}
          onChange={(e) => change(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            const pick = suggestions[active];
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              const n = suggestions.length;
              if (n) setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : (a - 1 + n) % n));
            } else if ((e.key === "Enter" || e.key === "Tab") && pick) {
              e.preventDefault();
              accept(pick);
            } else if (e.key === "Enter") {
              change(finished(text + " ") ? text + " " : text + '" '); // also closes an open quote
            } else if (e.key === "Escape") {
              if (open) setOpen(false);
              else input.current?.blur();
            } else if (e.key === "Backspace" && !text && boxes.length) {
              e.preventDefault();
              const last = now().boxes.at(-1)!;
              if (last === joinEnvironment(now().env, "")) setParams({ env: null });
              setText(last);
            }
          }}
        />
      </div>
      {suggestions.length > 0 && (
        <ul role="listbox" id={listId} aria-label="Suggestions" className="fs-menu service-suggest">
          {suggestions.map((s, i) => (
            <li
              key={s.text}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="fs-menu-item is-mono"
              data-highlighted={i === active ? "" : undefined}
              onMouseMove={() => i !== active && setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => accept(s)}
            >
              <span>
                <span className="muted">{s.text.slice(0, s.text.indexOf(":") + 1)}</span>
                {s.value}
              </span>
              <span className="fs-menu-hint">{s.value === undefined ? (KEY_HINTS[s.key] ?? "attribute") : s.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
