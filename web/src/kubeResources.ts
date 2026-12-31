import type { KubeKind, KubeResource } from "./api";

export const KINDS = ["pod", "deployment", "node", "namespace"] as const satisfies readonly KubeKind[];
export const KIND_LABELS: Record<KubeKind, string> = { pod: "Pods", deployment: "Deployments", node: "Nodes", namespace: "Namespaces" };

const HEALTH_ORDER = ["critical", "warning", "ok", "unknown"];
export const FACETS = ["health", "namespace", "node", "cluster"] as const;
export type KubeFacet = (typeof FACETS)[number];
export type KubeFilter = { field: string; value: string };
export type KubeSort = "problems" | "name" | "cpu" | "memory" | "restarts";

export const isKind = (kind: string | null): kind is KubeKind => KINDS.includes(kind as KubeKind);
export const kubeId = (r: Pick<KubeResource, "kind" | "cluster" | "namespace" | "name">) => [r.kind, r.cluster, r.namespace, r.name].join("~");

const APPLIES: Record<KubeKind, readonly KubeFacet[]> = {
  pod: FACETS,
  deployment: ["health", "namespace", "cluster"],
  node: ["health", "cluster"],
  namespace: ["health", "cluster"],
};
export const facetsOf = (kind: KubeKind) => APPLIES[kind];

export function matchesKube(r: KubeResource, kind: KubeKind, filters: KubeFilter[], text: string, skip?: KubeFacet): boolean {
  if (r.kind !== kind) return false;
  const searched = `${r.name} ${r.namespace} ${r.workload} ${r.services.map((s) => s.name).join(" ")}`.toLowerCase();
  if (!text.toLowerCase().split(/\s+/).every((w) => searched.includes(w))) return false;
  return facetsOf(kind).every((field) => {
    const wanted = filters.filter((f) => f.field === field).map((f) => f.value);
    return field === skip || !wanted.length || wanted.includes(r[field]);
  });
}

export function kubeCounts(all: KubeResource[], kind: KubeKind, filters: KubeFilter[], text: string, field: KubeFacet): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const f of filters) if (f.field === field) counts.set(f.value, 0);
  for (const r of all) if (matchesKube(r, kind, filters, text, field)) counts.set(r[field], (counts.get(r[field]) ?? 0) + 1);
  const rank = (v: string) => (field === "health" ? HEALTH_ORDER.indexOf(v) : 0);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => rank(a.value) - rank(b.value) || b.count - a.count || a.value.localeCompare(b.value));
}

const PROBLEM_RANK: Record<string, number> = { critical: 0, warning: 1 };

export function compareKube(sort: KubeSort) {
  const byName = (a: KubeResource, b: KubeResource) => a.name.localeCompare(b.name) || a.namespace.localeCompare(b.namespace);
  return (a: KubeResource, b: KubeResource) => {
    if (sort === "name") return byName(a, b);
    if (sort !== "problems") return (b[sort] ?? -1) - (a[sort] ?? -1) || byName(a, b);
    return (PROBLEM_RANK[a.health] ?? 2) - (PROBLEM_RANK[b.health] ?? 2) || b.recentRestarts - a.recentRestarts || byName(a, b);
  };
}

export function podsOf(r: KubeResource, all: KubeResource[]): KubeResource[] {
  const pods = all.filter((p) => p.kind === "pod" && p.cluster === r.cluster);
  switch (r.kind) {
    case "node":
      return pods.filter((p) => p.node === r.name);
    case "namespace":
      return pods.filter((p) => p.namespace === r.name);
    case "deployment":
      return pods.filter((p) => p.namespace === r.namespace && p.workloadKind === "Deployment" && p.workload === r.name);
    case "pod":
      return [];
  }
}

export function telemetryFilters(r: KubeResource, pods: KubeResource[]): string[] | null {
  if (r.kind === "node") return null;
  if (r.kind === "namespace") return [`namespace=${r.name}`];
  const names = r.kind === "pod" ? [r.name] : pods.map((p) => p.name);
  return names.length ? [...(r.namespace ? [`namespace=${r.namespace}`] : []), ...names.map((n) => `pod=${n}`)] : null;
}

export const HIGH_USAGE = 0.9;
export const share = (used: number | null, limit: number | null) => (used === null || !limit ? null : used / limit);
export const cores = (v: number) => (v > 0 && v < 0.001 ? "<0.001" : v.toLocaleString("en", { maximumFractionDigits: v < 1 ? 3 : 2 }));
