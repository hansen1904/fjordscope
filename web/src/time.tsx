import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { clock, dateTime } from "./format";
import { setParams, useRoute } from "./route";

const RANGES = [
  ["900", "15m", "Past 15 Minutes"],
  ["3600", "1h", "Past 1 Hour"],
  ["14400", "4h", "Past 4 Hours"],
  ["86400", "1d", "Past 1 Day"],
  ["604800", "1w", "Past 1 Week"],
] as const;
const DEFAULT = "900";
const LIVE_MS = 5000;

type TimeRange = { start: number; end: number; query: string; fixed: boolean; live: boolean; refresh: () => void };
const Ctx = createContext<TimeRange | null>(null);
export const useTime = () => useContext(Ctx)!;

export function zoomTo(start: number, end: number) {
  const mid = (start + end) / 2;
  const half = Math.max(5, (end - start) / 2);
  setParams({ from: String(Math.floor(mid - half)), to: String(Math.ceil(mid + half)), live: null });
}

export function TimeProvider({ children }: { children: ReactNode }) {
  const { params } = useRoute();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  const fixed = from > 0 && to > from;
  const span = RANGES.find(([v]) => v === params.get("range"))?.[0] ?? DEFAULT;
  const live = !fixed && params.get("live") === "1";
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => {
      if (!document.hidden) setNow(Math.floor(Date.now() / 1000));
    }, LIVE_MS);
    return () => clearInterval(t);
  }, [live]);
  const value = useMemo(() => {
    const start = fixed ? from : now - Number(span);
    const end = fixed ? to : now;
    return { start, end, query: `start=${start}&end=${end}`, fixed, live, refresh: () => setNow(Math.floor(Date.now() / 1000)) };
  }, [fixed, from, to, now, span, live]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function TimePicker() {
  const { start, end, fixed, live, refresh } = useTime();
  const { params } = useRoute();
  const value = fixed ? "fixed" : (RANGES.find(([v]) => v === params.get("range"))?.[0] ?? DEFAULT);
  const width = end - start;
  const sameDay = new Date(start * 1000).toDateString() === new Date(end * 1000).toDateString();
  return (
    <div className="time" role="group" aria-label="Time range">
      <select
        aria-label="Time range"
        value={value}
        onChange={(e) => {
          refresh();
          setParams({ range: e.target.value, from: null, to: null });
        }}
      >
        {fixed && (
          <option value="fixed">
            {dateTime(new Date(start * 1000))} – {(sameDay ? clock : dateTime)(new Date(end * 1000))}
          </option>
        )}
        {RANGES.map(([v, short, label]) => (
          <option key={v} value={v}>
            {short} · {label}
          </option>
        ))}
      </select>
      <button title="Earlier" aria-label="Earlier" onClick={() => zoomTo(start - width, start)}>
        ‹
      </button>
      <button
        title="Later"
        aria-label="Later"
        disabled={!fixed || end >= Date.now() / 1000}
        onClick={() => zoomTo(end, end + width)}
      >
        ›
      </button>
      <button title="Zoom out" aria-label="Zoom out" onClick={() => zoomTo(start - width / 2, Math.min(end + width / 2, Date.now() / 1000))}>
        −
      </button>
      {fixed ? (
        <button onClick={() => setParams({ from: null, to: null })}>Back to now</button>
      ) : (
        <>
          <button
            className={live ? "on" : ""}
            aria-pressed={live}
            title="Refresh every 5 seconds"
            onClick={() => {
              refresh();
              setParams({ live: live ? null : "1" });
            }}
          >
            {live ? "● Live" : "▶ Live"}
          </button>
          <button title="Refresh" aria-label="Refresh" onClick={refresh}>
            ↻
          </button>
        </>
      )}
    </div>
  );
}
