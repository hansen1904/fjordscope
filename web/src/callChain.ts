import type { Edge, Service } from "./api";
import { isProblem } from "./format.ts";

const CLOSE = 0.8;

const highestFirst = (a: Service, b: Service) => (b.errorRatio ?? 0) - (a.errorRatio ?? 0) || a.name.localeCompare(b.name);

const failing = (rows: Service[], environment: string) => rows.filter((s) => s.environment === environment && isProblem(s.errorRatio));

export function whereToLook(rows: Service[], edges: Edge[]): Service | undefined {
  const worst = rows.filter((s) => isProblem(s.errorRatio)).toSorted(highestFirst)[0];
  if (!worst) return undefined;
  const close = failing(rows, worst.environment).filter((s) => s.errorRatio! >= worst.errorRatio! * CLOSE);
  const seen = new Set<string>();
  let current = worst;
  for (;;) {
    seen.add(current.name);
    const next = close.filter((s) => !seen.has(s.name) && edges.some((e) => e.parent === current.name && e.child === s.name)).toSorted(highestFirst)[0];
    if (!next) return current;
    current = next;
  }
}

export function affectedBy(service: Service, rows: Service[], edges: Edge[]): Service[] {
  const others = failing(rows, service.environment);
  const found: Service[] = [];
  const names = [service.name];
  for (const name of names) {
    for (const s of others) {
      if (names.includes(s.name) || !edges.some((e) => e.parent === s.name && e.child === name)) continue;
      names.push(s.name);
      found.push(s);
    }
  }
  return found;
}
