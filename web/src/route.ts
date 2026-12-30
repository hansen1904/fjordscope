import { useSyncExternalStore } from "react";

export type Route = { path: string[]; params: URLSearchParams };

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

export const currentParams = () => parse(location.hash).params;

export function href(path: string[], params: Record<string, string | string[]> = {}): string {
  const current = parse(location.hash).params;
  const q = new URLSearchParams();
  for (const k of GLOBAL) if (current.has(k) && !(k in params)) q.set(k, current.get(k)!);
  for (const [k, v] of Object.entries(params)) for (const x of [v].flat()) q.append(k, x);
  return build(path, q);
}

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
