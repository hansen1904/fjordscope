import { useEffect, useState } from "react";

export type Config = { metrics: boolean; logs: boolean; traces: boolean };
export type Service = {
  name: string;
  rate: number | null;
  errorRatio: number | null;
  p95: number | null;
  signals: string[];
};
export type Point = { t: number; v: number };
export type Metrics = { step: number; series: { rate: Point[]; errorRatio: Point[]; p95: Point[] } };
export type Log = {
  time: string;
  message: string;
  service: string;
  level: string;
  traceId: string;
  spanId: string;
  fields: Record<string, string>;
  approximate: boolean;
};
export type Span = {
  id: string;
  parentId: string;
  service: string;
  name: string;
  offsetUs: number;
  durationUs: number;
  error: boolean;
  tags: Record<string, string>;
};
export type TraceSummary = {
  id: string;
  service: string;
  name: string;
  start: string;
  durationUs: number;
  spanCount: number;
  errorCount: number;
};
export type Trace = TraceSummary & { spans: Span[] };

type State<T> = { data?: T; error?: string; loading: boolean };

/** Fetches JSON. While a new URL loads, the previous data stays in place. */
export function useApi<T>(url: string | null): State<T> {
  const [state, setState] = useState<State<T>>({ loading: url !== null });
  useEffect(() => {
    if (url === null) return;
    const abort = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    fetch(url, { signal: abort.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? r.statusText);
        setState({ data: body, loading: false });
      })
      .catch((e: Error) => {
        if (!abort.signal.aborted) setState({ error: e.message, loading: false });
      });
    return () => abort.abort();
  }, [url]);
  return state;
}
