import type { Metric } from "./api";

export type Filter = { label: string; value: string; exclude: boolean };
export type Aggregation = { id: string; label: string };

const QUANTILES: Record<string, number> = { p50: 0.5, p75: 0.75, p95: 0.95, p99: 0.99 };
const BASIC: Aggregation[] = [
  { id: "sum", label: "Sum" },
  { id: "avg", label: "Average" },
  { id: "max", label: "Maximum" },
  { id: "min", label: "Minimum" },
];

/** The first one is the default. */
export const AGGREGATIONS: Record<Metric["type"], Aggregation[]> = {
  histogram: [
    { id: "p95", label: "p95" },
    { id: "p99", label: "p99" },
    { id: "p75", label: "p75" },
    { id: "p50", label: "p50" },
    { id: "mean", label: "Average" },
    { id: "count", label: "Count per second" },
  ],
  counter: BASIC.map((a) => ({ ...a, label: `${a.label} per second` })),
  gauge: [BASIC[1]!, BASIC[0]!, ...BASIC.slice(2)],
};

const str = (s: string) => JSON.stringify(s);
const name = (s: string) => (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) ? s : str(s));
const escapeRegex = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Limits a query to one environment, whichever of the labels holds its name. */
export type Environment = { labels: string[]; value: string };

export function selector(metric: string, filters: Filter[], env?: Environment): string {
  const plain = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(metric);
  const parts = plain ? [] : [`__name__=${str(metric)}`];
  const groups = new Map<string, Filter[]>();
  for (const f of filters) {
    const key = `${f.exclude ? "!" : ""}${f.label}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const g of groups.values()) {
    const { label, exclude, value } = g[0]!;
    if (g.length === 1) parts.push(`${name(label)}${exclude ? "!=" : "="}${str(value)}`);
    else parts.push(`${name(label)}${exclude ? "!~" : "=~"}${str(g.map((f) => escapeRegex(f.value)).join("|"))}`);
  }
  if (env?.value === "") parts.push(...env.labels.map((l) => `${name(l)}=""`));
  const all = env?.value ? env.labels.map((l) => [...parts, `${name(l)}=${str(env.value)}`].join(", ")).join(" or ") : parts.join(", ");
  return `${plain ? metric : ""}${all ? `{${all}}` : ""}`;
}

/** Builds a MetricsQL query. The rate window follows the zoom level. */
export function buildQuery(metric: Metric, agg: string, by: string[], filters: Filter[], range: number, env?: Environment): string {
  const w = `[${Math.max(60, Math.ceil(range / 120))}s]`;
  const group = (extra: string[] = []) => {
    const labels = [...extra, ...by.map(name)];
    return labels.length ? ` by (${labels.join(", ")})` : "";
  };
  const rate = (suffix: string, extra: string[] = []) => `sum${group(extra)} (rate(${selector(metric.name + suffix, filters, env)}${w}))`;
  if (metric.type === "histogram") {
    if (agg === "count") return rate("_count");
    if (agg === "mean") return `${rate("_sum")} / ${rate("_count")}`;
    return `histogram_quantile(${QUANTILES[agg] ?? 0.95}, ${rate("_bucket", ["le"])})`;
  }
  const inner = selector(metric.name, filters, env);
  return `${agg}${group()} (${metric.type === "counter" ? `rate(${inner}${w})` : inner})`;
}
