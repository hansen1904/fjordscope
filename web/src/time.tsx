import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Button, icons, parseTimeRange, TimeRange } from "./ds";
import { clock, dateTime } from "./format";
import { setParams, useRoute } from "./route";

const DEFAULT = "15m";
const LIVE_MS = 5000;
/** The longest range the API accepts. */
const MAX = "31d";

type Time = {
  start: number;
  end: number;
  /** The environment shown, or "" for all of them. */
  env: string;
  /** The time range and environment, as arguments for the API. */
  query: string;
  fixed: boolean;
  live: boolean;
  refresh: () => void;
};
const Ctx = createContext<Time | null>(null);
export const useTime = () => useContext(Ctx)!;

const unix = () => Math.floor(Date.now() / 1000);

export function zoomTo(start: number, end: number) {
  const mid = (start + end) / 2;
  const half = Math.max(5, (end - start) / 2);
  setParams({ from: String(Math.floor(mid - half)), to: String(Math.ceil(mid + half)), live: null });
}

/** Link arguments for the minutes around a moment, in milliseconds. */
export const around = (start: number, end = start) => ({
  from: String(Math.floor(start / 1000) - 300),
  to: String(Math.ceil(end / 1000) + 300),
  live: [],
});

export function TimeProvider({ children }: { children: ReactNode }) {
  const { params } = useRoute();
  const [now, setNow] = useState(unix);
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  const fixed = from > 0 && to > from;
  const range = parseTimeRange(params.get("range") ?? "")?.text ?? DEFAULT;
  const live = !fixed && params.get("live") === "1";
  const env = params.get("env") ?? "";
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => {
      if (!document.hidden) setNow(unix());
    }, LIVE_MS);
    return () => clearInterval(t);
  }, [live]);
  const value = useMemo(() => {
    const start = fixed ? from : Math.floor(parseTimeRange(range)!.start(now * 1000) / 1000);
    const end = fixed ? to : now;
    const query = `start=${start}&end=${end}${env ? `&env=${encodeURIComponent(env)}` : ""}`;
    return { start, end, env, query, fixed, live, refresh: () => setNow(unix()) };
  }, [fixed, from, to, now, range, live, env]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const zone = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" });
const zoneName = (t: Date) => zone.formatToParts(t).find((p) => p.type === "timeZoneName")?.value ?? "";

/** "12:00–12:30", with the dates when it crosses midnight or is not today. */
export function span(start: number, end: number): string {
  const [a, b] = [new Date(start * 1000), new Date(end * 1000)];
  const cut = end - start < 600 ? 8 : 5;
  const time = (d: Date) => clock(d).slice(0, cut);
  if (a.toDateString() !== b.toDateString()) return `${dateTime(a).slice(0, cut - 8 || undefined)} – ${dateTime(b).slice(0, cut - 8 || undefined)}`;
  const day = b.toDateString() === new Date().toDateString() ? "" : `${dateTime(a).split(" ").slice(0, -1).join(" ")} `;
  return `${day}${time(a)}–${time(b)}`;
}

export function TimeControls() {
  const { start, end, fixed, live, refresh } = useTime();
  const { params } = useRoute();
  const text = span(start, end);
  return (
    <div className="time" role="group" aria-label="Time">
      {!live && !fixed && (
        <Button variant="ghost" iconOnly icon={<icons.RefreshCw size={14} />} title="Refresh" onClick={refresh}>
          Refresh
        </Button>
      )}
      <Button
        variant="ghost"
        pressed={live}
        icon={live ? <icons.Pause size={14} /> : <icons.Play size={14} />}
        title={live ? "Stop refreshing" : "Refresh every 5 seconds"}
        onClick={() => {
          refresh();
          setParams({ live: live ? null : "1", from: null, to: null });
        }}
      >
        Live
      </Button>
      <TimeRange
        value={parseTimeRange(params.get("range") ?? "")?.text ?? DEFAULT}
        customLabel={fixed ? text : undefined}
        max={MAX}
        presets={["5m", "15m", "1h", "4h", "24h", "7d", "30d"]}
        onValueChange={(range) => {
          refresh();
          setParams({ range, from: null, to: null });
        }}
      />
      <span className="time-text">
        {!fixed && text} {zoneName(new Date(end * 1000))}
      </span>
    </div>
  );
}
