import { useState } from "react";
import type { Log } from "./api";
import { clock } from "./format";
import { href } from "./route";

const ICON: Record<string, string> = { error: "✕", warn: "▲" };

export function Logs({ logs, showService, linkTraces }: { logs: Log[]; showService?: boolean; linkTraces?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="logs">
      {logs.map((l, i) => {
        const key = `${l.time}-${l.spanId}-${i}`;
        return (
          <li key={key}>
            <button className="log" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
              <time>{clock(new Date(l.time), true)}</time>
              <span className={`level ${l.level}`}>
                {ICON[l.level]} {l.level || "–"}
              </span>
              {showService && <span className="svc">{l.service}</span>}
              <span className="msg">{l.message}</span>
              {l.approximate && (
                <span className="badge" title="This entry has no trace ID. It was matched on service and time.">
                  approximate
                </span>
              )}
            </button>
            {open === key && (
              <div className="fields">
                {linkTraces && l.traceId && <a href={href(["traces", l.traceId])}>Open trace</a>}
                <Fields fields={l.fields} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Fields({ fields }: { fields: Record<string, string> }) {
  return (
    <dl>
      {Object.entries(fields)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}
