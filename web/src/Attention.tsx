import { useMemo } from "react";
import { type Config, type Dependency, type Edge, type Metrics, type Service, useApi } from "./api";
import { ENV_NOT_SET, icons, LineChart } from "./ds";
import { aboveSince, clock, health, isProblem, percent, seconds, WARNING } from "./format";
import { href } from "./route";
import { align } from "./ServicePage";
import { useTime } from "./time";
import { icon, LinkButton, PROBLEM, PROBLEM_SLOT, problemIcon } from "./ui";

const at = (t: number) => clock(new Date(t * 1000)).slice(0, 5);

export function Attention({ service, rows, config }: { service: Service; rows: Service[]; config: Config }) {
  const time = useTime();
  const query = `start=${time.start}&end=${time.end}&env=${encodeURIComponent(service.environment || ENV_NOT_SET)}`;
  const base = `/api/services/${encodeURIComponent(service.name)}`;
  const metrics = useApi<Metrics>(`${base}/metrics?${query}`);
  const dependencies = useApi<{ dependencies: Dependency[] }>(config.traces ? `${base}/dependencies?${query}` : null);
  const map = useApi<{ edges: Edge[] }>(config.traces ? `/api/map?start=${time.start}&end=${time.end}` : null);
  const data = useMemo(() => (metrics.data ? align([metrics.data.series.errorRatio], metrics.data.step, time.start, time.end) : null), [metrics.data, time.start, time.end]);

  const ratio = service.errorRatio!;
  const above = metrics.data && aboveSince(metrics.data.series.errorRatio, WARNING);
  const releases = metrics.data?.releases.slice(1) ?? [];
  const release = releases.at(-1);
  const culprit = (dependencies.data?.dependencies ?? []).filter((d) => isProblem(d.errorRatio)).toSorted((a, b) => b.errorRatio - a.errorRatio)[0];
  const callers = new Set((map.data?.edges ?? []).filter((e) => e.child === service.name).map((e) => e.parent));
  const affected = rows.filter((r) => r.environment === service.environment && r.name !== service.name && callers.has(r.name) && isProblem(r.errorRatio));
  const env = { env: service.environment || ENV_NOT_SET };
  const f = `service=${service.name}`;
  const tone = PROBLEM[health(ratio)];
  return (
    <section className={`attention is-${tone}`} aria-labelledby="attention-title">
      <div className="attention-text">
        <h2 id="attention-title">
          <strong className={tone}>
            {problemIcon(ratio, 24)} {percent(ratio)}
          </strong>{" "}
          of {service.name} requests fail{service.environment && ` in ${service.environment}`}
        </h2>
        <p>
          {above && (above.since === null ? `Above ${percent(WARNING)} since before ${at(time.start)}. ` : `Above ${percent(WARNING)} since ${at(above.since)}. `)}
          {above && !above.now && "It is below that now. "}
          {culprit && (
            <b>
              {percent(culprit.errorRatio)} of calls to <code>{culprit.name}</code> fail.{" "}
            </b>
          )}
          {service.p95 !== null && `p95 latency is ${seconds(service.p95)}. `}
          {release && `Version ${release.version} started at ${at(release.since)}.`}
        </p>
        {affected.length > 0 && (
          <p>
            Also failing:{" "}
            {affected.map((r, i) => (
              <span key={r.name}>
                {i > 0 && ", "}
                <a href={href(["services", r.name], env)}>{r.name}</a> {percent(r.errorRatio!)}
              </span>
            ))}
            , which {affected.length === 1 ? "calls" : "call"} {service.name}.
          </p>
        )}
        <div className="buttons">
          {config.traces && (
            <LinkButton size="md" className="fs-btn fs-btn-primary fs-btn-md" icon={icon(icons.Waypoints)} href={href(["traces"], { f: [f, "status=error"], ...env })}>
              See failing traces
            </LinkButton>
          )}
          {config.logs && (
            <LinkButton size="md" icon={icon(icons.ScrollText)} href={href(["logs"], { f, ...env })}>
              Logs
            </LinkButton>
          )}
          <LinkButton size="md" icon={icon(icons.Server)} href={href(["services", service.name], env)}>
            Open {service.name}
          </LinkButton>
        </div>
      </div>
      {!metrics.error && (
        <LineChart
          title="Error rate"
          times={data?.times ?? []}
          series={[{ name: "Error rate", values: data?.values[0] ?? [], colorIndex: PROBLEM_SLOT[health(ratio)], area: true }]}
          markers={releases.map((r) => ({ time: r.since * 1000, label: r.version }))}
          formatValue={percent}
          height={150}
          tableToggle={false}
          emptyMessage={metrics.data ? undefined : "Loading…"}
        />
      )}
    </section>
  );
}
