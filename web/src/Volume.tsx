import type { Histogram } from "./api";
import { VolumeChart, type VolumeSeries } from "./ds";
import { clock, dateTime } from "./format";
import { useTime, zoomTo } from "./time";

/** Counts over time, with problems in colour and everything else in grey. */
export function Volume({ signal, data, cursor, loading }: { signal: "logs" | "spans"; data?: Histogram; cursor: number | null; loading: boolean }) {
  const { start, end } = useTime();
  if (!data) return <div className="volume-wait" />;
  const { step } = data;
  // The database skips empty buckets, but the time axis needs every one.
  const counts = new Map(data.buckets.map((b) => [b.t, b.counts]));
  const first = Math.min(Math.floor(start / step) * step, ...counts.keys());
  const times: number[] = [];
  for (let t = first; t < end; t += step) times.push(t);
  const sum = (...groups: string[]) => times.map((t) => groups.reduce((n, g) => n + (counts.get(t)?.[g] ?? 0), 0));
  const some = (g: string) => data.buckets.some((b) => b.counts[g]);
  const series: VolumeSeries[] = [];
  let fatal: number[] = [];
  if (signal === "logs") {
    const groups = [...new Set(data.buckets.flatMap((b) => Object.keys(b.counts)))].filter(some);
    const rest = groups.filter((g) => !["fatal", "error", "warn"].includes(g));
    const names = ["info", "debug", "trace"].filter((g) => rest.includes(g)).map((g) => g.toUpperCase());
    if (rest.some((g) => !["info", "debug", "trace"].includes(g))) names.push("other");
    series.push({ name: names.join(", ") || "INFO", values: sum(...rest), tone: "neutral" });
    if (some("warn")) series.push({ name: "WARN", values: sum("warn"), tone: "warn" });
    if (some("error")) series.push({ name: "ERROR", values: sum("error"), tone: "error" });
    fatal = sum("fatal");
  } else {
    series.push({ name: "No error", values: sum("ok"), tone: "neutral" });
    if (some("error")) series.push({ name: "Error", values: sum("error"), tone: "error" });
  }
  // A filter can leave only problems. Then there is no grey part to explain.
  if (series.length > 1 && series[0]!.values.every((v) => !v)) series.shift();
  const span = end - start;
  const label = (ms: number) => {
    const d = new Date(ms);
    return span > 2 * 86400 ? dateTime(d).slice(0, -3) : clock(d).slice(0, span <= 600 ? 8 : 5);
  };
  return (
    <div aria-busy={loading}>
      <VolumeChart
        title={signal === "logs" ? "Log volume by level" : "Spans by status"}
        times={times.map((t) => t * 1000)}
        series={series}
        markers={fatal.flatMap((n, index) => (n ? [{ index, label: "FATAL", count: n }] : []))}
        cursor={cursor}
        unit={signal}
        formatTime={label}
        onZoom={([a, b]) => zoomTo(a / 1000, b / 1000)}
        actions="Drag to zoom"
      />
    </div>
  );
}
