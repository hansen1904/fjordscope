import { useEffect, useState } from "react";

export type Config = { metrics: boolean; logs: boolean; traces: boolean; environmentLabels: string[]; serviceFilters: string[] };
export type Names = { services: string[]; instrumented: string[]; environments: string[]; notSet: boolean; warnings: string[] };
export type Status = Record<"metrics" | "logs" | "traces", "connected" | "failed" | "off">;
export const SERVICE_TYPES = ["service", "database", "queue", "external", "unknown", "logs"] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];
export type Service = {
  name: string;
  rate: number | null;
  errorRatio: number | null;
  p95: number | null;
  environment: string;
  rateTrend: (number | null)[] | null;
  errorTrend: (number | null)[] | null;
  p95Trend: (number | null)[] | null;
  signals: string[];
  instrumented: boolean;
  namespace: string;
  attributes: Record<string, string[]>;
  type: ServiceType;
  system: string;
  filter: string;
};
export type Point = { t: number; v: number };
export type Metrics = {
  step: number;
  series: Record<"rate" | "errorRatio" | "p50" | "p95" | "p99", Point[]>;
  releases: { version: string; since: number }[];
};
export type Metric = { name: string; type: "histogram" | "counter" | "gauge" };
export type Series = {
  labels: Record<string, string>;
  service: string;
  points: Point[];
  avg: number;
  min: number;
  max: number;
  last: number;
};
export type Log = {
  time: string;
  message: string;
  service: string;
  level: string;
  traceId: string;
  spanId: string;
  environment: string;
  version: string;
  fields: Record<string, string>;
  resource: string[];
  approximate: boolean;
};
export type SpanRow = {
  time: string;
  traceId: string;
  spanId: string;
  service: string;
  name: string;
  durationUs: number;
  error: boolean;
  httpStatus: string;
  environment: string;
  version: string;
  fields: Record<string, string>;
};
export type Span = {
  id: string;
  parentId: string;
  service: string;
  name: string;
  start: string;
  offsetUs: number;
  durationUs: number;
  error: boolean;
  errorStart: boolean;
  kind: string;
  status: string;
  statusMessage: string;
  missingParent: boolean;
  attributes: Record<string, string>;
  resource: Record<string, string>;
  events: SpanEvent[];
  links: { traceId: string; spanId: string }[];
};
export type SpanEvent = { name: string; time: string; attributes: Record<string, string> };
export type Trace = {
  id: string;
  service: string;
  name: string;
  start: string;
  durationUs: number;
  spanCount: number;
  errorCount: number;
  environment: string;
  spans: Span[];
};
export type Histogram = { step: number; total: number; buckets: { t: number; counts: Record<string, number> }[] };
export type Facet = { field: string; values: { value: string; count: number }[] };
export type Resource = { name: string; hits: number; errorRatio: number; p50Us: number; p95Us: number; p99Us: number };
export type Dependency = Resource & { kind: string };
export type TraceResponse = { trace: Trace; logs: Log[]; warnings: string[]; session: string };
export type VisitRequest = {
  time: string;
  traceId: string;
  spanId: string;
  name: string;
  service: string;
  host: string;
  method: string;
  path: string;
  status: number;
  durationUs: number;
  error: boolean;
  page: boolean;
  view?: PageView;
};
export type PageView = {
  visibleMs: number;
  load?: { firstByteMs: number; largestPaintMs: number; finishedMs: number };
  clicks: { time: string; name: string; target: string }[];
};
export type Visit = {
  id: string;
  start: string;
  end: string;
  environment: string;
  requests: number;
  failed: number;
  error: boolean;
  services: string[];
  pages: string[];
};
export type VisitResponse = { visit: Visit; requests: VisitRequest[]; truncated: boolean };
export type VisitTraces = { traces: Trace[]; usual: Usual[]; truncated: boolean };
export type Usual = { service: string; name: string; kind: string; p50Us: number };
export type Edge = { parent: string; child: string; callCount: number };

export type KubeKind = "namespace" | "deployment" | "pod" | "node";
export type KubeResource = {
  kind: KubeKind;
  cluster: string;
  namespace: string;
  name: string;
  status: string;
  health: "critical" | "warning" | "ok" | "unknown";
  node: string;
  workloadKind: string;
  workload: string;
  ready: number | null;
  desired: number | null;
  pods: number;
  restarts: number | null;
  recentRestarts: number;
  cpu: number | null;
  cpuLimit: number | null;
  memory: number | null;
  memoryLimit: number | null;
  services: { name: string; environment: string }[];
};
export type Kubernetes = { found: boolean; resources: KubeResource[]; warnings: string[] };
export type KubeUsage = { step: number; series: Record<"cpu" | "memory", Point[]> };

type State<T> = { data?: T; error?: string; status?: number; loading: boolean };

export function useApi<T>(url: string | null): State<T> {
  const [state, setState] = useState<State<T>>({ loading: url !== null });
  useEffect(() => {
    if (url === null) return;
    const abort = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    fetch(url, { signal: abort.signal })
      .then(async (r) => {
        const body = await r.json();
        if (r.ok) setState({ data: body, loading: false });
        else setState({ error: body.error ?? r.statusText, status: r.status, loading: false });
      })
      .catch((e: Error) => {
        if (!abort.signal.aborted) setState({ error: e.message, loading: false });
      });
    return () => abort.abort();
  }, [url]);
  return state;
}
