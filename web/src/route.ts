import { useSyncExternalStore } from "react";

export type Route = { path: string[]; params: URLSearchParams };

/** Parameters that follow the user from page to page. */
const GLOBAL = ["env", "range", "from", "to", "live", "tz"];

const subscribe = (fn: () => void) => {
  addEventListener("hashchange", fn);
  return () => removeEventListener("hashchange", fn);
};

function parse(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  return { path: path.split("/").filter(Boolean).map(safeDecode), params: new URLSearchParams(query) };
}

export function useRoute(): Route {
  return parse(useSyncExternalStore(subscribe, () => location.hash));
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const build = (path: string[], q: URLSearchParams) =>
  `#/${path.map(encodeURIComponent).join("/")}${q.size ? `?${q}` : ""}`;

/**
 * The parameters as they are right now. A component sees a change only once
 * the browser reports it, so handlers that run in quick succession read this.
 */
export const currentParams = () => parse(location.hash).params;

/** Link to another page. The environment and time range are kept, unless params sets them. */
export function href(path: string[], params: Record<string, string | string[]> = {}): string {
  const current = parse(location.hash).params;
  const q = new URLSearchParams();
  for (const k of GLOBAL) if (current.has(k) && !(k in params)) q.set(k, current.get(k)!);
  for (const [k, v] of Object.entries(params)) for (const x of [v].flat()) q.append(k, x);
  return build(path, q);
}

/**
 * Changes parameters on the current page; null removes one. Use replace for
 * changes that should not add a step to the browser history.
 */
export function setParams(patch: Record<string, string | string[] | null>, replace = false) {
  const { path, params } = parse(location.hash);
  for (const [k, v] of Object.entries(patch)) {
    params.delete(k);
    if (v !== null) for (const x of [v].flat()) if (x !== "") params.append(k, x);
  }
  const url = build(path, params);
  if (replace) location.replace(url);
  else location.hash = url;
}
