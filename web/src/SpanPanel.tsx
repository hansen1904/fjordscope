import { useState } from "react";
import type { SpanRow } from "./api";
import { AttributeList, icons, SidePanel, StatusBadge } from "./ds";
import { clock, duration } from "./format";
import { CopyRowLink, type PanelProps, StepButtons } from "./LogPanel";
import { href } from "./route";
import { ChildSpans, SpanDetails, SpanMeta } from "./Span";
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
          <ChildSpans trace={data.trace} span={span} onSelect={(s) => setPicked(s.id)} />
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
