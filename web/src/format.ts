export function duration(us: number): string {
  if (us < 1000) return `${Math.round(us)} µs`;
  const ms = us / 1000;
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}
export const seconds = (s: number) => duration(s * 1e6);
export const percent = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
export const rate = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)}/s`;

export function clock(d: Date, ms = false): string {
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    ...(ms ? { fractionalSecondDigits: 3 } : {}),
  });
}
export const dateTime = (d: Date, ms = false) =>
  `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${clock(d, ms)}`;
export const count = (n: number) =>
  n < 10_000 ? n.toLocaleString("en") : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** A stable colour per service, so that it is the same on every page. */
export function serviceColor(service: string, all: string[]): string {
  const i = [...new Set(all)].sort().indexOf(service);
  return i >= 0 && i < 8 ? `var(--series-${i + 1})` : "var(--muted)";
}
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
