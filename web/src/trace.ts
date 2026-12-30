import type { Span, Usual } from "./api";

/**
 * One row of a trace: a span with its children, or several identical spans in a
 * row, such as the same query sent once per item. The children of such a group
 * are its spans, one by one.
 */
export type Entry = { id: string; spans: Span[]; startUs: number; endUs: number; children: Entry[]; size: number; error: boolean };

const GROUP_FROM = 3;
export const isGroup = (e: Entry) => e.spans.length > 1;
const single = (span: Span, children: Entry[]): Entry => ({
  id: span.id,
  spans: [span],
  startUs: span.offsetUs,
  endUs: span.offsetUs + span.durationUs,
  children,
  size: 1 + children.reduce((n, c) => n + c.size, 0),
  error: span.error || children.some((c) => c.error),
});

function groupSiblings(entries: Entry[]): Entry[] {
  const out: Entry[] = [];
  const same = (a: Entry, b: Entry) =>
    a.spans[0]!.name === b.spans[0]!.name && a.spans[0]!.service === b.spans[0]!.service;
  for (let i = 0; i < entries.length; ) {
    let j = i;
    while (j < entries.length && !entries[j]!.children.length && !entries[j]!.error && same(entries[i]!, entries[j]!)) j++;
    if (j - i < GROUP_FROM) {
      out.push(entries[i]!);
      i++;
      continue;
    }
    const run = entries.slice(i, j);
    out.push({
      id: `group-${run[0]!.id}`,
      spans: run.map((e) => e.spans[0]!),
      startUs: run[0]!.startUs,
      endUs: Math.max(...run.map((e) => e.endUs)),
      children: run,
      size: run.length,
      error: false,
    });
    i = j;
  }
  return out;
}

/** Spans whose parent is not stored are kept apart, because their place in the trace is unknown. */
export type Tree = { roots: Entry[]; missing: Entry[]; order: Span[] };

export function buildTree(spans: Span[]): Tree {
  const byParent = Map.groupBy(spans, (s) => s.parentId);
  const seen = new Set<string>();
  const order: Span[] = [];
  const kids = new Map<string, Span[]>();
  const visit = (root: Span) => {
    const stack = [root];
    seen.add(root.id);
    while (stack.length) {
      const span = stack.pop()!;
      order.push(span);
      const children = (byParent.get(span.id) ?? []).filter((c) => !seen.has(c.id));
      for (const c of children) seen.add(c.id);
      kids.set(span.id, children);
      stack.push(...children.toReversed());
    }
  };
  const roots = spans.filter((s) => !s.missingParent && (!s.parentId || s.parentId === s.id));
  const missing = spans.filter((s) => s.missingParent);
  for (const s of [...roots, ...missing]) if (!seen.has(s.id)) visit(s);
  for (const s of spans) {
    if (seen.has(s.id)) continue; // broken data: spans that are each other's parent
    missing.push(s);
    visit(s);
  }
  // Children come after their parent, so going backwards builds them first.
  const entries = new Map<string, Entry>();
  for (const span of order.toReversed()) {
    entries.set(span.id, single(span, groupSiblings(kids.get(span.id)!.map((c) => entries.get(c.id)!))));
  }
  const pick = (list: Span[]) => list.map((s) => entries.get(s.id)!).filter(Boolean);
  return { roots: pick(roots), missing: pick(missing), order };
}

export type Placed = { entry: Entry; row: number };

/**
 * Gives each entry a flame graph row below its parent, moving it further down
 * when it would overlap something that ran in parallel.
 */
export function flameRows(entries: Entry[], split: (group: Entry) => boolean): Placed[] {
  const rows: Entry[][] = [];
  const out: Placed[] = [];
  const stack = entries.toReversed().map((entry) => ({ entry, min: 0 }));
  while (stack.length) {
    const { entry, min } = stack.pop()!;
    if (isGroup(entry) && split(entry)) {
      for (const c of entry.children.toReversed()) stack.push({ entry: c, min });
      continue;
    }
    let row = min;
    while (rows[row]?.some((o) => entry.startUs < o.endUs && o.startUs < entry.endUs)) row++;
    (rows[row] ??= []).push(entry);
    out.push({ entry, row });
    if (!isGroup(entry)) for (const c of entry.children.toReversed()) stack.push({ entry: c, min: row + 1 });
  }
  return out;
}

export type TreeRow = { entry: Entry; depth: number };

export function treeRows(entries: Entry[], collapsed: Set<string>): TreeRow[] {
  const out: TreeRow[] = [];
  const stack = entries.toReversed().map((entry) => ({ entry, depth: 0 }));
  while (stack.length) {
    const row = stack.pop()!;
    out.push(row);
    if (!collapsed.has(row.entry.id)) {
      for (const c of row.entry.children.toReversed()) stack.push({ entry: c, depth: row.depth + 1 });
    }
  }
  return out;
}

const LARGE = 40;

/** Large traces start with the parts that went well folded away. Groups always start folded. */
export function startCollapsed(entries: Entry[], total: number): Set<string> {
  const out = new Set<string>();
  for (const { entry, depth } of treeRows(entries, out)) {
    if (isGroup(entry) || (total > LARGE && depth >= 2 && entry.children.length && !entry.error)) out.add(entry.id);
  }
  return out;
}

/** The entries around a span, outermost first. */
export function ancestors(entries: Entry[], spanId: string): string[] {
  const parents = new Map<string, string>();
  for (const { entry } of treeRows(entries, new Set())) for (const c of entry.children) parents.set(c.id, entry.id);
  const out: string[] = [];
  for (let id = parents.get(spanId); id; id = parents.get(id)) out.unshift(id);
  return out;
}

const ADDRESS = ["peer.service", "server.address", "net.peer.name"];
/** What an outgoing span called, when the called side sent no spans of its own. */
export const peerOf = (s: Span) => ADDRESS.map((k) => s.attributes[k]).find(Boolean) ?? "";

export type ServiceTime = { service: string; external?: string; spans: number; started: number; passed: number; selfUs: number };

/**
 * Time spent in each service itself, leaving out time covered by child spans.
 * Calls to something outside the trace are also listed below the service.
 */
export function serviceTimes(spans: Span[]): ServiceTime[] {
  const children = Map.groupBy(spans, (s) => s.parentId);
  const rows = new Map<string, ServiceTime>();
  const add = (key: string, base: Pick<ServiceTime, "service" | "external">, s: Span, selfUs: number) => {
    const row = rows.get(key) ?? { ...base, spans: 0, started: 0, passed: 0, selfUs: 0 };
    row.spans++;
    row.selfUs += selfUs;
    if (s.error) s.errorStart ? row.started++ : row.passed++;
    rows.set(key, row);
  };
  for (const s of spans) {
    let covered = 0;
    let until = s.offsetUs;
    const end = s.offsetUs + s.durationUs;
    const inside = children.get(s.id) ?? [];
    for (const c of inside.toSorted((a, b) => a.offsetUs - b.offsetUs)) {
      const from = Math.max(until, c.offsetUs);
      const to = Math.min(end, c.offsetUs + c.durationUs);
      if (to > from) {
        covered += to - from;
        until = to;
      }
    }
    const self = s.durationUs - covered;
    add(s.service, { service: s.service }, s, self);
    const isDatabase = Boolean(s.attributes["db.system.name"] ?? s.attributes["db.system"]);
    if (s.kind === "client" && !inside.length && !isDatabase && peerOf(s)) {
      add(`${s.service}\n${peerOf(s)}`, { service: s.service, external: peerOf(s) }, s, self);
    }
  }
  const all = [...rows.values()].sort((a, b) => b.selfUs - a.selfUs);
  return all.filter((r) => !r.external).flatMap((r) => [r, ...all.filter((e) => e.external && e.service === r.service)]);
}

/** Round time marks for an axis from a to b, in microseconds. */
export function timeTicks(a: number, b: number, most: number): number[] {
  const raw = (b - a) / Math.max(1, most);
  const p = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  const step = ([1, 2, 5, 10].find((n) => n * p >= raw) ?? 10) * p;
  const out: number[] = [];
  for (let t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t);
  return out;
}

const operation = (s: { service: string; name: string; kind: string }) => JSON.stringify([s.service, s.name, s.kind]);

export function usualDurations(usual: Usual[]): (span: Span) => number | undefined {
  const found = new Map(usual.map((u) => [operation(u), u.p50Us]));
  return (span) => found.get(operation(span));
}

const SLOWER = 1.5;
const NOTICEABLE_US = 1000;

export type Comparison = { text: string; slow: boolean };

export function compareToUsual(durationUs: number, usualUs: number): Comparison {
  const longer = durationUs > usualUs;
  const ratio = longer ? durationUs / Math.max(1, usualUs) : usualUs / Math.max(1, durationUs);
  if (ratio < SLOWER || Math.abs(durationUs - usualUs) < NOTICEABLE_US) return { text: "as usual", slow: false };
  return { text: `${ratio < 10 ? Number(ratio.toFixed(1)) : Math.round(ratio)}× ${longer ? "slower" : "faster"}`, slow: longer };
}
