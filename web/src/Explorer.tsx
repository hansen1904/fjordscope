import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Config, type Facet, type Histogram, type Log, type SpanRow, useApi } from "./api";
import { Button, Checkbox, FilterChip, type FilterGroup, FilterList, icons, Input, Kbd, type PanelWidth, sameDay, StatusBadge, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./ds";
import { fieldLabel, formatFilter, parseFilter, valueLabel } from "./fields";
import { clock, count, dateTime, duration } from "./format";
import { LogPanel } from "./LogPanel";
import { slotColor, useSlot } from "./names";
import { setParams, useRoute } from "./route";
import { SpanPanel } from "./SpanPanel";
import { useTime } from "./time";
import { icon, LevelBadge, levelTone, Notice, Page, ServiceName, useKeys } from "./ui";
import { Volume } from "./Volume";

type Signal = "logs" | "spans";
type Row = Log | SpanRow;

const searchQuery = (params: URLSearchParams, time: string) => {
  const q = new URLSearchParams(time);
  for (const k of ["q", "f", "root"]) for (const v of params.getAll(k)) q.append(k, v);
  return q.toString();
};

/** Identifies a row in a link. */
const rowKey = (r: Row) => `${r.time}~${r.spanId}`;

const SELECTION = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)~(\w*)$/;
const LONGEST_SPAN_S = 86_400;

const lookupQuery = (signal: Signal, sel: string) => {
  const [, time, spanId] = SELECTION.exec(sel) ?? [];
  if (!time || (signal === "spans" && !spanId)) return null;
  const second = Math.floor(Date.parse(time) / 1000);
  const [q, seconds] = signal === "spans" ? [`span_id:="${spanId}"`, LONGEST_SPAN_S] : [`_time:${time}`, 2];
  return new URLSearchParams({ q, start: String(second - 1), end: String(second + seconds) }).toString();
};

const COLLAPSED = "fjordscope.filters";

export function Explorer({ signal, config }: { signal: Signal; config: Config }) {
  const { params } = useRoute();
  const time = useTime();
  const query = searchQuery(params, time.query);
  const slowest = params.get("sort") === "duration";
  const base = `/api/explore/${signal}`;
  const list = useApi<{ rows: Row[] }>(`${base}/list?${query}${slowest ? "&sort=duration" : ""}`);
  const histogram = useApi<Histogram>(`${base}/histogram?${query}`);
  const facets = useApi<{ facets: Facet[] }>(`${base}/facets?${query}`);
  const [width, setWidth] = useState<PanelWidth>(signal === "spans" ? "66.67%" : 460);
  const [folded, setFolded] = useState<boolean | null>(null);
  const saved = localStorage.getItem(COLLAPSED) === "1";
  const search = useRef<HTMLInputElement>(null);
  const slot = useSlot();

  const rows = list.data?.rows ?? [];
  const sel = params.get("sel");
  const found = sel ? rows.findIndex((r) => rowKey(r) === sel) : -1;
  // A row stays open after newer ones push it out of the list.
  const [kept, setKept] = useState<Row | null>(null);
  const listed = found >= 0 ? rows[found]! : kept && sel === rowKey(kept) ? kept : null;
  const unlisted = sel && list.data && !listed ? lookupQuery(signal, sel) : null;
  const lookup = useApi<{ rows: Row[] }>(unlisted && `${base}/list?${unlisted}`);
  const selected = listed ?? lookup.data?.rows.find((r) => rowKey(r) === sel) ?? null;
  const lost = sel && list.data && !selected && (!unlisted || (!lookup.loading && (lookup.data || lookup.error)));
  const select = (r: Row | null) => {
    setKept(r);
    setParams({ sel: r && rowKey(r) }, true);
  };
  const step = (d: 1 | -1) => {
    const next = rows[found < 0 ? 0 : found + d];
    if (next) select(next);
  };
  useKeys({ step, close: () => select(null), search: () => search.current?.focus() });

  const raw = params.getAll("f");
  const filters = raw.map(parseFilter);
  const toggle = (field: string, value: string) => {
    const f = formatFilter(field, value);
    setParams({ f: raw.includes(f) ? raw.filter((x) => x !== f) : [...raw, f], sel: null });
  };
  const addFilter = (field: string, value: string, exclude: boolean) => {
    const f = formatFilter(field, value, exclude);
    if (!raw.includes(f)) setParams({ f: [...raw, f], sel: null });
  };
  // With the panel open there is rarely room for both it and the filters.
  const narrow = innerWidth < (selected ? 1500 : 900);
  const unit = signal === "logs" ? "logs" : "spans";
  const total = histogram.data?.total;
  const one = filters.filter((f) => f.field === "service" && !f.exclude).length === 1;
  const filtered = raw.length > 0 || params.has("q") || params.has("root");
  const panel = { width, onWidth: setWidth, onClose: () => select(null), onStep: step, onFilter: addFilter };
  return (
    <Page fill env title={signal === "logs" ? "Logs" : "Traces"}>
      <div className="explorer">
        <SearchBar ref={search} signal={signal} facets={facets.data?.facets ?? []} onAdd={addFilter} />
        {list.error && <Notice tone="error">{list.error}</Notice>}
        {lost && (
          <Notice tone="info">
            {lookup.error ? `Could not load the selected ${signal === "logs" ? "log" : "span"}: ${lookup.error}` : `The selected ${signal === "logs" ? "log" : "span"} is no longer stored.`}
          </Notice>
        )}
        <div className="explorer-body">
          {facets.data && (
            <FilterList
              groups={facetGroups(facets.data.facets, filters, slot)}
              onToggle={toggle}
              collapsed={folded ?? (saved || narrow)}
              onCollapsedChange={(c) => {
                setFolded(c);
                localStorage.setItem(COLLAPSED, c ? "1" : "0");
              }}
            />
          )}
          <div className="results">
            <div className="card volume">
              <Volume signal={signal} data={histogram.data} cursor={selected ? Date.parse(selected.time) : null} loading={histogram.loading && !time.live} />
            </div>
            <div className="card list">
              <div className="list-head">
                <b className="ui-heading">{signal === "logs" ? "Logs" : "Spans"}</b>
                <span>{total === undefined ? "–" : total.toLocaleString("en")}</span>
                {signal === "spans" && (
                  <abbr className="muted" title="Only spans that were stored are counted. Sampling may have left some out.">
                    stored spans
                  </abbr>
                )}
                <span className="muted">
                  {[
                    total !== undefined && total > rows.length && `showing ${count(rows.length)}`,
                    slowest ? "slowest first" : "newest first",
                    one && "Service hidden: one service filtered",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {signal === "spans" && (
                  <Checkbox className="end" checked={params.get("root") === "1"} onCheckedChange={(c) => setParams({ root: c ? "1" : null, sel: null })}>
                    Root spans only
                  </Checkbox>
                )}
              </div>
              <div className="list-scroll" style={selected ? { marginRight: `min(${typeof width === "number" ? `${width}px` : width}, 70%)` } : undefined} aria-busy={list.loading && !time.live}>
                {rows.length > 0 && <Rows signal={signal} rows={rows} selected={found} onSelect={select} slowest={slowest} showService={!one} showEnvironment={!time.env} />}
                {list.data && !rows.length && (
                  <p className="empty center">
                    No {unit} match in this time range.
                    {filtered && (
                      <Button size="sm" onClick={() => setParams({ f: null, q: null, root: null })}>
                        Clear filters
                      </Button>
                    )}
                  </p>
                )}
              </div>
              {selected && ("message" in selected ? <LogPanel key={sel} log={selected} config={config} {...panel} /> : <SpanPanel key={sel} row={selected} {...panel} />)}
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}

const FIRST = ["status", "level", "duration", "service", "name"];
const HINTS: Record<string, string> = { status: "No error is OK and Unset together" };
const OPEN = ["http.response.status_code", "http.route", "exception.type"];

function facetGroups(facets: Facet[], filters: ReturnType<typeof parseFilter>[], slot: (s: string) => number): FilterGroup[] {
  const rank = (f: Facet) => (FIRST.indexOf(f.field) + FIRST.length + 1) % (FIRST.length + 1);
  return facets
    .filter((f) => f.values.length)
    .toSorted((a, b) => rank(a) - rank(b))
    .map((f) => {
      const active = filters.filter((x) => x.field === f.field && !x.exclude).map((x) => x.value);
      // Keep chosen values visible, even when nothing matches them any more.
      const gone = active.filter((a) => !f.values.some((v) => v.value === a)).map((value) => ({ value, count: 0 }));
      return {
        key: f.field,
        title: fieldLabel(f.field),
        hint: HINTS[f.field],
        defaultFolded: !FIRST.includes(f.field) && !OPEN.includes(fieldLabel(f.field)) && !active.length,
        values: [...f.values, ...gone].map((v) => ({
          ...v,
          label: valueLabel(f.field, v.value),
          checked: active.includes(v.value),
          colorIndex: f.field === "service" ? slot(v.value) : undefined,
          tone: f.field === "level" ? levelTone(v.value) : f.field === "status" && v.value === "error" ? ("error" as const) : undefined,
          mono: !FIRST.includes(f.field) || f.field === "name",
        })),
      };
    });
}

type SearchProps = { ref: React.Ref<HTMLInputElement>; signal: Signal; facets: Facet[]; onAdd: (field: string, value: string, exclude: boolean) => void };

function SearchBar({ ref, signal, facets, onAdd }: SearchProps) {
  const { params } = useRoute();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  const [adding, setAdding] = useState(false);
  useEffect(() => setDraft(q), [q]);
  const raw = params.getAll("f");
  const replace = (from: string, to?: string) => setParams({ f: raw.flatMap((f) => (f !== from ? [f] : to ? [to] : [])), sel: null });
  return (
    <div className="search">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setParams({ q: draft.trim() || null, sel: null });
        }}
      >
        <Input
          ref={ref}
          mono
          wrapperClassName="grow"
          icon={icon(icons.Search)}
          suffix={<Kbd>/</Kbd>}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Escape") (e.target as HTMLElement).blur();
          }}
          aria-label="Search"
          placeholder={signal === "logs" ? 'Search logs, or write LogsQL, e.g. exception.type:HttpTimeoutException' : 'Search span names, or write LogsQL, e.g. duration:>2s'}
        />
        <Button type="submit" variant="primary">
          Run query
        </Button>
      </form>
      <div className="chips">
        {raw.map(parseFilter).map((f) => (
          <FilterChip
            key={f.raw}
            field={fieldLabel(f.field)}
            value={valueLabel(f.field, f.value)}
            exclude={f.exclude}
            onRemove={() => replace(f.raw)}
            onClick={() => replace(f.raw, formatFilter(f.field, f.value, !f.exclude))}
          />
        ))}
        {adding ? (
          <AddFilter
            facets={facets}
            onDone={(field, value) => {
              setAdding(false);
              if (field) onAdd(field, value, false);
            }}
          />
        ) : (
          <Button size="sm" variant="ghost" icon={icon(icons.Plus, 12)} onClick={() => setAdding(true)}>
            Add filter
          </Button>
        )}
      </div>
    </div>
  );
}

function AddFilter({ facets, onDone }: { facets: Facet[]; onDone: (field: string, value: string) => void }) {
  const [field, setField] = useState("");
  const [value, setValue] = useState("");
  // People type the name they see, which can be shorter than the stored one.
  const facet = facets.find((f) => fieldLabel(f.field) === field || f.field === field);
  return (
    <form
      className="add-filter"
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone("", "");
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const known = facet?.values.find((v) => valueLabel(facet.field, v.value) === value);
        onDone(facet?.field ?? field.trim(), known?.value ?? value);
      }}
    >
      <Input size="sm" mono autoFocus list="filter-fields" placeholder="Field" aria-label="Field" value={field} onChange={(e) => setField(e.target.value)} />
      <datalist id="filter-fields">
        {facets.map((f) => (
          <option key={f.field} value={fieldLabel(f.field)} />
        ))}
      </datalist>
      <Input size="sm" mono list="filter-values" placeholder="Value" aria-label="Value" value={value} onChange={(e) => setValue(e.target.value)} />
      <datalist id="filter-values">{facet?.values.map((v) => <option key={v.value} value={valueLabel(facet.field, v.value)} />)}</datalist>
      <Button size="sm" type="submit" disabled={!field.trim()}>
        Add
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onDone("", "")}>
        Cancel
      </Button>
    </form>
  );
}

type RowsProps = { signal: Signal; rows: Row[]; selected: number; onSelect: (r: Row) => void; slowest: boolean; showService: boolean; showEnvironment: boolean };

function Rows({ signal, rows, selected, onSelect, slowest, showService, showEnvironment }: RowsProps) {
  const { start, end } = useTime();
  const slot = useSlot();
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (selected >= 0) body.current?.rows[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const dates = !sameDay(start * 1000, end * 1000);
  const at = (t: string) => (dates ? dateTime : clock)(new Date(t), true);
  const top = Math.max(1, ...rows.map((r) => ("durationUs" in r ? r.durationUs : 0)));
  const head = (label: ReactNode, width?: number, more = {}) => (
    <TableHeaderCell style={{ width }} {...more}>
      {label}
    </TableHeaderCell>
  );
  const common = (r: Row) => (
    <>
      {showService && (
        <TableCell truncate>
          <ServiceName name={r.service} />
        </TableCell>
      )}
      {showEnvironment && (
        <TableCell muted truncate>
          {r.environment || "not set"}
        </TableCell>
      )}
    </>
  );
  return (
    <Table selectable aria-label={signal === "logs" ? "Logs" : "Spans"}>
      <TableHead>
        {head("Time", dates ? 160 : 110, signal === "spans" ? { sort: slowest ? "none" : "desc", onSort: () => setParams({ sort: null }) } : { sort: "desc" })}
        {signal === "logs" ? head("Level", 92) : head("Status", 84)}
        {signal === "spans" && head("Duration", 124, { numeric: true, sort: slowest ? "desc" : "none", onSort: () => setParams({ sort: slowest ? null : "duration" }) })}
        {showService && head("Service", 130)}
        {showEnvironment && head("Environment", 100)}
        {head(signal === "logs" ? "Message" : "span.name")}
      </TableHead>
      <TableBody ref={body}>
        {rows.map((r, i) => (
          <TableRow key={`${rowKey(r)}-${i}`} selected={i === selected} tabIndex={i === Math.max(0, selected) ? 0 : -1} onSelect={() => onSelect(r)}>
            <TableCell mono muted>
              {at(r.time)}
            </TableCell>
            {"message" in r ? (
              <>
                <TableCell>
                  <LevelBadge level={r.level} />
                </TableCell>
                {common(r)}
                <TableCell mono truncate>
                  {r.message || JSON.stringify(r.fields)}
                </TableCell>
              </>
            ) : (
              <>
                <TableCell>
                  {r.error && (
                    <StatusBadge size="sm" tone="error">
                      Error
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell numeric>
                  <span className="mini">
                    <span style={{ width: `${(r.durationUs / top) * 100}%`, background: r.error ? "var(--status-error)" : slotColor(slot(r.service)) }} />
                  </span>
                  {duration(r.durationUs)}
                </TableCell>
                {common(r)}
                <TableCell mono truncate>
                  {r.name}
                </TableCell>
              </>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
