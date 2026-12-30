import { health } from "./format.ts";

export const KEYS = ["env", "namespace", "health", "signal", "service"] as const;
export type Key = (typeof KEYS)[number];
export type Term = { key: Key; value: string; exclude: boolean };
export type Query = { terms: Term[]; words: string[]; unknown: string[] };
export type Listed = { name: string; environment: string; namespace: string; signals: string[]; errorRatio: number | null };

const NOT_SET = "not-set";
const ENV_NOT_SET = "__not_set__";
const NONE = "none";

const TERM = /^(-?)([a-z]+):(.+)$/;
const isKey = (k: string): k is Key => (KEYS as readonly string[]).includes(k);

export function parseQuery(text: string): Query {
  const q: Query = { terms: [], words: [], unknown: [] };
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const m = TERM.exec(token);
    if (!m) q.words.push(token.toLowerCase());
    else if (isKey(m[2]!)) q.terms.push({ key: m[2], value: m[3]!, exclude: m[1] === "-" });
    else q.unknown.push(m[2]!);
  }
  return q;
}

export function valuesOf(r: Listed, key: Key): string[] {
  switch (key) {
    case "env":
      return [r.environment || NOT_SET];
    case "namespace":
      return [r.namespace || NONE];
    case "health":
      return [health(r.errorRatio)];
    case "signal":
      return r.signals;
    case "service":
      return [r.name];
  }
}

export function matches(r: Listed, q: Query, skip?: Key): boolean {
  const text = `${r.name} ${r.namespace}`.toLowerCase();
  if (!q.words.every((w) => text.includes(w))) return false;
  for (const key of KEYS) {
    if (key === skip) continue;
    const has = valuesOf(r, key);
    const wanted = q.terms.filter((t) => t.key === key && !t.exclude);
    if (wanted.length && !wanted.some((t) => has.includes(t.value))) return false;
    if (q.terms.some((t) => t.key === key && t.exclude && has.includes(t.value))) return false;
  }
  return true;
}

export function facetCounts(rows: Listed[], q: Query, key: Key): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (!matches(r, q, key)) continue;
    for (const v of valuesOf(r, key)) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export function toggleTerm(text: string, key: Key, value: string): string {
  const term = `${key}:${value}`;
  const tokens = text.split(/\s+/).filter(Boolean);
  return (tokens.includes(term) ? tokens.filter((t) => t !== term) : [...tokens, term]).join(" ");
}

export function splitEnvironment(text: string): { env: string | null; rest: string } {
  let env: string | null = null;
  const rest = text.split(/\s+/).filter((token) => {
    const m = TERM.exec(token);
    if (m && m[1] === "" && m[2] === "env") env = m[3] === NOT_SET ? ENV_NOT_SET : m[3]!;
    return !(m && m[1] === "" && m[2] === "env");
  });
  return { env, rest: rest.filter(Boolean).join(" ") };
}

export const joinEnvironment = (env: string, rest: string) => [env && `env:${env === ENV_NOT_SET ? NOT_SET : env}`, rest].filter(Boolean).join(" ");

export function termOf(token: string): Term | null {
  const m = TERM.exec(token);
  return m && isKey(m[2]!) ? { key: m[2], value: m[3]!, exclude: m[1] === "-" } : null;
}

export function splitTyping(text: string): { terms: string[]; text: string } {
  const tokens = text.split(/\s+/).filter(Boolean);
  const done = /\s$/.test(text) ? tokens : tokens.slice(0, -1);
  const typing = /\s$/.test(text) ? "" : (tokens.at(-1) ?? "");
  const terms = done.filter((t) => termOf(t));
  const keep = done.filter((t) => !termOf(t));
  return { terms, text: keep.join(" ") + (keep.length && (typing || /\s$/.test(text)) ? " " : "") + typing };
}

export type Suggestion = { text: string; key: Key; value?: string; count?: number };

export function suggest(typing: string, rows: Listed[], q: Query, limit = 8): Suggestion[] {
  const not = typing.startsWith("-") ? "-" : "";
  const word = typing.slice(not.length).toLowerCase();
  const values = (key: Key, part: string) =>
    facetCounts(rows, q, key)
      .filter((v) => v.value.toLowerCase().includes(part))
      .map((v) => ({ text: `${not}${key}:${v.value}`, key, value: v.value, count: v.count }));
  const colon = word.indexOf(":");
  if (colon >= 0) {
    const key = word.slice(0, colon);
    return isKey(key) ? values(key, word.slice(colon + 1)).slice(0, limit) : [];
  }
  const keys = KEYS.filter((k) => k.startsWith(word)).map((key) => ({ text: `${not}${key}:`, key }));
  return [...keys, ...(word ? KEYS.flatMap((k) => values(k, word)) : [])].slice(0, limit);
}
