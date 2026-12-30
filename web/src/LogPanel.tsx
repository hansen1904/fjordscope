import { type Config, type Log, useApi } from "./api";
import { AttributeList, Button, ENV_NOT_SET, icons, type PanelWidth, SidePanel, Tab, TabList, TabPanel, Tabs } from "./ds";
import { clock, dateTime, duration } from "./format";
import { href, setParams } from "./route";
import { Exception } from "./Span";
import { around, useTime } from "./time";
import { useTrace } from "./TracePage";
import { CopyButton, Dot, icon, LevelBadge, LinkButton, Notice } from "./ui";

export type PanelProps = {
  width: PanelWidth;
  onWidth: (w: number) => void;
  onClose: () => void;
  onStep: (d: 1 | -1) => void;
  onFilter: (field: string, value: string, exclude: boolean) => void;
};

export function StepButtons({ onStep, what }: { onStep: (d: 1 | -1) => void; what: string }) {
  return (
    <>
      <Button variant="ghost" iconOnly icon={icon(icons.ChevronUp)} title={`Previous ${what} (K)`} onClick={() => onStep(-1)}>
        Previous {what}
      </Button>
      <Button variant="ghost" iconOnly icon={icon(icons.ChevronDown)} title={`Next ${what} (J)`} onClick={() => onStep(1)}>
        Next {what}
      </Button>
    </>
  );
}

/** A link that still finds the row later, by ending the time range just after it. */
export function CopyRowLink({ time }: { time: string }) {
  const { start } = useTime();
  const text = () => {
    const [path, query = ""] = location.hash.split("?");
    const q = new URLSearchParams(query);
    for (const k of ["range", "live"]) q.delete(k);
    const end = Math.ceil(Date.parse(time) / 1000) + 1;
    q.set("from", String(Math.min(start, end - 60)));
    q.set("to", String(end));
    return `${location.href.split("#")[0]}${path}?${q}`;
  };
  return <CopyButton kind="share" label="Copy link" text={text} />;
}

/** Fields with long names for things that run the code, most specific first. */
const PLACES: [string, string][] = [
  ["k8s.pod.name", "pod"],
  ["container.id", "container"],
  ["host.name", "host"],
  ["service.instance.id", "instance"],
];
const LONG = 280;

export function LogPanel({ log, config, width, onWidth, onClose, onStep, onFilter }: PanelProps & { log: Log; config: Config }) {
  const place = PLACES.find(([k]) => log.fields[k]) ?? ["service", "service"];
  const entries = Object.entries(log.fields)
    .filter(([k]) => k !== "exception.stacktrace")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value }));
  const [resource, own] = [entries.filter((e) => log.resource.includes(e.key)), entries.filter((e) => !log.resource.includes(e.key))];
  const traceKey = own.find((e) => e.value === log.traceId && log.traceId)?.key;
  const long = log.message.length > LONG;
  return (
    <SidePanel
      open
      onOpenChange={(o) => !o && onClose()}
      autoFocus={false}
      resizable
      width={width}
      onWidthChange={onWidth}
      meta={
        <>
          <LevelBadge level={log.level} />
          <span className="mono">{dateTime(new Date(log.time), true)}</span>
          <span className="break" />
          <Dot service={log.service} />
          <span>{[`${log.service || "unknown service"} ${log.version}`.trim(), log.environment].filter(Boolean).join(" · ")}</span>
        </>
      }
      title={long ? `${log.message.slice(0, LONG)}…` : log.message || "Log without a message"}
      actions={
        <>
          <StepButtons onStep={onStep} what="log" />
          <CopyRowLink time={log.time} />
        </>
      }
    >
      <div className="details">
        <div className="details-top">
          {long && <pre className="message">{log.message}</pre>}
          {log.traceId && config.traces ? (
            <TraceCard log={log} />
          ) : (
            <Notice tone="info">
              This log has no trace ID, so it can't be linked to a trace. Context shows other logs from the same {place[1]}.
            </Notice>
          )}
          <Exception from={log.fields} />
        </div>
        <Tabs defaultValue="attributes">
          <TabList aria-label="Log details">
            <Tab value="attributes" count={entries.length}>
              Attributes
            </Tab>
            <Tab value="context">Context</Tab>
          </TabList>
          <TabPanel value="attributes">
            <AttributeList
              groups={[
                { title: "Log attributes", jsonKey: "attributes", attributes: own },
                { title: "Resource", jsonKey: "resource", attributes: resource },
              ].filter((g) => g.attributes.length)}
              onFilter={onFilter}
              onOpen={traceKey && config.traces ? { [traceKey]: () => (location.hash = href(["trace", log.traceId], { span: log.spanId })) } : undefined}
            />
          </TabPanel>
          <TabPanel value="context">
            <Context log={log} field={place[0]!} label={place[1]!} />
          </TabPanel>
        </Tabs>
      </div>
    </SidePanel>
  );
}

function TraceCard({ log }: { log: Log }) {
  const { data, error, waiting } = useTrace(log.traceId);
  return (
    <div className="trace-card">
      {icon(icons.Waypoints, 16)}
      <div>
        <p>
          <b>Trace {log.traceId.slice(0, 8)}</b>
          {data && ` · ${data.trace.name} · ${duration(data.trace.durationUs)}`}
        </p>
        <p className="muted">
          {error
            ? "This trace is not stored. It may have been left out by sampling."
            : waiting
              ? "Not searchable yet. New traces take about 30 seconds."
              : log.spanId
                ? "Linked by trace ID and span ID"
                : "Linked by trace ID"}
        </p>
      </div>
      {!error && (
        <LinkButton size="md" href={href(["trace", log.traceId], log.spanId ? { span: log.spanId } : {})}>
          Open trace
        </LinkButton>
      )}
    </div>
  );
}

function Context({ log, field, label }: { log: Log; field: string; label: string }) {
  // Only the entry's own environment: prod and staging are never neighbours.
  const env = log.environment || ENV_NOT_SET;
  const q = new URLSearchParams({ time: log.time, env, f: `${field}=${field === "service" ? log.service : log.fields[field]}` });
  const { data, error } = useApi<{ logs: Log[] }>(`/api/logs/context?${q}`);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="empty">Loading…</p>;
  const here = data.logs.findIndex((l) => l.time === log.time && l.message === log.message);
  return (
    <div className="timeline">
      <p className="muted hint">Logs from the same {label} just before and after this one.</p>
      {data.logs.map((l, i) => (
        <button
          key={i}
          className="context-row"
          aria-current={i === here}
          onClick={() => {
            const t = Date.parse(l.time);
            setParams({ ...around(t), env, to: String(Math.ceil(t / 1000) + 1), live: null, q: null, f: `${field}=${field === "service" ? l.service : l.fields[field]}`, sel: `${l.time}~${l.spanId}` });
          }}
        >
          <span className="mono muted">{clock(new Date(l.time), true)}</span>
          <LevelBadge level={l.level} />
          <span className="mono context-text">{l.message}</span>
        </button>
      ))}
    </div>
  );
}
