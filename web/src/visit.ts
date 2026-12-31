import type { PageView, Span, Trace, VisitRequest } from "./api";

export type Group = { page?: VisitRequest; files: VisitRequest[] };

export const isFailed = (r: VisitRequest) => r.error || r.status >= 400;
export const isServerError = (r: VisitRequest) => r.error || r.status >= 500;
export const requestsOf = (g: Group) => (g.page ? [g.page, ...g.files] : g.files);

export function groupByPage(requests: VisitRequest[]): Group[] {
  const groups: Group[] = [];
  const latest = new Map<string, Group>();
  for (const r of requests) {
    if (r.page) {
      const group: Group = { page: r, files: [] };
      groups.push(group);
      latest.set(r.host, group);
      continue;
    }
    if (!groups.length) groups.push({ files: [] });
    (latest.get(r.host) ?? groups.at(-1)!).files.push(r);
  }
  return groups;
}

const isFile = (r: VisitRequest) => /\.[^./]+$/.test(r.path);
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
export const countPages = (n: number) => plural(n, "page");
export const countOthers = (requests: VisitRequest[]) => plural(requests.length, requests.every(isFile) ? "file" : "other request");
export const label = (r: VisitRequest) => (r.method && r.method !== "GET" ? `${r.method} ${r.path}` : r.path);

export function visitLength(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "<1 s";
  if (s < 60) return `${s} s`;
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  if (h) return `${h} h${m ? ` ${m} min` : ""}`;
  return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
}

export function pageFacts({ visibleMs, load }: PageView): string[] {
  return [
    visibleMs ? `On screen for ${visitLength(visibleMs)}` : "",
    load?.largestPaintMs ? `main content after ${loadTime(load.largestPaintMs)}` : "",
    load?.finishedMs ? `fully loaded after ${loadTime(load.finishedMs)}` : "",
  ].filter(Boolean);
}
const loadTime = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function micros(time: string): number {
  const [, seconds = "", fraction = ""] = /^([^.Z]+)(?:\.(\d+))?Z$/.exec(time) ?? [];
  return seconds ? Date.parse(`${seconds}Z`) * 1000 + Number(fraction.slice(0, 6).padEnd(6, "0")) : Date.parse(time) * 1000;
}
export const endOf = (r: VisitRequest) => Date.parse(r.time) + r.durationUs / 1000;

export function spread(wanted: number[], width: number, apart: number): number[] {
  const gap = Math.min(apart, width / Math.max(1, wanted.length - 1));
  const placed: number[] = [];
  for (const x of wanted) placed.push(Math.max(x, (placed.at(-1) ?? -gap) + gap));
  let most = width;
  for (let i = placed.length - 1; i >= 0; i--) {
    placed[i] = Math.min(placed[i]!, most);
    most = placed[i]! - gap;
  }
  return placed;
}

const LONG_WAIT_US = 500_000;
const WAIT_SHARE = 0.08;
const ALL_WAITS_SHARE = 0.5;

export type Origin = { request: VisitRequest; span?: Span };
export type JoinedVisit = {
  spans: Span[];
  folded: string[];
  waits: Map<string, { at: number; text: string }>;
  origins: Map<string, Origin>;
  total: number;
};

const barOf = (r: VisitRequest, id: string, name: string, offsetUs: number): Span => ({
  id, parentId: "", service: r.service, name, kind: "server", start: r.time, offsetUs, durationUs: r.durationUs, error: isServerError(r), errorStart: false,
  status: "", statusMessage: "", missingParent: false, attributes: {}, resource: {}, events: [], links: [],
});

export function joinVisit(groups: Group[], traces: Trace[]): JoinedVisit {
  const stored = new Map(traces.map((t) => [t.id.toLowerCase(), t]));
  const traceOf = (r: VisitRequest) => stored.get(r.traceId.toLowerCase());
  const pieces = groups.flatMap(requestsOf).map((r) => {
    const t = traceOf(r);
    const start = micros(r.time);
    const from = t ? Math.min(start, micros(t.start)) : start;
    return { r, from, to: Math.max(start + r.durationUs, t ? micros(t.start) + t.durationUs : 0) };
  }).sort((a, b) => a.from - b.from);

  const cuts: { from: number; to: number; next: VisitRequest }[] = [];
  const first = pieces[0]?.from ?? 0;
  let reached = first;
  for (const p of pieces) {
    if (p.from - reached > LONG_WAIT_US) cuts.push({ from: reached, to: p.from, next: p.r });
    reached = Math.max(reached, p.to);
  }
  const busy = reached - first - cuts.reduce((n, c) => n + c.to - c.from, 0);
  const pause = Math.max(1, busy * Math.min(WAIT_SHARE, ALL_WAITS_SHARE / Math.max(1, cuts.length)));
  const shown = (c: { from: number; to: number }) => Math.min(pause, c.to - c.from);
  const place = (t: number) => t - first - cuts.reduce((n, c) => (c.to <= t ? n + c.to - c.from - shown(c) : n), 0);

  const spans: Span[] = [];
  const folded: string[] = [];
  const origins: JoinedVisit["origins"] = new Map();
  const rowOf = new Map<VisitRequest, string>();
  const add = (span: Span, origin: Origin) => {
    spans.push(span);
    origins.set(span.id, origin);
  };
  let pages = 0;
  groups.forEach((group, i) => {
    const all = requestsOf(group);
    const head = all[0];
    if (!head) return;
    const groupId = `page-${i}`;
    folded.push(groupId);
    const bar = barOf(head, groupId, group.page ? `${++pages}. ${label(head)}` : "Before the first page", place(micros(head.time)));
    add(group.page ? bar : { ...bar, error: all.some(isServerError) }, { request: head });
    rowOf.set(head, groupId);
    for (const r of all) {
      const trace = traceOf(r);
      const name = `${r.method || "GET"} ${r.path}`;
      if (!trace) {
        const id = `request-${r.traceId}`;
        add({ ...barOf(r, id, name, place(micros(r.time))), parentId: groupId }, { request: r });
        if (r !== head) rowOf.set(r, id);
        continue;
      }
      const at = place(micros(trace.start));
      const idOf = (id: string) => `${trace.id}/${id}`;
      for (const s of trace.spans) {
        const top = s.missingParent || !s.parentId || s.parentId === s.id;
        const id = idOf(s.id);
        add({ ...s, id, parentId: top ? groupId : idOf(s.parentId), missingParent: false, name: top && !s.missingParent ? name : s.name, offsetUs: at + s.offsetUs }, { request: r, span: s });
        if (!top || r === head) continue;
        if (trace.spans.some((c) => c.parentId === s.id)) folded.push(id);
        if (!rowOf.has(r)) rowOf.set(r, id);
      }
    }
  });
  const waits = new Map(cuts.map((c) => [rowOf.get(c.next) ?? "", { at: place(c.to) - shown(c) / 2, text: visitLength((c.to - c.from) / 1000) }]));
  return { spans, folded, waits, origins, total: Math.max(1, place(reached)) };
}
