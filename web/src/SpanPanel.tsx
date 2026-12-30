import { useMemo, useState } from "react";
import type { Span, SpanRow, Trace } from "./api";
import { AttributeList, Button, icons, SidePanel, StatusBadge } from "./ds";
import { clock, duration } from "./format";
import { CopyRowLink, type PanelProps, StepButtons } from "./LogPanel";
import { href } from "./route";
import { SpanDetails, SpanMeta } from "./Span";
import { buildTree } from "./trace";
import { Waterfall, type Zoom } from "./TraceChart";
import { useTrace } from "./TracePage";
import { Dot, icon, LinkButton, Notice } from "./ui";

/** The details of a span in the Traces explorer. The rest of its trace is loaded for context. */
export function SpanPanel({ row, width, onWidth, onClose, onStep, onFilter }: PanelProps & { row: SpanRow }) {
  const { data, error, waiting } = useTrace(row.traceId);
  const [picked, setPicked] = useState(row.spanId);
  const span = data?.trace.spans.find((s) => s.id === picked);
  const group = (prefix: string) =>
    Object.entries(row.fields)
      .filter(([k]) => k.startsWith(prefix))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, value]) => ({ key: k.slice(prefix.length), value }));
  const open = (
    <LinkButton size="md" icon={icon(icons.Waypoints)} href={href(["trace", row.traceId], { span: picked })}>
      Open full trace <span className="mono muted">{row.traceId.slice(0, 8)}</span>
    </LinkButton>
  );
  return (
    <SidePanel
      open
      onOpenChange={(o) => !o && onClose()}
      autoFocus={false}
      resizable
      width={width}
      onWidthChange={onWidth}
      meta={
        span ? (
          <SpanMeta span={span} environment={row.environment} />
        ) : (
          <>
            {row.error && <StatusBadge tone="error">Error</StatusBadge>}
            <span className="mono">{clock(new Date(row.time), true)}</span>
            <Dot service={row.service} />
            <span>{[`${row.service} ${row.version}`.trim(), row.environment].filter(Boolean).join(" · ")}</span>
          </>
        )
      }
      title={span?.name ?? row.name}
      actions={
        <>
          <StepButtons onStep={onStep} what="span" />
          <CopyRowLink time={row.time} />
        </>
      }
    >
      {data && span ? (
        <SpanDetails trace={data.trace} logs={data.logs} span={span} onSelect={(s) => setPicked(s.id)}>
          {open}
          <WholeTrace trace={data.trace} span={span} onSelect={(s) => setPicked(s.id)} />
        </SpanDetails>
      ) : (
        <div className="details">
          <div className="details-top">
            {!error && open}
            <p>
              <b>{duration(row.durationUs)}</b>
            </p>
            {(error || waiting) && (
              <Notice tone="info">{error ?? "The rest of this trace is not searchable yet. New traces take about 30 seconds."}</Notice>
            )}
          </div>
          <AttributeList
            groups={[
              { title: "Span attributes", jsonKey: "span_attr", attributes: group("span_attr:") },
              { title: "Resource", jsonKey: "resource_attr", attributes: group("resource_attr:") },
            ]}
            onFilter={(key, value, exclude, prefix) => onFilter(`${prefix}:${key}`, value, exclude)}
          />
        </div>
      )}
    </SidePanel>
  );
}

function WholeTrace({ trace, span, onSelect }: { trace: Trace; span: Span; onSelect: (s: Span) => void }) {
  const tree = useMemo(() => buildTree(trace.spans), [trace]);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const services = new Set(trace.spans.map((s) => s.service)).size;
  return (
    <section className="whole-trace" aria-label="Whole trace">
      <p>
        <b>Whole trace</b>
        <span className="muted">
          {trace.spanCount} {trace.spanCount === 1 ? "span" : "spans"} · {services} {services === 1 ? "service" : "services"} · {duration(trace.durationUs)}
        </span>
        {zoom && (
          <Button size="sm" className="end" onClick={() => setZoom(null)}>
            Reset zoom
          </Button>
        )}
      </p>
      <Waterfall tree={tree} total={Math.max(1, trace.durationUs)} zoom={zoom} onZoom={setZoom} selected={span} onSelect={onSelect} matches={null} />
    </section>
  );
}
