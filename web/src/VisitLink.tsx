import { type Trace, useApi, type VisitResponse } from "./api";
import { href } from "./route";
import { around } from "./time";
import { Dot, LinkButton } from "./ui";
import { groupByPage, label, requestsOf } from "./visit";

export function VisitLink({ trace, session }: { trace: Trace; session: string }) {
  const start = Date.parse(trace.start);
  const times = { ...around(start, start + trace.durationUs / 1000), env: trace.environment || [] };
  const query = new URLSearchParams({ start: times.from, end: times.to, ...(trace.environment ? { env: trace.environment } : {}) });
  const { data } = useApi<VisitResponse>(session ? `/api/visits/${encodeURIComponent(session)}?${query}` : null);
  if (!data || data.visit.id !== session) return null;
  const groups = groupByPage(data.requests);
  const pages = groups.filter((g) => g.page);
  const group = groups.find((g) => requestsOf(g).some((r) => r.traceId === trace.id));
  if (!group) return null;
  const page = group.page;
  const place = page ? `page ${pages.indexOf(group) + 1} of ${pages.length}` : "";
  return (
    <div className="visit-link">
      <Dot service={(page ?? group.files[0]!).service} />
      <span>
        <b>{!page ? "Part of a visit" : page.traceId === trace.id ? `Page ${place.slice(5)} in a visit` : `Request on ${place} in a visit`}</b> {page && <span className="mono muted">{label(page)}</span>}
      </span>
      <LinkButton href={href(["visits"], { ...times, visit: session, request: trace.id })}>Show the whole visit</LinkButton>
    </div>
  );
}
