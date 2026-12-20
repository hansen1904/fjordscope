// Names for the fields that can be filtered on. The API has a few virtual ones
// (service, level, status, duration, trace) that stand for several stored fields.

const NAMES: Record<string, string> = { service: "service.name", name: "span.name", status: "Status", level: "Level", duration: "Duration", trace: "trace ID" };

/** Where an attribute is stored on a span is noise when reading its name. */
export const fieldLabel = (field: string): string =>
  NAMES[field] ?? field.replace(/^event:event_name:\d+$/, "event.name").replace(/^(?:(?:span|resource|scope)_attr|event:event_attr):(.+?)(?::\d+)?$/, "$1");

const DURATIONS: Record<string, string> = { "2s-": "≥ 2 s", "1s-2s": "1–2 s", "100ms-1s": "100 ms–1 s", "10ms-100ms": "10–100 ms", "0-10ms": "< 10 ms" };

export function valueLabel(field: string, value: string): string {
  if (field === "status") return value === "error" ? "Error" : "No error";
  if (field === "duration") return DURATIONS[value] ?? value;
  if (field === "level") return value ? value.toUpperCase() : "NO LEVEL";
  return value || "not set";
}

export type Filter = { raw: string; field: string; value: string; exclude: boolean };

export function parseFilter(raw: string): Filter {
  const exclude = raw.startsWith("-");
  const body = exclude ? raw.slice(1) : raw;
  const i = body.indexOf("=");
  return { raw, field: body.slice(0, i), value: body.slice(i + 1), exclude };
}

export const formatFilter = (field: string, value: string, exclude = false) => `${exclude ? "-" : ""}${field}=${value}`;
