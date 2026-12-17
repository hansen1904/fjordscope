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
export const dateTime = (d: Date) => `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${clock(d)}`;
