import { type Edge, useApi } from "./api";
import { count, health, percent, rate } from "./format";
import { slotColor, useSlot } from "./names";
import { href } from "./route";
import { useServices } from "./Services";
import { useTime } from "./time";
import { Notice, Page, PROBLEM } from "./ui";

const NODE = { w: 170, h: 52, gapX: 90, gapY: 24 };

/** Places each service one column to the right of its furthest caller. */
export function columns(edges: Edge[]): Map<string, number> {
  const col = new Map<string, number>();
  for (const e of edges) col.set(e.parent, 0).set(e.child, 0);
  // The limit stops services that call each other from moving right forever.
  for (let i = 0; i < col.size; i++) {
    let moved = false;
    for (const e of edges) {
      const next = col.get(e.parent)! + 1;
      if (e.parent !== e.child && next > col.get(e.child)! && next < col.size) {
        col.set(e.child, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return col;
}

export const ServiceMap = () => (
  <Page env title="Service Map">
    <MapView />
  </Page>
);

function MapView() {
  const slot = useSlot();
  const time = useTime();
  const { data, error } = useApi<{ edges: Edge[] }>(`/api/map?${time.query}`);
  const services = Map.groupBy(useServices().data?.services ?? [], (s) => s.name);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return null;
  if (!data.edges.length)
    return (
      <p className="empty center">
        No calls between services found. The map needs VictoriaTraces to run with <code>-servicegraph.enableTask=true</code>, and takes about a minute to
        fill in.
      </p>
    );
  const place = new Map<string, { x: number; y: number }>();
  const used = new Map<number, number>();
  for (const [name, c] of [...columns(data.edges)].sort(([a], [b]) => a.localeCompare(b))) {
    const row = used.get(c) ?? 0;
    used.set(c, row + 1);
    place.set(name, { x: 20 + c * (NODE.w + NODE.gapX), y: 20 + row * (NODE.h + NODE.gapY) });
  }
  const width = Math.max(...[...place.values()].map((p) => p.x)) + NODE.w + 20;
  const height = Math.max(...[...place.values()].map((p) => p.y)) + NODE.h + 20;
  return (
    <>
      <div className="card scroll map-card">
        <svg className="map" width={width} height={height} role="group" aria-label="Service map">
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 8 4 0 8z" />
            </marker>
          </defs>
          {data.edges
            .filter((e) => e.parent !== e.child)
            .map((e) => {
              const a = place.get(e.parent)!;
              const b = place.get(e.child)!;
              const [x1, y1, x2, y2] = [a.x + NODE.w, a.y + NODE.h / 2, b.x - 2, b.y + NODE.h / 2];
              const mid = (x1 + x2) / 2;
              return (
                <g key={`${e.parent}>${e.child}`}>
                  <path className="edge" d={`M${x1},${y1}C${mid},${y1} ${mid},${y2} ${x2},${y2}`} markerEnd="url(#arrow)" />
                  <text x={mid} y={(y1 + y2) / 2 - 6} textAnchor="middle">
                    {count(e.callCount)}
                  </text>
                </g>
              );
            })}
          {[...place].map(([name, p]) => {
            // The worst environment decides when several are shown.
            const s = services.get(name)?.toSorted((a, b) => (b.errorRatio ?? 0) - (a.errorRatio ?? 0))[0];
            const state = health(s?.errorRatio ?? null);
            const numbers = s?.rate == null ? "no metrics" : `${rate(s.rate)} · ${percent(s.errorRatio ?? 0)} errors`;
            return (
              <a key={name} href={href(["services", name])}>
                {name.length > 20 && <title>{`${name} ${numbers}`}</title>}
                <rect className={PROBLEM[state] ?? ""} x={p.x} y={p.y} width={NODE.w} height={NODE.h} rx={4} />
                <rect className="edge-color" x={p.x} y={p.y} width={4} height={NODE.h} rx={2} style={{ fill: slotColor(slot(name)) }} />
                <text className="title" x={p.x + 12} y={p.y + 22}>
                  {state === "critical" ? "✕ " : state === "warning" && "▲ "}
                  {name.length > 20 ? `${name.slice(0, 19)}…` : name}
                </text>{" "}
                <text x={p.x + 12} y={p.y + 40}>
                  {numbers}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
      <p className="muted hint">
        Arrows show calls from one service to another, with the number of calls in all environments. The database does not keep them apart.
      </p>
    </>
  );
}
