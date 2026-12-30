// The search on the services page: words, and key:value terms such as
// env:production or -namespace:kube-system. Values of one key are
// alternatives, different keys must all match, as in most search tools.

import { health } from "./format.ts";

/** The keys that are always there. The server adds more, such as language, which read an attribute. */
export const KEYS = ["env", "type", "namespace", "health", "signal", "service"];
export type Key = string;
export type Term = { key: Key; value: string; exclude: boolean };
export type Query = { terms: Term[]; words: string[]; unknown: string[] };
/** What the search reads from a row of the services list. */
export type Listed = { name: string; environment: string; namespace: string; signals: string[]; errorRatio: number | null; attributes: Record<string, string[]>; type: string };

/** The value of env: for data without an environment. Also the page's. */
const NOT_SET = "not-set";
const ENV_NOT_SET = "__not_set__";
/** The value of namespace: for data without one. */
const NONE = "none";

const TERM = /^(-?)([a-z][a-z0-9-]*):(.+)$/;

/** Splits at spaces, but not inside quotes, as in team:"Web shop". */
export const tokens = (text: string): string[] => text.match(/(?:[^\s"]|"[^"]*(?:"|$))+/g) ?? [];
/** Whether the last word is finished: a space follows it, outside quotes. */
export const finished = (text: string) => /\s$/.test(text) && text.split('"').length % 2 === 1;
/** A term as text, quoted when the value has spaces. */
export const termText = (key: Key, value: string, exclude = false) => `${exclude ? "-" : ""}${key}:${/\s/.test(value) ? `"${value}"` : value}`;
const unquote = (v: string) => v.replaceAll('"', "");

export function parseQuery(text: string, keys: readonly Key[] = KEYS): Query {
  const q: Query = { terms: [], words: [], unknown: [] };
  for (const token of tokens(text)) {
    const m = TERM.exec(token);
    if (!m) q.words.push(unquote(token).toLowerCase());
    else if (keys.includes(m[2]!)) q.terms.push({ key: m[2]!, value: unquote(m[3]!), exclude: m[1] === "-" });
    else q.unknown.push(m[2]!);
  }
  return q;
}

/** The values a row has for a key. A row can have several signals. */
export function valuesOf(r: Listed, key: Key): string[] {
  switch (key) {
    case "env":
      return [r.environment || NOT_SET];
    case "namespace":
      return [r.namespace || NONE];
    case "health":
      return [health(r.errorRatio)];
    case "type":
      return [r.type];
    case "signal":
      return r.signals;
    case "service":
      return [r.name];
    default: {
      // Quotes would end the term early, so a value can't have them.
      const values = (r.attributes[key] ?? []).map((v) => v.replaceAll('"', "'"));
      return values.length ? values : [NONE];
    }
  }
}

export const picksOnlyLogs = (q: Query) => q.terms.some((t) => t.key === "type" && t.value === "logs" && !t.exclude);

/** Whether a row matches. Terms of the skipped key are left out, for counting its values. */
export function matches(r: Listed, q: Query, skip?: Key): boolean {
  const text = `${r.name} ${r.namespace}`.toLowerCase();
  if (!q.words.every((w) => text.includes(w))) return false;
  if (r.type === "logs" && skip !== "type" && !picksOnlyLogs(q)) return false;
  for (const key of new Set(q.terms.map((t) => t.key))) {
    if (key === skip) continue;
    const has = valuesOf(r, key);
    const wanted = q.terms.filter((t) => t.key === key && !t.exclude);
    if (wanted.length && !wanted.some((t) => has.includes(t.value))) return false;
    if (q.terms.some((t) => t.key === key && t.exclude && has.includes(t.value))) return false;
  }
  return true;
}

/** How many rows have each value of a key, among the rows the other terms let through. */
export function facetCounts(rows: Listed[], q: Query, key: Key): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (!matches(r, q, key)) continue;
    for (const v of valuesOf(r, key)) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Adds the term key:value, or takes it out when it is there. */
export function toggleTerm(text: string, key: Key, value: string): string {
  const term = termText(key, value);
  const all = tokens(text);
  return (all.includes(term) ? all.filter((t) => t !== term) : [...all, term]).join(" ");
}

/**
 * The environment is chosen for every page at once, one at a time. So env:
 * terms set it, the last one winning, and the rest of the search stays as it is.
 * Excluding an environment only filters this list.
 */
export function splitEnvironment(text: string): { env: string | null; rest: string } {
  let env: string | null = null;
  const rest = tokens(text).filter((token) => {
    const m = TERM.exec(token);
    if (m && m[1] === "" && m[2] === "env") env = m[3] === NOT_SET ? ENV_NOT_SET : unquote(m[3]!);
    return !(m && m[1] === "" && m[2] === "env");
  });
  return { env, rest: rest.join(" ") };
}

/** The search as the page shows it: the environment first, then the rest. */
export const joinEnvironment = (env: string, rest: string) => [env && termText("env", env === ENV_NOT_SET ? NOT_SET : env), rest].filter(Boolean).join(" ");

/** The term a token stands for, when its key is known and it has a value. */
export function termOf(token: string, keys: readonly Key[] = KEYS): Term | null {
  const m = TERM.exec(token);
  return m && keys.includes(m[2]!) ? { key: m[2]!, value: unquote(m[3]!), exclude: m[1] === "-" } : null;
}

/**
 * Takes the finished terms out of what is typed, so they can be shown as
 * boxes. A term is finished once a space follows it. The rest stays text.
 */
export function splitTyping(text: string, keys: readonly Key[] = KEYS): { terms: string[]; text: string } {
  const all = tokens(text);
  const done = finished(text) ? all : all.slice(0, -1);
  const typing = finished(text) ? "" : (all.at(-1) ?? "");
  const terms = done.filter((t) => termOf(t, keys));
  const keep = done.filter((t) => !termOf(t, keys));
  return { terms, text: keep.join(" ") + (keep.length && (typing || finished(text)) ? " " : "") + typing };
}

export type Suggestion = { text: string; key: Key; value?: string; count?: number };

/** What the word being typed could become: a key, or a value with how many rows have it. */
export function suggest(typing: string, rows: Listed[], q: Query, keys: readonly Key[] = KEYS, limit = 8): Suggestion[] {
  const not = typing.startsWith("-") ? "-" : "";
  const word = typing.slice(not.length).toLowerCase().replaceAll('"', "");
  const values = (key: Key, part: string) =>
    facetCounts(rows, q, key)
      .filter((v) => v.value.toLowerCase().includes(part))
      .map((v) => ({ text: termText(key, v.value, not !== ""), key, value: v.value, count: v.count }));
  const colon = word.indexOf(":");
  if (colon >= 0) {
    const key = word.slice(0, colon);
    return keys.includes(key) ? values(key, word.slice(colon + 1)).slice(0, limit) : [];
  }
  const names = keys.filter((k) => k.startsWith(word)).map((key) => ({ text: `${not}${key}:`, key }));
  return [...names, ...(word ? keys.flatMap((k) => values(k, word)) : [])].slice(0, Math.max(limit, names.length));
}
