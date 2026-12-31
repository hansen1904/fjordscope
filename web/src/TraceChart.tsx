import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Span } from "./api";
import { icons, SpanBar } from "./ds";
import { duration } from "./format";
import { useSlot } from "./names";
import { ancestors, compareToUsual, type Entry, flameRows, isGroup, startCollapsed, timeTicks, type Tree, treeRows } from "./trace";
import { Dot, icon } from "./ui";

export type Zoom = [number, number];
type Props = {
  tree: Tree;
  total: number;
  zoom: Zoom | null;
  onZoom: (z: Zoom) => void;
  selected?: Span;
  onSelect: (s: Span) => void;
  matches: Set<string> | null;
  usualOf: (s: Span) => number | undefined;
  folded?: string[];
  waits?: Map<string, { at: number; text: string }>;
  lengthLabel?: string;
};

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(80, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function useDragZoom(area: React.RefObject<HTMLDivElement | null>, [a, b]: Zoom, onZoom: (z: Zoom) => void) {
  const from = useRef<number | null>(null);
  const [drag, setDrag] = useState<Zoom | null>(null);
  const at = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const stop = () => {
    from.current = null;
    setDrag(null);
  };
  return {
    drag,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        const r = area.current!.getBoundingClientRect();
        if (e.button === 0 && e.clientX >= r.left) from.current = at(e);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (from.current === null) return;
        const x = at(e);
        if (!drag && Math.abs(x - from.current) * area.current!.clientWidth < 6) return;
        if (!drag) e.currentTarget.setPointerCapture(e.pointerId);
        setDrag([Math.min(from.current, x), Math.max(from.current, x)]);
      },
      onPointerUp: () => {
        if (drag && drag[1] - drag[0] > 0.002) onZoom([a + drag[0] * (b - a), a + drag[1] * (b - a)]);
        stop();
      },
      onPointerCancel: stop,
    },
  };
}

const axisLabel = (us: number) => (us === 0 ? "0" : duration(us));

function Marks({ range: [a, b], width, labels }: { range: Zoom; width: number; labels?: boolean }) {
  return timeTicks(a, b, Math.max(2, Math.floor(width / 110))).map((t) => {
    const left = ((t - a) / (b - a)) * 100;
    return labels ? (
      <span key={t} style={{ left: `${left}%`, transform: left < 4 ? "none" : left > 96 ? "translateX(-100%)" : undefined }}>
        {axisLabel(t)}
      </span>
    ) : (
      <i key={t} style={{ left: `${left}%` }} />
    );
  });
}

const errorKind = (e: Entry) => (e.spans[0]!.errorStart ? "origin" : e.spans[0]!.error ? "passed" : undefined);

function barProps(e: Entry, { selected, matches, onSelect }: Props, slot: (s: string) => number) {
  const span = e.spans[0]!;
  const hit = matches && e.spans.some((s) => matches.has(s.id));
  const busy = e.spans.reduce((n, s) => n + s.durationUs, 0);
  return {
    name: span.name,
    service: span.service,
    duration: isGroup(e) ? `${duration(busy)} total` : duration(span.durationUs),
    colorIndex: slot(span.service),
    error: errorKind(e) as "origin" | "passed" | undefined,
    count: isGroup(e) ? e.spans.length : undefined,
    selected: Boolean(selected && e.spans.includes(selected)),
    dimmed: Boolean(matches && !hit),
    highlighted: Boolean(hit),
    onSelect: () => onSelect(span),
  };
}

const ROW = 32;

export function FlameGraph(props: Props) {
  const { tree, total, zoom, onZoom } = props;
  const slot = useSlot();
  const [ref, width] = useWidth();
  const range: Zoom = zoom ?? [0, total];
  const [a, b] = range;
  const { drag, handlers } = useDragZoom(ref, range, onZoom);
  const px = width / (b - a);
  const parts = useMemo(() => {
    const split = (g: Entry) => ((g.endUs - g.startUs) * px) / g.spans.length > 24;
    return [tree.roots, tree.missing].map((entries) => flameRows(entries, split));
  }, [tree, px]);
  return (
    <div className="flame" {...handlers}>
      <div className="axis">
        <Marks range={range} width={width} labels />
      </div>
      <div ref={ref} className="flame-body">
        <div className="marks">
          <Marks range={range} width={width} />
        </div>
        {parts.map(
          (placed, part) =>
            placed.length > 0 && (
              <div key={part}>
                {part === 1 && <MissingParent count={placed.reduce((n, p) => n + p.entry.spans.length, 0)} />}
                <div className="flame-rows" style={{ height: (placed.reduce((m, p) => Math.max(m, p.row), 0) + 1) * ROW }}>
                  {placed.map(({ entry, row }) => {
                    if (entry.endUs < a || entry.startUs > b) return null;
                    const left = Math.max(0, (entry.startUs - a) * px);
                    const w = Math.max(3, Math.min(width, (entry.endUs - a) * px) - left);
                    return (
                      <div key={entry.id} className="flame-bar" style={{ left, width: w, top: row * ROW }}>
                        <SpanBar {...barProps(entry, props, slot)} content={w > 56 ? "label" : "none"} />
                      </div>
                    );
                  })}
                </div>
              </div>
            ),
        )}
        {drag && <div className="drag" style={{ left: `${drag[0] * 100}%`, width: `${(drag[1] - drag[0]) * 100}%` }} />}
      </div>
    </div>
  );
}

const MissingParent = ({ count }: { count: number }) => (
  <div className="missing">
    {icon(icons.Unlink, 12)} <b>Missing parent</b> · {count === 1 ? "1 span whose parent span is not stored" : `${count} spans whose parent span is not stored`}
  </div>
);

const ROW_LIMIT = 500;

export function Waterfall(props: Props) {
  const { tree, total, zoom, onZoom, selected, onSelect } = props;
  const all = useMemo(() => [...tree.roots, ...tree.missing], [tree]);
  const [collapsed, setCollapsed] = useState(() => (props.folded ? new Set(props.folded) : startCollapsed(all, tree.order.length)));
  const [limit, setLimit] = useState(ROW_LIMIT);
  const [ref, width] = useWidth();
  const body = useRef<HTMLDivElement>(null);
  const range: Zoom = zoom ?? [0, total];
  const { drag, handlers } = useDragZoom(ref, range, onZoom);
  const waits = [...(props.waits?.values() ?? [])].filter((w) => w.at > range[0] && w.at < range[1]);

  useEffect(() => {
    if (!selected) return;
    const open = ancestors(all, selected.id);
    setCollapsed((c) => (open.some((id) => c.has(id)) ? new Set([...c].filter((id) => !open.includes(id))) : c));
    requestAnimationFrame(() => body.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }));
  }, [selected, all]);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const roots = treeRows(tree.roots, collapsed);
  const missing = treeRows(tree.missing, collapsed);
  const shown = [...roots, ...missing].reduce((n, r) => n + (isGroup(r.entry) ? 0 : 1), 0);
  const row = (r: { entry: Entry; depth: number }) => (
    <WaterfallRow key={r.entry.id} {...r} open={!collapsed.has(r.entry.id)} onToggle={toggle} range={range} width={width} chart={props} onSelect={onSelect} />
  );
  const hidden = tree.order.length - shown;
  return (
    <div className="waterfall" role="tree" aria-label="Spans" {...handlers}>
      <div className="wf-row wf-head">
        <div className="wf-name">
          <b>Span</b> {hidden > 0 && <span className="muted">{hidden === 1 ? "1 span folded" : `${hidden} spans folded`}</span>}
        </div>
        <div ref={ref} className="axis">
          <Marks range={range} width={width} labels />
        </div>
        <span className="wf-num">{props.lengthLabel ?? "This trace"}</span>
        <span className="wf-num wf-usual">Usual</span>
        <span className="wf-num wf-usual">Difference</span>
      </div>
      <div ref={body} className="wf-body">
        <div className="marks wf-marks">
          <Marks range={range} width={width} />
          {waits.map((w) => (
            <b key={w.at} className="wf-wait-line" style={{ left: `${((w.at - range[0]) / (range[1] - range[0])) * 100}%` }} />
          ))}
          {drag && <div className="drag" style={{ left: `${drag[0] * 100}%`, width: `${(drag[1] - drag[0]) * 100}%` }} />}
        </div>
        {roots.slice(0, limit).map(row)}
        {tree.missing.length > 0 && <MissingParent count={tree.missing.reduce((n, e) => n + e.size, 0)} />}
        {missing.slice(0, limit).map(row)}
        {Math.max(roots.length, missing.length) > limit && (
          <button className="more" onClick={() => setLimit(limit * 4)}>
            Show more spans
          </button>
        )}
      </div>
    </div>
  );
}

type RowProps = {
  entry: Entry;
  depth: number;
  open: boolean;
  onToggle: (id: string) => void;
  range: Zoom;
  width: number;
  chart: Props;
  onSelect: (s: Span) => void;
};

function WaterfallRow({ entry, depth, open, onToggle, range: [a, b], width, chart, onSelect }: RowProps) {
  const slot = useSlot();
  const span = entry.spans[0]!;
  const props = barProps(entry, chart, slot);
  const group = isGroup(entry);
  const px = width / (b - a);
  const left = Math.min(width, Math.max(0, (entry.startUs - a) * px));
  const w = Math.max(3, Math.min(width, (entry.endUs - a) * px) - left);
  const visible = entry.endUs >= a && entry.startUs <= b;
  const usual = chart.usualOf(span);
  const wait = chart.waits?.get(entry.id);
  const own = entry.spans.reduce((n, s) => n + s.durationUs, 0) / entry.spans.length;
  const difference = usual === undefined ? undefined : compareToUsual(own, usual);
  const usualWidth = usual === undefined ? 0 : Math.max(2, Math.min(width, (entry.startUs + usual - a) * px) - left);
  return (
    <div
      className={`wf-row ${props.dimmed ? "is-dimmed" : ""}`}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={entry.children.length ? open : undefined}
      aria-selected={props.selected && !(group && open)}
      onClick={() => onSelect(span)}
    >
      <div className="wf-name" style={{ paddingLeft: `calc(8px + ${Math.min(depth, 14)} * var(--wf-indent, 14px))` }}>
        {entry.children.length > 0 ? (
          <button
            className="fold"
            aria-label={open ? "Fold" : "Unfold"}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(entry.id);
            }}
          >
            {icon(open ? icons.ChevronDown : icons.ChevronRight, 12)}
          </button>
        ) : (
          <span className="fold" />
        )}
        <Dot service={span.service} />
        <span className="wf-op">
          {span.name}
          {group && ` × ${entry.spans.length}`}
        </span>
        <span className="muted">{!open && !group ? `· ${entry.size - 1} more` : span.service}</span>
      </div>
      <div className="wf-track">
        {visible && (
          <div className="wf-bar" style={{ left, width: w }}>
            <SpanBar {...props} selected={props.selected && !(group && open)} height={14} tabIndex={-1} content="none" />
          </div>
        )}
        {visible && wait && (
          <span className="wf-wait" style={left > wait.text.length * 6 + 8 ? { right: width - left + 6 } : { left: left + w + 6 }}>
            {wait.text}
          </span>
        )}
        {visible && !group && usual !== undefined && entry.startUs + usual >= a && <i className="wf-usual-bar" style={{ left, width: usualWidth }} />}
      </div>
      <span className={`wf-num ${props.error === "origin" ? "bad" : ""}`}>
        {props.error && <span className={props.error === "origin" ? "bad" : "muted"}>{icon(icons.CircleX, 12)}</span>} {duration(entry.spans.reduce((n, s) => n + s.durationUs, 0))}
      </span>
      <span className="wf-num wf-usual muted">{usual === undefined ? "–" : group ? `${entry.spans.length} × ${duration(usual)}` : duration(usual)}</span>
      <span className={`wf-num wf-usual ${difference?.slow ? "is-slow" : "muted"}`}>{difference?.text ?? "–"}</span>
    </div>
  );
}
