import { type ReactNode, useMemo, useState } from "react";
import type { Log, Span, SpanEvent, Trace } from "./api";
import {
  ApproximateLabel,
  AttributeList,
  Button,
  icons,
  Input,
  SegmentedControl,
  SpanBar,
  StackTrace,
  StatusBadge,
  Tab,
  TabList,
  TabPanel,
  Tabs,
} from "./ds";
import { clock, duration } from "./format";
import { useSlot } from "./names";
import { href } from "./route";
import { around } from "./time";
import { peerOf } from "./trace";
import { Dot, icon, LevelBadge, LinkButton, Notice, ServiceName } from "./ui";

const KINDS: Record<string, string> = {
  server: "incoming request",
  client: "outgoing call",
  producer: "message sent",
  consumer: "message received",
  internal: "internal work",
};

export function SpanMeta({ span, environment }: { span: Span; environment: string }) {
  const version = span.resource["service.version"] ?? "";
  return (
    <>
      <Dot service={span.service} />
      <span>{[`${span.service} ${version}`.trim(), environment, KINDS[span.kind]].filter(Boolean).join(" · ")}</span>
    </>
  );
}

const list = (o: Record<string, string>) =>
  Object.entries(o)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value }));

/** The exception fields shared by span events and logs. */
export function Exception({ from, fallback }: { from: Record<string, string>; fallback?: string }) {
  const type = from["exception.type"] ?? "";
  const message = from["exception.message"] ?? "";
  const stack = from["exception.stacktrace"] ?? "";
  if (!type && !message && !stack) return null;
  return stack ? (
    <StackTrace type={type || "Exception"} message={message} stacktrace={stack} />
  ) : (
    <Notice tone="error">
      <b className="mono">{type || "Exception"}</b> {message || fallback}
    </Notice>
  );
}

type Props = { trace: Trace; logs: Log[]; span: Span; onSelect: (s: Span) => void; children?: ReactNode; tab?: string; onTab?: (t: string) => void };

export function SpanDetails({ trace, logs, span, onSelect, children, tab, onTab }: Props) {
  const entries = useMemo(() => timeline(logs, trace.spans), [logs, trace]);
  const mine = entries.filter((e) => belongsTo(e, span));
  const start = Date.parse(trace.start);
  const times = around(start, start + trace.durationUs / 1000);
  const origin = useMemo(() => errorOrigin(trace.spans, span), [trace, span]);
  const exceptions = span.events.filter((e) => e.name === "exception");
  const facts: [string, ReactNode][] = [
    ["Start", clock(new Date(span.start), true)],
    ["Duration", <b key="d">{duration(span.durationUs)}</b>],
    ["Share of trace", `${((span.durationUs / Math.max(1, trace.durationUs)) * 100).toFixed(1)}%`],
    [span.kind === "consumer" ? "Receives from" : "Calls", peerOf(span) || span.attributes["messaging.destination.name"] || "–"],
    ["Span status", span.status],
    ["Span ID", span.id],
  ];
  const similar = { f: [`service=${span.service}`, `name=${span.name}`], ...times, env: trace.environment || [] };
  return (
    <div className="details">
      <div className="details-top">
        {children}
        {span.error && (
          <p className="why">
            <StatusBadge tone={span.errorStart ? "error" : "neutral"}>Error</StatusBadge>
            {span.errorStart ? (
              <b className="bad">Error started here{span.statusMessage && `: ${span.statusMessage}`}</b>
            ) : (
              origin && (
                <span>
                  Passed on from{" "}
                  <button className="link" onClick={() => onSelect(origin)}>
                    {origin.service} {origin.name}
                  </button>
                </span>
              )
            )}
          </p>
        )}
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className={k === "Span status" ? "" : "mono"}>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="buttons">
          <LinkButton icon={<Dot service={span.service} />} href={href(["services", span.service], { ...times, env: trace.environment || [] })}>
            {span.service} service
          </LinkButton>
          <LinkButton icon={icon(icons.Waypoints)} href={href(["traces"], similar)}>
            Similar spans
          </LinkButton>
        </div>
        {span.links.length > 0 && (
          <div className="links">
            <p>
              {icon(icons.Link2)} <b>Links to</b> <span className="muted">stored on this span</span>
            </p>
            {span.links.map((l) => (
              <p key={l.traceId + l.spanId}>
                <a className="mono" href={href(["trace", l.traceId || trace.id], { span: l.spanId })}>
                  trace {(l.traceId || trace.id).slice(0, 8)}
                </a>{" "}
                <span className="muted">span {l.spanId}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <Tabs value={tab} defaultValue="info" onValueChange={onTab}>
        <TabList aria-label="Span details">
          <Tab value="info">Info</Tab>
          <Tab value="logs" count={mine.length}>
            Logs &amp; events
          </Tab>
        </TabList>
        <TabPanel value="info">
          {exceptions.map((e) => (
            <Exception key={e.time} from={e.attributes} />
          ))}
          <AttributeList
            key={span.id}
            groups={[
              { title: "Span attributes", jsonKey: "attributes", attributes: list(span.attributes) },
              { title: "Resource", jsonKey: "resource", attributes: list(span.resource) },
            ]}
            onFilter={(key, value, exclude, group) => {
              const field = `${exclude ? "-" : ""}${group === "resource" ? "resource_attr" : "span_attr"}:${key}=${value}`;
              location.hash = href(["traces"], { ...times, f: field });
            }}
          />
        </TabPanel>
        <TabPanel value="logs">
          <Timeline entries={entries} mine={mine} />
        </TabPanel>
      </Tabs>
    </div>
  );
}

/** Follows failed children down to the span where an error came from. */
export function errorOrigin(spans: Span[], from: Span): Span | undefined {
  let at = from;
  for (let i = 0; i < spans.length && !at.errorStart; i++) {
    const next = spans.find((s) => s.parentId === at.id && s.error);
    if (!next) return undefined;
    at = next;
  }
  return at.errorStart ? at : undefined;
}

type Entry = { time: string; service: string; span?: Span; log?: Log; event?: SpanEvent };

function timeline(logs: Log[], spans: Span[]): Entry[] {
  const out: Entry[] = logs.map((log) => ({ time: log.time, service: log.service, log }));
  for (const span of spans) for (const event of span.events) out.push({ time: event.time, service: span.service, span, event });
  return out.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

/** Logs without a span ID belong to a span when its service wrote them while it ran. */
function belongsTo(e: Entry, span: Span): boolean {
  if (e.event) return e.span === span;
  if (e.log!.spanId) return e.log!.spanId === span.id;
  const t = Date.parse(e.time);
  const start = Date.parse(span.start);
  return e.service === span.service && t >= Math.floor(start) && t <= Math.ceil(start + span.durationUs / 1000);
}

function Timeline({ entries, mine }: { entries: Entry[]; mine: Entry[] }) {
  const [scope, setScope] = useState("span");
  const [find, setFind] = useState("");
  const words = find.toLowerCase();
  const text = (e: Entry) => `${e.log?.message ?? ""} ${e.event?.name ?? ""} ${JSON.stringify(e.log?.fields ?? e.event?.attributes)}`.toLowerCase();
  const shown = (scope === "span" ? mine : entries).filter((e) => !words || text(e).includes(words));
  const approximate = shown.filter((e) => e.log?.approximate).length;
  return (
    <div className="timeline">
      <div className="timeline-bar">
        <SegmentedControl
          size="sm"
          aria-label="Which logs"
          value={scope}
          onValueChange={setScope}
          options={[
            { value: "span", label: "This span", count: mine.length },
            { value: "trace", label: "Whole trace", count: entries.length },
          ]}
        />
        <Input size="sm" icon={icon(icons.Search, 12)} placeholder="Filter these logs" aria-label="Filter these logs" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {approximate > 0 && (
        <p className="muted hint">
          {approximate} marked ≈ approx. {approximate === 1 ? "has no trace ID and was" : "have no trace ID and were"} matched by service and time.
        </p>
      )}
      {shown.map((e, i) => (
        <TimelineRow key={`${e.time}-${i}`} entry={e} />
      ))}
      {!shown.length && (
        <p className="empty">
          {find ? "Nothing matches." : scope === "span" ? "This span has no logs or events." : "This trace has no logs or events."}
          {!find && scope === "span" && entries.length > 0 && (
            <Button size="sm" onClick={() => setScope("trace")}>
              Show the whole trace
            </Button>
          )}
        </p>
      )}
    </div>
  );
}

function TimelineRow({ entry: { time, service, log, event } }: { entry: Entry }) {
  const attributes = log?.fields ?? event!.attributes;
  const summary = log
    ? log.message
    : event!.attributes["exception.message"] ||
      Object.entries(event!.attributes)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
  return (
    <details className="entry">
      <summary>
        <span className="mono muted">{clock(new Date(time), true)}</span>
        {log ? <LevelBadge level={log.level} /> : <span className="event">{icon(icons.Diamond, 11)} event</span>}
        {event && <b className="mono">{event.name}</b>}
        <ServiceName name={service} />
        {log?.approximate && <ApproximateLabel />}
        <span className="entry-text mono">{summary}</span>
      </summary>
      <AttributeList groups={[{ title: log ? "Log attributes" : "Event attributes", jsonKey: "attributes", attributes: list(attributes) }]} />
    </details>
  );
}

/** The calls made by a span, on its own time scale. */
export function ChildSpans({ trace, span, onSelect }: { trace: Trace; span: Span; onSelect: (s: Span) => void }) {
  const slot = useSlot();
  const children = trace.spans.filter((s) => s.parentId === span.id);
  if (!children.length) return null;
  const most = 8;
  const total = Math.max(1, span.durationUs);
  return (
    <div className="children">
      <p>
        <b>Child spans</b> <span className="muted">{children.length > most ? `first ${most} of ${children.length}` : children.length}</span>
      </p>
      {children.slice(0, most).map((c) => {
        const left = Math.min(98, Math.max(0, ((c.offsetUs - span.offsetUs) / total) * 100));
        const width = Math.min(100 - left, Math.max(1, (c.durationUs / total) * 100));
        return (
          <div key={c.id} className="child">
            <div style={{ left: `${left}%`, width: `${width}%` }}>
              <SpanBar
                name={c.name}
                service={c.service}
                duration={duration(c.durationUs)}
                colorIndex={slot(c.service)}
                error={c.errorStart ? "origin" : c.error ? "passed" : undefined}
                content={width > 45 ? "label" : "none"}
                onSelect={() => onSelect(c)}
              />
            </div>
            {width <= 45 && (
              <span className="child-text" style={left + width < 50 ? { left: `calc(${left + width}% + 6px)` } : { right: `calc(${100 - left}% + 6px)` }}>
                {c.name} <span className="muted">{duration(c.durationUs)}</span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
