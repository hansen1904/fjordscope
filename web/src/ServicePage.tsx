import { useMemo, useState } from "react";
import { type Config, type Dependency, type Edge, type Metrics, type Point, type Resource, useApi } from "./api";
import { Button, icons, LineChart, type LineSeries, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./ds";
import { count, duration, health, isProblem, percent, rate, seconds } from "./format";
import { useNames, useSlot } from "./names";
import { href } from "./route";
import { span, useTime, zoomTo } from "./time";
import { Card, ErrorRate, icon, LinkButton, Notice, Page, PROBLEM, PROBLEM_SLOT, problemIcon, ServiceName } from "./ui";

const GREY = 8;

/** Puts samples on an even time axis, so that gaps in the data show as gaps. */
export function align(lines: Point[][], step: number, start: number, end: number) {
  const first = lines.find((l) => l.length)?.[0]?.t;
  if (first === undefined) return { times: [], values: lines.map(() => []) };
  const times: number[] = [];
  for (let t = first - Math.floor((first - start) / step) * step; t <= end; t += step) times.push(t);
  return {
    times: times.map((t) => t * 1000),
    values: lines.map((l) => {
      const at = new Map(l.map((p) => [p.t, p.v]));
      return times.map((t) => at.get(t) ?? null);
    }),
  };
}

const last = (l: Point[]) => l.at(-1)?.v ?? null;

export function ServicePage({ name, config }: { name: string; config: Config }) {
  const time = useTime();
  const slot = useSlot()(name);
  const { names } = useNames();
  const base = `/api/services/${encodeURIComponent(name)}`;
  const metrics = useApi<Metrics>(config.metrics ? `${base}/metrics?${time.query}` : null);
  const summary = useApi<{ services: { name: string; rate: number | null; errorRatio: number | null; p95: number | null }[] }>(`/api/services?${time.query}`);
  const resources = useApi<{ resources: Resource[] }>(config.traces ? `${base}/resources?${time.query}` : null);
  const dependencies = useApi<{ dependencies: Dependency[] }>(config.traces ? `${base}/dependencies?${time.query}` : null);
  const map = useApi<{ edges: Edge[] }>(config.traces ? `/api/map?${time.query}` : null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);

  // With one environment there is one row. Several can't be added up, except for requests.
  const rows = summary.data?.services.filter((s) => s.name === name) ?? [];
  const only = rows.length === 1 ? rows[0] : undefined;
  const releases = metrics.data?.releases ?? [];
  const version = releases.at(-1)?.version;
  const calls = dependencies.data?.dependencies ?? [];
  const culprit = calls.filter((d) => isProblem(d.errorRatio)).toSorted((a, b) => b.errorRatio - a.errorRatio)[0];
  const callers = (map.data?.edges ?? []).filter((e) => e.child === name && e.parent !== name).toSorted((a, b) => b.callCount - a.callCount);
  const f = `service=${name}`;

  const data = useMemo(() => {
    const s = metrics.data?.series;
    return s ? align([s.rate, s.errorRatio, s.p50, s.p95, s.p99], metrics.data!.step, time.start, time.end) : null;
  }, [metrics.data, time.start, time.end]);
  const times = data?.times ?? [];
  const index = (ms: number) => times.reduce((best, t, i) => (Math.abs(t - ms) < Math.abs(times[best]! - ms) ? i : best), 0);
  const chart = {
    times,
    // The first version was already running, so only the ones after it are releases.
    markers: releases.slice(1).map((r) => ({ time: r.since * 1000, label: r.version })),
    cursorIndex: cursor,
    onCursorChange: setCursor,
    selection: selection && times.length ? ([index(selection[0]), index(selection[1])] as [number, number]) : null,
    onZoom: setSelection,
    height: 180,
    tableToggle: false,
    endLabels: false,
    loading: metrics.loading && !time.live,
  };
  const range = selection && { from: String(Math.floor(selection[0] / 1000)), to: String(Math.ceil(selection[1] / 1000)), live: [] as string[] };
  const series = metrics.data?.series;
  const several = rows.length > 1;
  const panel = (title: string, value: string, note: string, format: (v: number) => string, lines: LineSeries[], errorRatio: number | null = null) => (
    <section className={`card chart-card ${isProblem(errorRatio) ? `is-${PROBLEM[health(errorRatio)]}` : ""}`}>
      <h2 className="muted">{title}</h2>
      <p>
        <strong className={PROBLEM[health(errorRatio)] ?? ""}>
          {isProblem(errorRatio) && problemIcon(errorRatio!, 18)} {value}
        </strong>
        <span className="muted">{note}</span>
      </p>
      {data && <LineChart {...chart} aria-label={title} formatValue={format} legendPosition="head" series={lines} />}
    </section>
  );
  const errorColor = isProblem(only?.errorRatio ?? null) ? PROBLEM_SLOT[health(only!.errorRatio)]! : slot;
  return (
    <Page
      env
      title={
        <>
          <a href={href(["services"])}>Services</a> <span className="slash">/</span> {name}{" "}
          {version && <span className="muted version">{version}</span>}
        </>
      }
    >
      <div className="card service-top">
        {culprit && (
          <span className={PROBLEM[health(culprit.errorRatio)]}>
            {problemIcon(culprit.errorRatio)}{" "}
            <b>
              {percent(culprit.errorRatio)} of calls to <code>{culprit.name}</code> fail
            </b>
          </span>
        )}
        <div className="buttons">
          {config.traces && (
            <>
              <LinkButton icon={icon(icons.Waypoints)} href={href(["traces"], { f })}>
                Traces
              </LinkButton>
              <LinkButton icon={icon(icons.CircleX)} href={href(["traces"], { f: [f, "status=error"] })}>
                Errors
              </LinkButton>
            </>
          )}
          {config.logs && (
            <LinkButton icon={icon(icons.ScrollText)} href={href(["logs"], { f })}>
              Logs
            </LinkButton>
          )}
          {config.traces && (
            <LinkButton icon={icon(icons.Network)} href={href(["map"])}>
              Service map
            </LinkButton>
          )}
        </div>
      </div>
      {metrics.error && <Notice tone="error">Metrics: {metrics.error}</Notice>}
      {config.metrics && (
        <>
          <div className="charts">
            {panel(
              "Error rate",
              only?.errorRatio == null ? "–" : percent(only.errorRatio),
              several ? "choose an environment" : "of requests",
              percent,
              [{ name: "Error rate", values: data?.values[1] ?? [], colorIndex: errorColor, area: true }],
              only?.errorRatio,
            )}
            {panel(
              "p95 latency",
              only?.p95 == null ? "–" : seconds(only.p95),
              several ? "choose an environment" : series && last(series.p50) !== null ? `p50 ${seconds(last(series.p50)!)} now` : "",
              seconds,
              [
                { name: "p50", values: data?.values[2] ?? [], colorIndex: GREY },
                { name: "p95", values: data?.values[3] ?? [], colorIndex: slot },
                { name: "p99", values: data?.values[4] ?? [], colorIndex: GREY, dashed: true },
              ],
            )}
            {panel(
              "Requests",
              rows.some((r) => r.rate !== null) ? rate(rows.reduce((n, r) => n + (r.rate ?? 0), 0)) : "–",
              several ? "all environments" : "average",
              rate,
              [{ name: "Requests", values: data?.values[0] ?? [], colorIndex: slot }],
            )}
          </div>
          {range ? (
            <div className="selbar" role="group" aria-label="Selected time">
              <b>Selected {span(Number(range.from), Number(range.to))}</b>
              <Button size="sm" variant="ghost" icon={icon(icons.Search, 12)} onClick={() => (zoomTo(selection[0] / 1000, selection[1] / 1000), setSelection(null))}>
                Zoom in
              </Button>
              {config.traces && (
                <a className="fs-btn fs-btn-ghost fs-btn-sm" href={href(["traces"], { f, ...range })}>
                  {icon(icons.Waypoints, 12)} View traces
                </a>
              )}
              {config.logs && (
                <a className="fs-btn fs-btn-ghost fs-btn-sm" href={href(["logs"], { f, ...range })}>
                  {icon(icons.ScrollText, 12)} View logs
                </a>
              )}
              <Button size="sm" variant="ghost" iconOnly icon={icon(icons.X, 12)} onClick={() => setSelection(null)}>
                Clear selection
              </Button>
            </div>
          ) : (
            <p className="muted hint chart-hint">
              Drag across a chart to select that time in all three.
              {chart.markers.length > 0 && " The dotted line marks when a new version started."}
            </p>
          )}
        </>
      )}
      {config.traces && (
        <Card title="Operations" note="from stored spans">
          {resources.error && <Notice tone="error">{resources.error}</Notice>}
          <SpanStats
            first="span.name"
            rows={resources.data?.resources}
            empty="No spans in this time range"
            label={(r) => (
              <a className="mono" href={href(["traces"], { f: [f, `name=${r.name}`] })}>
                {r.name}
              </a>
            )}
          />
        </Card>
      )}
      {config.traces && (
        <div className="pair">
          <Card title="Calls" note={`what ${name} calls, from stored spans`}>
            {dependencies.error && <Notice tone="error">{dependencies.error}</Notice>}
            <SpanStats
              compact
              first="Called"
              rows={calls}
              empty={dependencies.data ? "No outgoing calls in this time range" : ""}
              label={(d) =>
                names?.services.includes(d.name) ? (
                  <ServiceName name={d.name} link />
                ) : (
                  <>
                    <span className="mono">{d.name}</span> <span className="muted">{d.kind === d.name ? "" : d.kind || "external"}</span>
                  </>
                )
              }
            />
          </Card>
          <Card title="Called by" note={time.env ? "in all environments" : undefined}>
            {callers.length ? (
              <Table density="summary">
                <TableHead>
                  <TableHeaderCell>Caller</TableHeaderCell>
                  <TableHeaderCell numeric>Calls</TableHeaderCell>
                </TableHead>
                <TableBody>
                  {callers.map((e) => (
                    <TableRow key={e.parent}>
                      <TableCell>
                        <ServiceName name={e.parent} link />
                      </TableCell>
                      <TableCell numeric>{count(e.callCount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="empty">{map.data ? "No other service calls this one, as far as the stored traces show." : ""}</p>
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}

type StatsProps<T> = { first: string; rows?: T[]; label: (r: T) => React.ReactNode; empty: string; compact?: boolean };

function SpanStats<T extends Resource>({ first, rows, label, empty, compact }: StatsProps<T>) {
  if (!rows?.length) return <p className="empty">{rows ? empty : "Loading…"}</p>;
  return (
    <div className="scroll">
      <Table density="summary" className={compact ? "" : "wide"}>
        <TableHead>
          <TableHeaderCell className="grow">{first}</TableHeaderCell>
          <TableHeaderCell numeric>Spans</TableHeaderCell>
          <TableHeaderCell numeric>Error rate</TableHeaderCell>
          {!compact && <TableHeaderCell numeric>p50</TableHeaderCell>}
          <TableHeaderCell numeric>p95</TableHeaderCell>
          {!compact && <TableHeaderCell numeric>p99</TableHeaderCell>}
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={`${r.name}-${i}`}>
              <TableCell truncate>{label(r)}</TableCell>
              <TableCell numeric>{count(r.hits)}</TableCell>
              <TableCell numeric>
                <ErrorRate value={r.errorRatio} />
              </TableCell>
              {!compact && <TableCell numeric>{duration(r.p50Us)}</TableCell>}
              <TableCell numeric>{duration(r.p95Us)}</TableCell>
              {!compact && <TableCell numeric>{duration(r.p99Us)}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
