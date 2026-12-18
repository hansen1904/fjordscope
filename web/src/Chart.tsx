import { type KeyboardEvent, useEffect, useRef, useState } from "react";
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

type LineProps = { title: string; points: Point[]; step: number; format: (v: number) => string; color?: string };

/** A single-series chart. Drag to zoom, or click a point to zoom in on it. */
export function LineChart({ title, points, step, format, color = "var(--series-1)" }: LineProps) {
  const H = 130;
  const { start, end } = useTime();
  const [box, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const inner = width - PAD.left - PAD.right;
  const top = niceMax(Math.max(0, ...points.map((p) => p.v)));
  const x = (t: number) => PAD.left + (Math.min(Math.max(t - start, 0), end - start) / (end - start)) * inner;
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom);
  const toTime = (px: number) => start + (Math.min(Math.max(px - PAD.left, 0), inner) / inner) * (end - start);
  const nearest = (t: number) => {
    let best: number | null = null;
    points.forEach((p, i) => {
      if (best === null || Math.abs(p.t - t) < Math.abs(points[best]!.t - t)) best = i;
    });
    return best as number | null;
  };
  const pick = (i: number | null) => {
    const p = i === null ? undefined : points[i];
    if (p) zoomTo(p.t - Math.max(60, step), p.t + Math.max(60, step));
  };
  const brush = useBrush(toTime, zoomTo, (t) => pick(nearest(t)));
  // Break the line where samples are missing instead of drawing across the gap.
  const segments: Point[][] = [];
  points.forEach((p, i) => {
    if (i === 0 || p.t - points[i - 1]!.t > step * 1.5) segments.push([]);
    segments.at(-1)!.push(p);
  });
  const line = (s: Point[]) => s.map((p, i) => `${i ? "L" : "M"}${x(p.t)},${y(p.v)}`).join("");
  const active = at === null ? undefined : points[at];
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (d && points.length) {
      e.preventDefault();
      setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length) + d)));
    } else if (e.key === "Enter") pick(at);
  };
  return (
    <section className="card chart">
      <h3>{title}</h3>
      <div ref={box} className="plot" style={{ height: H }}>
        {points.length === 0 ? (
          <p className="empty">No data in this time range</p>
        ) : (
          <svg
            width={width}
            height={H}
            tabIndex={0}
            role="group"
            aria-label={`${title} over time. Use the arrow keys to read values and Enter to zoom in.`}
            {...brush.handlers}
            onPointerMove={(e) => setAt(nearest(toTime(brush.track(e))))}
            onPointerLeave={() => setAt(null)}
            onBlur={() => setAt(null)}
            onKeyDown={key}
          >
            {[0, top / 2, top].map((v) => (
              <g key={v}>
                <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
                <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
                  {v === 0 ? "0" : format(v)}
                </text>
              </g>
            ))}
            <TimeAxis width={width} height={H} range={[start, end]} />
            {segments.map((s) => (
              <g key={s[0]!.t}>
                <path d={`${line(s)}L${x(s.at(-1)!.t)},${y(0)}L${x(s[0]!.t)},${y(0)}Z`} fill={color} opacity={0.12} />
                <path className="line" d={line(s)} stroke={color} />
                {s.length === 1 && <circle className="dot" cx={x(s[0]!.t)} cy={y(s[0]!.v)} r={4} fill={color} />}
              </g>
            ))}
            {active && (
              <>
                <line className="cross" x1={x(active.t)} x2={x(active.t)} y1={PAD.top} y2={H - PAD.bottom} />
                <circle className="dot" cx={x(active.t)} cy={y(active.v)} r={4} fill={color} />
              </>
            )}
            <Selection drag={brush.drag} height={H} />
          </svg>
        )}
        {active && (
          <div className="tip" role="status" style={{ left: clampTip(x(active.t), width) }}>
            <strong>{format(active.v)}</strong> {clock(new Date(active.t * 1000))}
          </div>
        )}
      </div>
    </section>
  );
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

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((n) => n * mag >= v) ?? 10) * mag;
}
