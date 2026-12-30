import { displayZone } from "./ds/zone.ts";

export function duration(us: number): string {
  if (us === 0) return "0";
  if (us < 1000) return `${Math.round(us)} µs`;
  const ms = us / 1000;
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}
export const seconds = (s: number) => duration(s * 1e6);
/** Never rounds a real problem down to 0%. */
export const percent = (v: number) => (v > 0 && v < 0.001 ? "<0.1%" : `${Number((v * 100).toFixed(1))}%`);
export const rate = (v: number) => (v > 0 && v < 0.1 ? "<0.1/s" : `${v === 0 ? 0 : v < 10 ? v.toFixed(1) : Math.round(v)}/s`);

export function clock(d: Date, ms = false): string {
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: displayZone(),
    ...(ms ? { fractionalSecondDigits: 3 } : {}),
  });
}
export const dateTime = (d: Date, ms = false) =>
  `${d.toLocaleDateString([], { day: "numeric", month: "short", timeZone: displayZone() })} ${clock(d, ms)}`;
export const count = (n: number) =>
  n < 10_000 ? n.toLocaleString("en") : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export function number(v: number): string {
  const a = Math.abs(v);
  if (a >= 10_000) return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  if (a !== 0 && a < 0.001) return v.toExponential(1);
  return v.toLocaleString("en", { maximumFractionDigits: a < 1 ? 3 : a < 100 ? 2 : 0 });
}
export function bytes(v: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (Math.abs(v) >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${number(v)} ${units[i]}`;
}

/** From these shares of failed requests, a number is shown as a warning, or as critical. */
export const WARNING = 0.05;
export const CRITICAL = 0.1;

/** How a service is doing, worst first. Unknown means that it sends no request metrics. */
export const HEALTH = ["critical", "warning", "ok", "unknown"] as const;
export type Health = (typeof HEALTH)[number];
export const health = (errorRatio: number | null): Health =>
  errorRatio === null ? "unknown" : errorRatio >= CRITICAL ? "critical" : errorRatio >= WARNING ? "warning" : "ok";
export function aboveSince(points: { t: number; v: number }[], limit: number): { since: number | null; now: boolean } | null {
  const last = points.findLastIndex((p) => p.v >= limit);
  if (last < 0) return null;
  const before = points.slice(0, last).findLastIndex((p) => p.v < limit);
  return { since: before < 0 ? null : points[before + 1]!.t, now: last === points.length - 1 };
}
export const isProblem = (errorRatio: number | null) => errorRatio !== null && errorRatio >= WARNING;
