import { createContext, Fragment, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Button, icons, parseTimeRange, sameDay, SegmentedControl, setDisplayZone, TimeRange, zoneLabel } from "./ds";
import { clock, dateTime } from "./format";
import { setParams, useRoute } from "./route";

const DEFAULT = "15m";
const LIVE_MS = 5000;
const MAX = "31d";

type Time = {
  start: number;
  end: number;
  env: string;
  query: string;
  fixed: boolean;
  live: boolean;
  refresh: () => void;
};
const Ctx = createContext<Time | null>(null);
export const useTime = () => useContext(Ctx)!;

const unix = () => Math.floor(Date.now() / 1000);

const ZONE_KEY = "fjordscope.timezone";
const isUtc = (params: URLSearchParams) => params.get("tz") === "utc" || (!params.has("tz") && localStorage.getItem(ZONE_KEY) === "utc");

function setUtc(utc: boolean) {
  localStorage.setItem(ZONE_KEY, utc ? "utc" : "local");
  setParams({ tz: utc ? "utc" : null });
}

export function zoomTo(start: number, end: number) {
  const mid = (start + end) / 2;
  const half = Math.max(5, (end - start) / 2);
  setParams({ from: String(Math.floor(mid - half)), to: String(Math.ceil(mid + half)), live: null });
}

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
  const utc = isUtc(params);
  setDisplayZone(utc ? "UTC" : undefined);
  useEffect(() => {
    if (utc && !params.has("tz")) setParams({ tz: "utc" }, true);
  }, [utc, params]);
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
  return (
    <Ctx.Provider value={value}>
      <Fragment key={utc ? "utc" : "local"}>{children}</Fragment>
    </Ctx.Provider>
  );
}

export function span(start: number, end: number): string {
  const [a, b] = [new Date(start * 1000), new Date(end * 1000)];
  const cut = end - start < 600 ? 8 : 5;
  const time = (d: Date) => clock(d).slice(0, cut);
  if (!sameDay(a, b)) return `${dateTime(a).slice(0, cut - 8 || undefined)} – ${dateTime(b).slice(0, cut - 8 || undefined)}`;
  const day = sameDay(b, new Date()) ? "" : `${dateTime(a).split(" ").slice(0, -1).join(" ")} `;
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
        footer={
          <>
            <span>Time zone</span>
            <SegmentedControl
              size="sm"
              aria-label="Time zone"
              value={isUtc(params) ? "utc" : "local"}
              onValueChange={(v) => setUtc(v === "utc")}
              options={[
                { value: "local", label: `Local (${localZone(end)})` },
                { value: "utc", label: "UTC" },
              ]}
            />
          </>
        }
        onValueChange={(range) => {
          refresh();
          setParams({ range, from: null, to: null });
        }}
      />
      <span className="time-text">
        {!fixed && text} {zoneLabel(end * 1000)}
      </span>
    </div>
  );
}

function localZone(end: number) {
  return new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" }).formatToParts(end * 1000).find((p) => p.type === "timeZoneName")?.value ?? "";
}
