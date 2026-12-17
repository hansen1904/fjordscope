import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import type { Point } from "./api";
import { clock } from "./format";

const H = 130;
const PAD = { top: 10, right: 8, bottom: 20, left: 48 };

type Props = {
  title: string;
  points: Point[];
  step: number;
  range: [number, number];
  format: (v: number) => string;
  /** Called with the time range around the clicked point. */
  onPick: (start: number, end: number) => void;
};

/** A single-series line chart. Clicking a point narrows the page to that moment. */
export function Chart({ title, points, step, range, format, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const top = niceMax(Math.max(0, ...points.map((p) => p.v)));
  const x = (t: number) => PAD.left + ((t - range[0]) / (range[1] - range[0])) * (width - PAD.left - PAD.right);
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom);
  // Break the line where samples are missing instead of drawing across the gap.
  const path = points
    .map((p, i) => `${i === 0 || p.t - points[i - 1]!.t > step * 1.5 ? "M" : "L"}${x(p.t)},${y(p.v)}`)
    .join("");
  const active = at === null ? undefined : points[at];
  const last = points.at(-1);

  const nearest = (e: MouseEvent<SVGSVGElement>): number | null => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.t) - px) < Math.abs(x(points[best]!.t) - px)) best = i;
    });
    return points.length ? best : null;
  };
  const pick = (index: number | null) => {
    const p = index === null ? undefined : points[index];
    if (!p) return;
    const half = Math.max(60, step);
    onPick(p.t - half, p.t + half);
  };
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (d && points.length) {
      e.preventDefault();
      setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length) + d)));
    } else if (e.key === "Enter") pick(at);
  };

  return (
    <section className="card chart">
      <h3>
        {title} <strong>{last ? format(last.v) : "–"}</strong>
      </h3>
      <div ref={box} className="plot">
        {points.length === 0 ? (
          <p className="empty">No data in this time range</p>
        ) : (
          <svg
            width={width}
            height={H}
            tabIndex={0}
            role="group"
            aria-label={`${title} over time. Use the arrow keys to read values and Enter to zoom in.`}
            onPointerMove={(e) => setAt(nearest(e))}
            onPointerLeave={() => setAt(null)}
            onBlur={() => setAt(null)}
            onKeyDown={key}
            onClick={(e) => pick(nearest(e))}
          >
            {[0, top / 2, top].map((v) => (
              <g key={v}>
                <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
                <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
                  {v === 0 ? "0" : format(v)}
                </text>
              </g>
            ))}
            <text x={PAD.left} y={H - 4}>
              {clock(new Date(range[0] * 1000)).slice(0, 5)}
            </text>
            <text x={width - PAD.right} y={H - 4} textAnchor="end">
              {clock(new Date(range[1] * 1000)).slice(0, 5)}
            </text>
            <path className="line" d={path} />
            {points.length === 1 && <circle className="dot" cx={x(points[0]!.t)} cy={y(points[0]!.v)} r={4} />}
            {active && (
              <>
                <line className="cross" x1={x(active.t)} x2={x(active.t)} y1={PAD.top} y2={H - PAD.bottom} />
                <circle className="dot" cx={x(active.t)} cy={y(active.v)} r={4} />
              </>
            )}
          </svg>
        )}
        {active && (
          <div className="tip" role="status" style={{ left: Math.min(Math.max(x(active.t), 60), width - 60) }}>
            <strong>{format(active.v)}</strong> {clock(new Date(active.t * 1000))}
          </div>
        )}
      </div>
    </section>
  );
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 4, 5, 10].find((n) => n * mag >= v) ?? 10) * mag;
}
