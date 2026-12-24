// The time zone every time is shown in, for the whole page at once. Charts,
// lists and labels read it, so a switch between local time and UTC reaches
// them all. Undefined is the browser's own zone.

let zone: string | undefined;

export const setDisplayZone = (z: string | undefined) => {
  zone = z;
};
export const displayZone = () => zone;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${zone}|${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: zone })));
  return f;
}

const part = (f: Intl.DateTimeFormat, t: number | Date, type: Intl.DateTimeFormatPartTypes) => f.formatToParts(t).find((p) => p.type === type)?.value ?? "";
const clockFormat = () => format({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** "14:05" */
export const hhmm = (t: number | Date) => {
  const f = clockFormat();
  return `${part(f, t, "hour")}:${part(f, t, "minute")}`;
};
/** "14:05:09" */
export const hhmmss = (t: number | Date) => `${hhmm(t)}:${part(clockFormat(), t, "second")}`;
/** "22 Dec", or "22 Dec 2025" with the year. */
export const dayMonth = (t: number | Date, year = false) => format({ day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).format(t);
const dayKey = (t: number | Date) => format({ year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
export const sameDay = (a: number | Date, b: number | Date) => dayKey(a) === dayKey(b);
export const sameYear = (a: number | Date, b: number | Date) => part(format({ year: "numeric" }), a, "year") === part(format({ year: "numeric" }), b, "year");
/** "UTC", or the local zone's short name, such as "CET". */
export const zoneLabel = (t: number | Date) => (zone === "UTC" ? "UTC" : part(format({ timeZoneName: "short" }), t, "timeZoneName"));
