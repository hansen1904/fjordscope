import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Histogram, Point } from "./api";
import { useBrush } from "./brush";
import { clock, count } from "./format";
import { useTime, zoomTo } from "./time";

const PAD = { top: 8, right: 8, bottom: 18, left: 46 };

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(120, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const hhmm = (t: number, span: number) => {
  const d = new Date(t * 1000);
  return span > 86400 ? d.toLocaleDateString([], { day: "numeric", month: "short" }) : clock(d).slice(0, span < 300 ? 8 : 5);
};

function TimeAxis({ width, height, range }: { width: number; height: number; range: [number, number] }) {
  const n = Math.max(1, Math.min(6, Math.floor(width / 110)));
  return Array.from({ length: n + 1 }, (_, i) => (
    <text
      key={i}
      x={PAD.left + (i / n) * (width - PAD.left - PAD.right)}
      y={height - 3}
      textAnchor={i === 0 ? "start" : i === n ? "end" : "middle"}
    >
      {hhmm(range[0] + (i / n) * (range[1] - range[0]), range[1] - range[0])}
    </text>
  ));
}

export type Line = { key: string; label: string; color: string; points: Point[] };
type LineProps = {
  title: ReactNode;
  label: string;
  lines: Line[];
  step: number;
  format: (v: number) => string;
  height?: number;
  /** Dims every other line. */
  highlight?: string | null;
};
const TIP_ROWS = 10;

/** Lines over time. Drag to zoom, or click to zoom in on one moment. */
export function LineChart({ title, label, lines, step, format, height: H = 130, highlight = null }: LineProps) {
  const { start, end } = useTime();
  const [box, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const inner = width - PAD.left - PAD.right;
  // Every line comes from one query, so they share their timestamps.
  const { times, low, top, values } = useMemo(() => {
    const all = lines.flatMap((l) => l.points);
    const lo = all.reduce((m, p) => Math.min(m, p.v), 0);
    return {
      times: [...new Set(all.map((p) => p.t))].sort((a, b) => a - b),
      top: niceMax(all.reduce((m, p) => Math.max(m, p.v), 0), lo < 0 ? 0 : 1),
      low: lo < 0 ? -niceMax(-lo) : 0,
      values: new Map(lines.map((l) => [l.key, new Map(l.points.map((p) => [p.t, p.v]))])),
    };
  }, [lines]);
  const x = (t: number) => PAD.left + (Math.min(Math.max(t - start, 0), end - start) / (end - start)) * inner;
  const y = (v: number) => H - PAD.bottom - ((v - low) / (top - low)) * (H - PAD.top - PAD.bottom);
  const toTime = (px: number) => start + (Math.min(Math.max(px - PAD.left, 0), inner) / inner) * (end - start);
  const nearest = (t: number) => {
    let best: number | null = null;
    times.forEach((v, i) => {
      if (best === null || Math.abs(v - t) < Math.abs(times[best]! - t)) best = i;
    });
    return best as number | null;
  };
  const pick = (i: number | null) => {
    const t = i === null ? undefined : times[i];
    if (t !== undefined) zoomTo(t - Math.max(60, step), t + Math.max(60, step));
  };
  const brush = useBrush(toTime, zoomTo, (t) => pick(nearest(t)));
  const active = at === null ? undefined : times[at];
  const readout =
    active === undefined
      ? []
      : lines
          .map((l) => ({ ...l, v: values.get(l.key)!.get(active) }))
          .filter((l): l is typeof l & { v: number } => l.v !== undefined)
          .sort((p, q) => q.v - p.v);
  const ticks = low < 0 ? (top > 0 ? [low, 0, top] : [low, 0]) : H > 200 ? [0, top / 4, top / 2, (top * 3) / 4, top] : [0, top / 2, top];
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (d && times.length) {
      e.preventDefault();
      setAt((i) => Math.min(times.length - 1, Math.max(0, (i ?? times.length) + d)));
    } else if (e.key === "Enter") pick(at);
  };
  return (
    <section className="card chart">
      <h3>{title}</h3>
      <div ref={box} className="plot" style={{ height: H }}>
        {times.length === 0 ? (
          <p className="empty">No data in this time range</p>
        ) : (
          <svg
            width={width}
            height={H}
            tabIndex={0}
            role="group"
            aria-label={`${label} over time. Use the arrow keys to read values and Enter to zoom in.`}
            {...brush.handlers}
            onPointerMove={(e) => setAt(nearest(toTime(brush.track(e))))}
            onPointerLeave={() => setAt(null)}
            onBlur={() => setAt(null)}
            onKeyDown={key}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
                <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
                  {v === 0 ? "0" : format(v)}
                </text>
              </g>
            ))}
            <TimeAxis width={width} height={H} range={[start, end]} />
            {lines.map((l) => (
              <g key={l.key} opacity={highlight && highlight !== l.key ? 0.15 : 1}>
                {segments(l.points, step).map((s) => {
                  const d = s.map((p, i) => `${i ? "L" : "M"}${x(p.t)},${y(p.v)}`).join("");
                  return (
                    <g key={s[0]!.t}>
                      {lines.length === 1 && (
                        <path d={`${d}L${x(s.at(-1)!.t)},${y(0)}L${x(s[0]!.t)},${y(0)}Z`} fill={l.color} opacity={0.12} />
                      )}
                      <path className="line" d={d} stroke={l.color} />
                      {s.length === 1 && <circle className="dot" cx={x(s[0]!.t)} cy={y(s[0]!.v)} r={4} fill={l.color} />}
                    </g>
                  );
                })}
              </g>
            ))}
            {active !== undefined && <line className="cross" x1={x(active)} x2={x(active)} y1={PAD.top} y2={H - PAD.bottom} />}
            {readout.map((l) => (
              <circle key={l.key} className="dot" cx={x(active!)} cy={y(l.v)} r={4} fill={l.color} />
            ))}
            <Selection drag={brush.drag} height={H} />
          </svg>
        )}
        {active !== undefined && readout.length > 0 && (
          <div className={`tip ${lines.length > 1 ? "col" : ""}`} role="status" style={tipPlace(x(active), width, lines.length > 1)}>
            {lines.length > 1 ? (
              <>
                <span>{clock(new Date(active * 1000))}</span>
                {readout.slice(0, TIP_ROWS).map((l) => (
                  <span key={l.key}>
                    <i className="stroke" style={{ background: l.color }} /> <strong>{format(l.v)}</strong> {l.label}
                  </span>
                ))}
                {readout.length > TIP_ROWS && <span>and {readout.length - TIP_ROWS} more</span>}
              </>
            ) : (
              <>
                <strong>{format(readout[0]!.v)}</strong> {clock(new Date(active * 1000))}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** Breaks a line where samples are missing, instead of drawing across the gap. */
function segments(points: Point[], step: number): Point[][] {
  const out: Point[][] = [];
  points.forEach((p, i) => {
    if (i === 0 || p.t - points[i - 1]!.t > step * 1.5) out.push([]);
    out.at(-1)!.push(p);
  });
  return out;
}

/** Wide tooltips sit beside the crosshair, so they never cover it. */
function tipPlace(x: number, width: number, beside: boolean) {
  if (!beside) return { left: clampTip(x, width) };
  return x > width / 2 ? { right: width - x + 12, transform: "none" } : { left: x + 12, transform: "none" };
}

const STACK = ["error", "warn", "info", "ok", "debug", ""];
const stackRank = (g: string) => (STACK.indexOf(g) + 7) % 7;
export const groupColor = (g: string) =>
  ({ error: "var(--critical)", warn: "var(--warning)", info: "var(--series-1)", ok: "var(--series-1)" })[g] ?? "var(--muted)";

/** Entries over time, stacked by level or status. Drag or click to zoom. */
export function VolumeChart({ data }: { data: Histogram }) {
  const H = 92;
  const { start, end } = useTime();
  const [box, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const inner = width - PAD.left - PAD.right;
  const { step, buckets } = data;
  const sum = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
  const top = niceMax(Math.max(0, ...buckets.map((b) => sum(b.counts))));
  const x = (t: number) => PAD.left + (Math.min(Math.max(t - start, 0), end - start) / (end - start)) * inner;
  const h = (v: number) => (v / top) * (H - PAD.top - PAD.bottom);
  const toTime = (px: number) => start + (Math.min(Math.max(px - PAD.left, 0), inner) / inner) * (end - start);
  const find = (t: number) => buckets.findIndex((b) => t >= b.t && t < b.t + step);
  const brush = useBrush(toTime, zoomTo, (t) => {
    const b = buckets[find(t)];
    if (b) zoomTo(b.t, b.t + step);
  });
  const groups = [...new Set(buckets.flatMap((b) => Object.keys(b.counts)))]
    .filter((g) => buckets.some((b) => b.counts[g]))
    .sort((a, b) => stackRank(a) - stackRank(b));
  const active = at === null ? undefined : buckets[at];
  return (
    <div className="volume">
      <div ref={box} className="plot" style={{ height: H }}>
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={`${count(data.total)} entries over time. Drag to zoom.`}
          {...brush.handlers}
          onPointerMove={(e) => {
            const i = find(toTime(brush.track(e)));
            setAt(i < 0 ? null : i);
          }}
          onPointerLeave={() => setAt(null)}
        >
          {[0, top].map((v) => (
            <g key={v}>
              <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={H - PAD.bottom - h(v)} y2={H - PAD.bottom - h(v)} />
              <text x={PAD.left - 6} y={H - PAD.bottom - h(v) + 4} textAnchor="end">
                {count(v)}
              </text>
            </g>
          ))}
          <TimeAxis width={width} height={H} range={[start, end]} />
          {buckets.map((b, i) => {
            let base = H - PAD.bottom;
            const w = Math.max(1, x(b.t + step) - x(b.t) - 2);
            return (
              <g key={b.t} opacity={at === null || at === i ? 1 : 0.55}>
                {groups.map((g) => {
                  const v = b.counts[g] ?? 0;
                  if (!v) return null;
                  const bar = Math.max(1, h(v));
                  base -= bar;
                  return <rect key={g} x={x(b.t) + 1} y={base} width={w} height={bar} fill={groupColor(g)} />;
                })}
              </g>
            );
          })}
          <Selection drag={brush.drag} height={H} />
        </svg>
        {active && (
          <div className="tip col" style={{ left: clampTip(x(active.t + step / 2), width) }}>
            <span>{clock(new Date(active.t * 1000))}</span>
            {groups.map((g) => (
              <span key={g}>
                <i style={{ background: groupColor(g) }} /> <strong>{count(active.counts[g] ?? 0)}</strong> {g || "no level"}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="legend">
        {groups.map((g) => (
          <span key={g}>
            <i style={{ background: groupColor(g) }} /> {g || "no level"}
          </span>
        ))}
      </div>
    </div>
  );
}

function Selection({ drag, height }: { drag: [number, number] | null; height: number }) {
  if (!drag) return null;
  return <rect className="brush" x={Math.min(...drag)} y={PAD.top} width={Math.abs(drag[1] - drag[0])} height={height - PAD.top - PAD.bottom} />;
}

const clampTip = (x: number, width: number) => Math.min(Math.max(x, 70), width - 70);

function niceMax(v: number, empty = 1): number {
  if (v <= 0) return empty;
  const mag = 10 ** Math.floor(Math.log10(v));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((n) => n * mag >= v) ?? 10) * mag;
}
