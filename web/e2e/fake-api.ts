import { test as base, expect, type Page } from "@playwright/test";
import type { Config, Dependency, Edge, Facet, Histogram, Kubernetes, KubeResource, KubeUsage, Log, Metric, Metrics, Names, Resource, Series, Service, Span, SpanRow, Status, Trace, TraceResponse, Usual, Visit, VisitRequest, VisitResponse, VisitTraces } from "../src/api";

export const NOW = Date.parse("2026-03-10T12:00:00Z");
export const FAILED = "4bf92f3577b34da6a3ce929d0e0e4736";
export const INCOMPLETE = "00f067aa0ba902b7a3ce929d0e0e4736";
export const VISIT = "7d9f4c1e-5b0a-4c55-9d1f-2f6f0f2f9a10";
export const HOSTILE = "bad0bad0bad0bad0bad0bad0bad0bad0";

const iso = (ms: number) => new Date(ms).toISOString();
const SERVICES = ["checkout", "inventory", "notifications", "payment", "storefront"];
const LANGUAGES: Record<string, string> = { payment: "java", storefront: "nodejs" };
const VERSIONS: Record<string, string> = { checkout: "3.8.1", inventory: "1.22.0", notifications: "0.9.4", payment: "2.14.1", storefront: "5.2.0" };
const exception = {
  "exception.type": "java.net.http.HttpTimeoutException",
  "exception.message": "request timed out",
  "exception.stacktrace": ["java.net.http.HttpTimeoutException: request timed out", ...Array.from({ length: 11 }, (_, i) => `\tat com.example.Payment.step${i}(Payment.java:${i})`)].join("\n"),
};

function trace(id: string, start: number): Trace {
  const span = (n: string, parentId: string, service: string, name: string, kind: string, offset: number, ms: number, more: Partial<Span> = {}): Span => ({
    id: n, parentId, service, name, kind, start: iso(start + offset), offsetUs: offset * 1000, durationUs: ms * 1000,
    error: false, errorStart: false, status: "Unset", statusMessage: "", missingParent: false, attributes: {}, events: [], links: [],
    resource: { "service.name": service, "service.version": VERSIONS[service]!, "deployment.environment.name": "prod", "k8s.pod.name": `${service}-1` },
    ...more,
  });
  const lost = id === INCOMPLETE;
  const bad = lost ? {} : { error: true, status: "Error" };
  const hostile = id === HOSTILE;
  const spans = [
    span("s1", "", "storefront", hostile ? "<img src=x onerror=window.hacked=1>" : "POST /orders", "server", 0, 1000, {
      ...bad,
      attributes: { "http.response.status_code": lost ? "200" : "500", ...(hostile ? { note: "<script>window.hacked=1</script>", "url.full": "javascript:window.hacked=1" } : {}) },
    }),
    span("s2", "s1", "checkout", "POST /checkout", "server", 50, 940, bad),
    span("s3", lost ? "gone" : "s2", "inventory", "POST /reserve", "server", 60, 200, { missingParent: lost }),
    ...[0, 1, 2, 3].map((i) => span(`q${i}`, "s3", "inventory", "SELECT stock", "client", 70 + i * 40, 30, { attributes: { "db.system.name": "postgresql", "server.address": "postgresql-main" } })),
    span("s4", "s2", "payment", "POST /charge", "server", 300, 680, bad),
    span("s5", "s4", "payment", "POST api.cardpay.example/v1/authorizations", "client", 310, 650, {
      ...bad,
      errorStart: !lost,
      statusMessage: lost ? "" : "request timed out",
      attributes: { "server.address": "api.cardpay.example", "http.request.method": "POST" },
      events: lost ? [] : [{ name: "exception", time: iso(start + 955), attributes: exception }],
    }),
  ];
  return { id, service: "storefront", name: spans[0]!.name, start: iso(start), durationUs: 1e6, spanCount: spans.length, errorCount: spans.filter((s) => s.error).length, environment: "prod", spans };
}

const LOGS: Log[] = Array.from({ length: 90 }, (_, i) => {
  const service = SERVICES[i % 5]!;
  const environment = i % 6 === 5 ? "staging" : "prod";
  const fatal = i === 23;
  const level = fatal ? "fatal" : i % 9 === 4 ? "error" : i % 9 === 5 ? "warn" : "info";
  const pod: Record<string, string> = service === "payment" ? {} : { "k8s.pod.name": `${service}-1` };
  const traceId = service === "payment" && level !== "error" ? "" : FAILED;
  return {
    time: iso(NOW - 10_000 - i * 20_000), service, environment, level, traceId, spanId: traceId && "s5", version: VERSIONS[service]!,
    message: `${environment} ${service} ${level} message ${i}`, approximate: false, resource: ["service.name", "k8s.pod.name"],
    fields: { "service.name": service, "order.id": String(1000 + i), ...pod, ...(traceId ? { trace_id: traceId } : {}), ...(level === "error" ? exception : {}) },
  };
});
const START = NOW - 20 * 60_000;
const SPANS: SpanRow[] = Array.from({ length: 12 }, (_, i) => trace(i ? i.toString(16).repeat(32) : FAILED, NOW - 60_000 - i * 120_000))
  .flatMap((t) => t.spans.map((s) => ({
    time: s.start, traceId: t.id, spanId: s.id, service: s.service, name: s.name, durationUs: s.durationUs, error: s.error,
    httpStatus: s.attributes["http.response.status_code"] ?? "", environment: "prod", version: VERSIONS[s.service]!, fields: {},
  })))
  .sort((a, b) => b.time.localeCompare(a.time));

const visited = (traceId: string, offset: number, service: string, path: string, status: number, ms: number): VisitRequest => ({
  time: iso(NOW - 60_000 + offset), traceId, spanId: "s1", name: `GET ${path}`, service, host: `${service}.example.com`, method: "GET", path, status, durationUs: ms * 1000, error: status >= 500, page: !path.includes("."),
});
const VISITED = [
  { ...visited("a1".repeat(16), -80_000, "storefront", "/", 200, 60), view: {
    visibleMs: 42_000, load: { firstByteMs: 80, largestPaintMs: 310, finishedMs: 1240 },
    clicks: [{ time: iso(NOW - 110_000), name: "<i>Menu</i>", target: "" }, { time: iso(NOW - 81_000), name: "Dinghies", target: "/boats/dinghy" }],
  } },
  visited("a2".repeat(16), -79_900, "storefront", "/assets/app.css", 200, 4),
  visited("a3".repeat(16), -79_890, "storefront", "/images/boat.webp", 404, 3),
  visited("b1".repeat(16), -20_000, "storefront", "/boats/<b>dinghy", 200, 90),
  visited(FAILED, 0, "checkout", "/pay", 500, 1000),
];
const visitOf = (id: string, requests: VisitRequest[]): Visit => {
  const [first, last] = [requests[0]!, requests.at(-1)!];
  return {
    id, start: first.time, end: iso(Date.parse(last.time) + last.durationUs / 1000), environment: "prod", requests: requests.length, failed: requests.filter((r) => r.status >= 400).length,
    error: requests.some((r) => r.error), services: [...new Set(requests.map((r) => r.service))], pages: requests.filter((r) => r.page).map((r) => r.host + r.path),
  };
};
const VISITS = [visitOf("0b7e", [visited("c1".repeat(16), 30_000, "storefront", "/about", 200, 40)]), visitOf(VISIT, VISITED)];

function visits(id: string | undefined, traces: boolean, q: URLSearchParams): { status?: number; json: unknown } {
  const [start, end, env] = [Number(q.get("start")) * 1000, Number(q.get("end")) * 1000, q.get("env")];
  if (!id) return { json: { visits: VISITS.filter((v) => Date.parse(v.end) >= start && Date.parse(v.start) < end && (!env || env === v.environment)), truncated: false } };
  if (id !== VISIT) return { status: 404, json: { error: "no requests of this visit are stored in this time range" } };
  if (!traces) return { json: { visit: VISITS[1]!, requests: VISITED, truncated: false } satisfies VisitResponse };
  const stored = VISITED.filter((r) => r.page).map((r) => {
    const t = trace(r.traceId, Date.parse(r.time));
    if (r.traceId === FAILED) return t;
    const spans = [{ ...t.spans[0]!, service: r.service, name: r.name, durationUs: r.durationUs, error: false }];
    return { ...t, durationUs: r.durationUs, spanCount: 1, errorCount: 0, spans };
  });
  return { json: { traces: stored, usual: [{ service: "storefront", name: "GET /", kind: "server", p50Us: 20_000 }], truncated: true } satisfies VisitTraces };
}

type Row = Log | SpanRow;
const fieldOf = (r: Row, field: string) =>
  field === "service" ? r.service : field === "level" && "level" in r ? r.level : field === "status" && "error" in r ? (r.error ? "error" : "ok") : field === "name" && "name" in r ? r.name : (r.fields[field] ?? "");

function search(rows: Row[], q: URLSearchParams, skip = ""): Row[] {
  const want = new Map<string, string[]>();
  const not: [string, string][] = [];
  for (const f of q.getAll("f")) {
    const [field = "", ...value] = f.replace(/^-/, "").split("=");
    if (f.startsWith("-")) not.push([field, value.join("=")]);
    else if (field !== skip) want.set(field, [...(want.get(field) ?? []), value.join("=")]);
  }
  const [start, end, env] = [Number(q.get("start")) * 1000, Number(q.get("end")) * 1000, q.get("env")];
  return rows.filter((r) => {
    const t = Date.parse(r.time);
    return (
      (!start || (t >= start && t < end)) && (!env || r.environment === env) && (!q.get("root") || r.spanId === "s1") &&
      [...want].every(([k, v]) => v.includes(fieldOf(r, k))) && not.every(([k, v]) => fieldOf(r, k) !== v)
    );
  });
}

function facets(rows: Row[], fields: string[], q: URLSearchParams): Facet[] {
  return fields.map((field) => {
    const counts = new Map<string, number>();
    for (const r of search(rows, q, field)) if (fieldOf(r, field)) counts.set(fieldOf(r, field), (counts.get(fieldOf(r, field)) ?? 0) + 1);
    return { field, values: [...counts].map(([value, count]) => ({ value, count })) };
  });
}

function histogram(rows: Row[], key: string, q: URLSearchParams): Histogram {
  const buckets = new Map<number, Record<string, number>>();
  const found = search(rows, q);
  for (const r of found) {
    const t = Math.floor(Date.parse(r.time) / 60_000) * 60;
    const counts = buckets.get(t) ?? {};
    counts[fieldOf(r, key)] = (counts[fieldOf(r, key)] ?? 0) + 1;
    buckets.set(t, counts);
  }
  return { step: 60, total: found.length, buckets: [...buckets].sort(([a], [b]) => a - b).map(([t, counts]) => ({ t, counts })) };
}

const line = (q: URLSearchParams, v: (i: number) => number) => {
  const end = Number(q.get("end"));
  const step = 30;
  return Array.from({ length: 31 }, (_, i) => ({ t: end - (30 - i) * step, v: v(i) }));
};

export function services(q: URLSearchParams): Service[] {
  const row = (name: string, environment: string, errorRatio: number): Service => ({
    name, environment, errorRatio, rate: 2.5, p95: 0.2, rateTrend: [2, 3, 2.5], errorTrend: [0, errorRatio, errorRatio], p95Trend: [0.1, 0.2, 0.2], signals: ["metrics", "logs", "traces"],
    instrumented: true, namespace: "", attributes: { "service-namespace": ["shop"], language: [LANGUAGES[name] ?? "go"], team: [name === "payment" ? "Money team" : "web"] }, type: "service", system: "", filter: "",
  });
  const logsOnly = (name: string, namespace: string): Service => ({
    ...row(name, "prod", 0), rate: null, errorRatio: null, p95: null, rateTrend: null, errorTrend: null, p95Trend: null, signals: ["logs"], instrumented: false, namespace, attributes: {}, type: "logs",
  });
  const all = ["prod", "staging"].flatMap((env) => SERVICES.filter((s) => s !== "notifications").map((s) => row(s, env, env === "prod" ? ({ payment: 0.12, checkout: 0.07 }[s] ?? 0) : 0)));
  all.push({ ...row("notifications", "prod", 0), rate: null, errorRatio: null, p95: null, rateTrend: null, errorTrend: null, p95Trend: null });
  all.push(logsOnly("kustomize-controller", "flux-system"), logsOnly("coredns", "kube-system"));
  const inferred = (name: string, type: Service["type"], system: string, field: string, errorRatio = 0): Service => ({
    ...row(name, "prod", errorRatio), type, system, filter: `span_attr:${field}=${name}`, rateTrend: null, errorTrend: null, p95Trend: null, signals: [], instrumented: false, attributes: {},
  });
  if (q.get("inferred"))
    all.push(
      inferred("postgresql-main", "database", "postgresql", "server.address"),
      inferred("payment.failed", "queue", "kafka", "messaging.destination.name"),
      inferred("api.cardpay.example", "external", "", "server.address", 0.06),
      inferred("legacy-crm", "unknown", "", "server.address"),
    );
  return all.filter((s) => !q.get("env") || s.environment === q.get("env"));
}

function kubernetes(q: URLSearchParams): KubeResource[] {
  const make = (kind: KubeResource["kind"], name: string, more: Partial<KubeResource> = {}): KubeResource => ({
    kind, name, cluster: "", namespace: "shop", status: "Running", health: "ok", node: "", workloadKind: "", workload: "", ready: 1, desired: 1, pods: 0,
    restarts: 0, recentRestarts: 0, cpu: 0.1, cpuLimit: 0.5, memory: 128 * 2 ** 20, memoryLimit: 256 * 2 ** 20, services: [], ...more,
  });
  const pod = (workload: string, node: string, more: Partial<KubeResource> = {}) =>
    make("pod", `${workload}-7d9f8b6c5d-x2k4p`, { node, workloadKind: "Deployment", workload, services: [{ name: workload, environment: "prod" }], ...more });
  const place = (kind: "node" | "namespace", name: string, pods: number) => make(kind, name, { namespace: "", status: kind === "node" ? "Ready" : "Active", ready: null, desired: null, pods });
  const all = [
    pod("checkout", "node-a"),
    pod("payment", "node-b", { status: "Restarting", health: "critical", ready: 0, restarts: 7, recentRestarts: 3, memory: 245 * 2 ** 20 }),
    pod("coredns", "node-a", { namespace: "kube-system", services: [], cpuLimit: null, memoryLimit: null }),
    pod("reports", "", { status: "Pending", health: "warning", ready: 0, cpu: null, memory: null, services: [] }),
    make("deployment", "checkout", { status: "Available" }),
    make("deployment", "payment", { status: "Unavailable", health: "critical", ready: 0, pods: 1, restarts: 7, recentRestarts: 3 }),
    place("node", "node-a", 2), place("node", "node-b", 1), place("namespace", "shop", 3), place("namespace", "kube-system", 1),
  ];
  const service = q.get("service");
  return service ? all.filter((r) => r.services.some((s) => s.name === service && (!q.get("env") || s.environment === q.get("env")))) : all;
}

const stats = (name: string, errorRatio = 0): Resource => ({ name, hits: 1200, errorRatio, p50Us: 50_000, p95Us: 800_000, p99Us: 1_300_000 });

function answer(path: string, q: URLSearchParams): { status?: number; json: unknown } {
  const typed = <T>(json: T) => ({ json });
  const [, signal, view] = /^explore\/(logs|spans)\/(\w+)$/.exec(path) ?? [];
  if (signal) {
    if (q.get("q")?.endsWith("(")) return { status: 400, json: { error: "cannot parse the query: missing )" } };
    const rows: Row[] = signal === "logs" ? LOGS : SPANS;
    if (view === "facets") return typed<{ facets: Facet[] }>({ facets: facets(rows, signal === "logs" ? ["service", "level", "order.id"] : ["service", "status", "name"], q) });
    if (view === "histogram") return typed<Histogram>(histogram(rows, signal === "logs" ? "level" : "status", q));
    const found = search(rows, q) as SpanRow[];
    return typed({ rows: q.get("sort") === "duration" ? found.toSorted((a, b) => b.durationUs - a.durationUs) : found });
  }
  const visit = /^visits(?:\/([\w-]+)(\/traces)?)?$/.exec(path);
  if (visit) return visits(visit[1], Boolean(visit[2]), q);
  const id = /^traces\/(\w+)$/.exec(path)?.[1];
  if (id) return typed<TraceResponse>({ trace: trace(id, START), logs: LOGS.filter((l) => l.level === "error").slice(0, 2).map((l) => ({ ...l, time: iso(START + 500) })), warnings: [], session: id === FAILED ? VISIT : "" });
  if (/^traces\/\w+\/usual$/.test(path)) {
    const usual = (service: string, name: string, kind: string, ms: number): Usual => ({ service, name, kind, p50Us: ms * 1000 });
    return typed<{ usual: Usual[] }>({ usual: [usual("storefront", "POST /orders", "server", 200), usual("inventory", "SELECT stock", "client", 28), usual("payment", "POST api.cardpay.example/v1/authorizations", "client", 50)] });
  }
  const page = /^services\/(\w+)\/(\w+)$/.exec(path);
  if (page?.[2] === "metrics") {
    const series = { rate: line(q, () => 2.5), errorRatio: line(q, (i) => (i > 12 && i < 18 ? 0.3 : 0)), p50: line(q, () => 0.05), p95: line(q, () => 0.2), p99: line(q, () => 0.4) };
    return typed<Metrics>({ step: 30, series, releases: [{ version: "2.14.0", since: series.rate[0]!.t }, { version: "2.14.1", since: series.rate[20]!.t }] });
  }
  if (page?.[2] === "resources") return typed<{ resources: Resource[] }>({ resources: [stats("POST /charge", 0.07)] });
  if (page) return typed<{ dependencies: Dependency[] }>({ dependencies: [{ ...stats("api.cardpay.example", 0.07), kind: "" }, { ...stats("inventory"), kind: "" }] });
  switch (path) {
    case "config":
      return typed<Config>({ metrics: true, logs: true, traces: true, environmentLabels: ["deployment_environment_name", "env"], serviceFilters: ["service-namespace", "language", "team", "region"] });
    case "status":
      return typed<Status>({ metrics: "connected", logs: "failed", traces: "off" });
    case "names":
      return typed<Names>({ services: [...SERVICES, "coredns", "kustomize-controller"].sort(), instrumented: SERVICES, environments: ["prod", "staging"], notSet: false, warnings: [] });
    case "services":
      return typed({ services: services(q), warnings: [] });
    case "kubernetes":
      return typed<Kubernetes>({ found: true, resources: kubernetes(q), warnings: [] });
    case "kubernetes/usage":
      return typed<KubeUsage>({ step: 30, series: { cpu: line(q, () => 0.1), memory: line(q, () => 128 * 2 ** 20) } });
    case "map":
      return typed<{ edges: Edge[] }>({ edges: [{ parent: "storefront", child: "checkout", callCount: 1200 }, { parent: "checkout", child: "inventory", callCount: 1100 }, { parent: "checkout", child: "payment", callCount: 1000 }] });
    case "logs/context": {
      const at = Date.parse(q.get("time")!);
      const rows = search(LOGS, q).filter((r) => Math.abs(Date.parse(r.time) - at) < 600_000);
      return typed({ logs: rows.toReversed() });
    }
    case "metrics/names":
      return typed<{ metrics: Metric[]; truncated: boolean }>({ metrics: [{ name: "http_server_request_duration_seconds", type: "histogram" }, { name: "shop_orders_total", type: "counter" }], truncated: false });
    case "metrics/labels":
      return typed(q.get("label") ? { values: SERVICES } : { labels: ["deployment_environment_name", "service_name"] });
    case "metrics/query": {
      const series = SERVICES.slice(0, 4).map((service, i): Series => ({ labels: { service_name: service }, service, points: line(q, () => i + 1), avg: i + 1, min: i + 1, max: i + 1, last: i + 1 }));
      return typed({ step: 30, total: series.length, series: q.get("query")!.includes("service_name)") ? series : [{ ...series[0]!, labels: {}, service: "" }] });
    }
  }
  return { status: 404, json: { error: `the fake API has no ${path}` } };
}

export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(NOW);
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(answer(url.pathname.replace("/api/", ""), url.searchParams));
    });
    await use(page);
    expect(errors).toEqual([]);
  },
});

export const param = (page: Page, name: string) => new URLSearchParams(page.url().split("?")[1]).getAll(name).join(" ");

export async function drag(page: Page, selector: string, from: number, to: number) {
  const box = (await page.locator(selector).first().boundingBox())!;
  const y = box.y + Math.min(60, box.height / 2);
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, y, { steps: 6 });
  await page.mouse.up();
}

export { expect };
