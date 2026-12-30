// The Fjordscope design system. Screens only use these components and the
// tokens in tokens.css, never colours of their own.

import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as SelectPrimitive from '@radix-ui/react-select';
import { dayMonth, hhmm, hhmmss, sameDay, sameYear } from './zone';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import {
  Search, X, CircleX, TriangleAlert, Info, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Check, Plus, Copy, Link2,
  Play, Pause, Clock, ArrowUp, ArrowDown, ExternalLink, Activity, ScrollText, Waypoints, Server, Bell,
  LayoutDashboard, Settings, Table2, LoaderCircle, ListFilter, ChartLine, Minus, CircleCheck, Ellipsis, Radio,
  Network, ArrowRight, OctagonX, Layers, Diamond, Braces, Unlink, WrapText, PanelLeftClose, RefreshCw, Sun, Moon, Monitor,
} from 'lucide-react';

const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(' ');

/** Lucide icons used by the system, re-exported so screens draw the same set. */
export const icons = {
  Search, X, CircleX, TriangleAlert, Info, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Check, Plus, Copy, Link2,
  Play, Pause, Clock, ArrowUp, ArrowDown, ExternalLink, Activity, ScrollText, Waypoints, Server, Bell,
  LayoutDashboard, Settings, Table2, LoaderCircle, ListFilter, ChartLine, Minus, CircleCheck, Ellipsis, Radio,
  Network, ArrowRight, OctagonX, Layers, Diamond, Braces, Unlink, WrapText, PanelLeftClose, RefreshCw, Sun, Moon, Monitor,
};

const ic = (C: any, size = 14) => <C size={size} strokeWidth={1.75} aria-hidden="true" focusable="false" />;

/* Floating parts render inside the nearest element that carries data-theme, so a menu opened
   inside a dark region stays dark. */
function useThemeContainer(ref: React.RefObject<HTMLElement | null>) {
  const [el, setEl] = React.useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    const t = ref.current?.closest('[data-theme]') as HTMLElement | null;
    setEl(t && t !== document.documentElement ? t : null);
  }, []);
  return el;
}

type Preview = { 'data-preview'?: string };

/* ───────────────────────── Button ───────────────────────── */

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, Preview {
  /** primary: the one main action of a view. secondary (outlined): the default. ghost: toolbars and icon buttons. */
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
  /** Shows only the icon; children become the accessible name. */
  iconOnly?: boolean;
  /** Keeps focus and label, swaps the icon for a spinner and ignores clicks. */
  loading?: boolean;
  /** Makes it a toggle (aria-pressed). */
  pressed?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconOnly, loading, pressed, className, children, type = 'button', onClick, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      {...rest}
      aria-pressed={pressed}
      aria-busy={loading || undefined}
      aria-disabled={loading || rest['aria-disabled'] || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cx('fs-btn', 'fs-btn-' + variant, 'fs-btn-' + size, iconOnly && 'fs-btn-icon', loading && 'is-loading', className)}
    >
      {loading ? <span className="fs-spin">{ic(LoaderCircle)}</span> : icon}
      {iconOnly ? <span className="fs-sr">{children}</span> : children != null && <span className="fs-btn-label">{children}</span>}
    </button>
  );
});

/* ───────────────────────── Kbd ───────────────────────── */

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cx('fs-kbd', className)}>{children}</kbd>;
}

/* ───────────────────────── Field parts ───────────────────────── */

function FieldMessage({ id, invalid, children }: { id?: string; invalid?: boolean; children: React.ReactNode }) {
  return (
    <div id={id} className={cx('fs-field-msg', invalid && 'is-error')}>
      {invalid && ic(CircleX, 12)}
      <span>{children}</span>
    </div>
  );
}

/* ───────────────────────── Input ───────────────────────── */

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>, Preview {
  size?: 'sm' | 'md';
  /** Visible label above the field. Without it, pass aria-label. */
  label?: string;
  /** Help or error text under the field. */
  message?: string;
  invalid?: boolean;
  /** Monospace text, for queries, IDs and attribute values. */
  mono?: boolean;
  /** Leading icon, such as icons.Search. */
  icon?: React.ReactNode;
  /** Trailing content, such as a Kbd hint or a clear button. */
  suffix?: React.ReactNode;
  wrapperClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = 'md', label, message, invalid, mono, icon, suffix, className, wrapperClassName, id, style, 'data-preview': preview, ...rest },
  ref,
) {
  const auto = React.useId();
  const inputId = id ?? 'fs-in' + auto.replace(/:/g, '');
  const msgId = message ? inputId + '-msg' : undefined;
  return (
    <div className={cx('fs-field', wrapperClassName)} style={style}>
      {label && <label className="fs-field-label" htmlFor={inputId}>{label}</label>}
      <div
        className={cx('fs-input', 'fs-ctl-' + size, invalid && 'is-invalid', rest.disabled && 'is-disabled', rest.readOnly && 'is-readonly', mono && 'is-mono', className)}
        data-preview={preview}
      >
        {icon && <span className="fs-input-icon">{icon}</span>}
        <input ref={ref} id={inputId} aria-invalid={invalid || undefined} aria-describedby={msgId} {...rest} />
        {suffix && <span className="fs-input-suffix">{suffix}</span>}
      </div>
      {message && <FieldMessage id={msgId} invalid={invalid}>{message}</FieldMessage>}
    </div>
  );
});

/* ───────────────────────── Select ───────────────────────── */

export interface SelectOption { value: string; label: React.ReactNode; hint?: string; disabled?: boolean }

export interface SelectProps extends Preview {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  size?: 'sm' | 'md';
  label?: string;
  message?: string;
  invalid?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  mono?: boolean;
  /** Trigger width; the list is at least as wide. */
  width?: number | string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

export function Select({
  options, value, defaultValue, onValueChange, placeholder = 'Select…', size = 'md', label, message, invalid, disabled, icon, mono,
  width, open, defaultOpen, onOpenChange, id, className, 'aria-label': ariaLabel, 'data-preview': preview,
}: SelectProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const container = useThemeContainer(ref);
  const auto = React.useId();
  const tid = id ?? 'fs-sel' + auto.replace(/:/g, '');
  const msgId = message ? tid + '-msg' : undefined;
  return (
    <div ref={ref} className={cx('fs-field', className)}>
      {label && <label className="fs-field-label" htmlFor={tid}>{label}</label>}
      <SelectPrimitive.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange} open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} disabled={disabled}>
        <SelectPrimitive.Trigger
          id={tid}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={msgId}
          data-preview={preview}
          style={width != null ? { width } : undefined}
          className={cx('fs-input', 'fs-select', 'fs-ctl-' + size, invalid && 'is-invalid', disabled && 'is-disabled', mono && 'is-mono')}
        >
          {icon && <span className="fs-input-icon">{icon}</span>}
          <span className="fs-select-value"><SelectPrimitive.Value placeholder={placeholder} /></span>
          <SelectPrimitive.Icon className="fs-select-chevron">{ic(ChevronDown)}</SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal container={container ?? undefined}>
          <SelectPrimitive.Content className="fs-menu" position="popper" sideOffset={4} align="start" collisionPadding={8}>
            <SelectPrimitive.Viewport className="fs-menu-viewport">
              {options.map((o) => (
                <SelectPrimitive.Item key={o.value} value={o.value} disabled={o.disabled} className={cx('fs-menu-item', mono && 'is-mono')}>
                  <SelectPrimitive.ItemIndicator className="fs-menu-check">{ic(Check)}</SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                  {o.hint && <span className="fs-menu-hint">{o.hint}</span>}
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
      {message && <FieldMessage id={msgId} invalid={invalid}>{message}</FieldMessage>}
    </div>
  );
}

/* ───────────────────────── Time range ───────────────────────── */

type RangeUnit = 'm' | 'h' | 'd' | 'w' | 'mon';
export interface TimeRangeValue {
  /** Normalised text: "5h", "1mon". */
  text: string;
  amount: number;
  unit: RangeUnit;
  /** "Last 5 hours". */
  label: string;
  /** Start of the range for a given end (default now). Months step back by calendar month. */
  start: (now?: number) => number;
}
const RANGE_UNITS: Record<string, RangeUnit> = {
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
  w: 'w', wk: 'w', wks: 'w', week: 'w', weeks: 'w',
  mon: 'mon', mo: 'mon', mos: 'mon', month: 'mon', months: 'mon',
};
const RANGE_NAMES: Record<RangeUnit, [string, string]> = { m: ['minute', 'minutes'], h: ['hour', 'hours'], d: ['day', 'days'], w: ['week', 'weeks'], mon: ['month', 'months'] };
const RANGE_MS: Record<string, number> = { m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };

/** Reads "5h", "90m", "2 days", "1mon". m is minutes, mon is months. Returns null when it can't. */
export function parseTimeRange(input: string): TimeRangeValue | null {
  const m = /^\s*(\d{1,4})\s*([a-z]+)\s*$/i.exec(input || '');
  if (!m) return null;
  const amount = parseInt(m[1]!, 10);
  const unit = RANGE_UNITS[m[2]!.toLowerCase()];
  if (!unit || amount < 1) return null;
  const start = (now = Date.now()) => {
    if (unit !== 'mon') return now - amount * RANGE_MS[unit]!;
    const d = new Date(now), day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() - amount);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return d.getTime();
  };
  return { text: amount + unit, amount, unit, label: 'Last ' + amount + ' ' + RANGE_NAMES[unit][amount === 1 ? 0 : 1], start };
}

const fromText = (t: number, now: number) => (sameDay(t, now) ? hhmm(t) : dayMonth(t, !sameYear(t, now)) + ', ' + hhmm(t));

export interface TimeRangeProps extends Preview {
  /** The current range as text, e.g. "15m", "5h", "1mon". */
  value: string;
  /** Called with the normalised text ("5h") and the parsed range, from a preset or typed text. */
  onValueChange?: (text: string, range: TimeRangeValue) => void;
  /** Preset rows, as text. Default 5m, 15m, 1h, 4h, 24h, 7d, 1mon. */
  presets?: string[];
  /** An absolute range shown instead of value, e.g. "10:42–10:44" after a chart zoom. */
  customLabel?: string;
  /** The longest range allowed, e.g. "13mon"; longer typed text is refused with a message. */
  max?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  /** Trigger width. Default 200px. */
  width?: number | string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Text already in the box when it opens. For documentation and tests. */
  defaultDraft?: string;
  /** End of the range, for the "from" line. Default now. */
  now?: number;
  /** Default "Time range". */
  'aria-label'?: string;
  className?: string;
  /** Shown at the bottom of the open box, below the presets, e.g. a time zone switch. */
  footer?: React.ReactNode;
}

const DEFAULT_PRESETS = ['5m', '15m', '1h', '4h', '24h', '7d', '1mon'];

export function TimeRange({
  value, onValueChange, presets = DEFAULT_PRESETS, customLabel, max, disabled, size = 'md', width = 200, open, defaultOpen,
  onOpenChange, defaultDraft = '', now, 'aria-label': ariaLabel = 'Time range', className, footer, 'data-preview': preview,
}: TimeRangeProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const container = useThemeContainer(ref);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const byUser = React.useRef(false);
  const [ownOpen, setOwnOpen] = React.useState(!!defaultOpen);
  const isOpen = open ?? ownOpen;
  const [draft, setDraft] = React.useState(defaultDraft);
  const [active, setActive] = React.useState(-1);
  const uid = React.useId().replace(/:/g, '');
  React.useEffect(() => { if (!isOpen) { setDraft(''); setActive(-1); } }, [isOpen]);

  const setOpen = (o: boolean) => { if (open === undefined) setOwnOpen(o); onOpenChange?.(o); };
  const current = parseTimeRange(value);
  const items = presets.map(parseTimeRange).filter(Boolean) as TimeRangeValue[];
  const t = now ?? Date.now();
  const typed = draft.trim() ? parseTimeRange(draft) : null;
  const maxR = max ? parseTimeRange(max) : null;
  const tooLong = !!(typed && maxR && typed.start(t) < maxR.start(t));
  const error = draft.trim() && !typed ? 'Use a number and a unit, like 5h or 1mon' : tooLong ? 'The longest range is ' + maxR!.label.slice(5) : '';
  const apply = (r: TimeRangeValue) => { onValueChange?.(r.text, r); setOpen(false); };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) apply(items[active]!);
      else if (typed && !tooLong) apply(typed);
    }
  };

  return (
    <div ref={ref} className={cx('fs-field', className)}>
      <PopoverPrimitive.Root open={isOpen} onOpenChange={(o) => { byUser.current = o; setOpen(o); }} modal={false}>
        <PopoverPrimitive.Trigger
          disabled={disabled}
          data-preview={preview}
          style={{ width }}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' && !isOpen) { e.preventDefault(); byUser.current = true; setOpen(true); } }}
          className={cx('fs-input', 'fs-select', 'fs-ctl-' + size, disabled && 'is-disabled')}
        >
          <span className="fs-input-icon">{ic(Clock)}</span>
          <span className="fs-select-value"><span className="fs-sr">{ariaLabel}: </span>{customLabel ?? current?.label ?? value}</span>
          <span className="fs-select-chevron">{ic(ChevronDown)}</span>
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal container={container ?? undefined}>
          <PopoverPrimitive.Content
            className="fs-menu fs-range"
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            aria-label={ariaLabel}
            onOpenAutoFocus={(e) => { e.preventDefault(); if (byUser.current) inputRef.current?.focus(); }}
          >
            <div className="fs-range-head">
              <div className={cx('fs-input', 'fs-ctl-sm', 'is-mono', error && 'is-invalid')}>
                <input
                  ref={inputRef}
                  role="combobox"
                  aria-label="Type a range"
                  aria-expanded="true"
                  aria-controls={'fs-rl' + uid}
                  aria-activedescendant={active >= 0 ? 'fs-ro' + uid + '-' + active : undefined}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={'fs-rm' + uid}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. 5h, 2d, 1mon"
                  value={draft}
                  onChange={(e) => { setDraft(e.target.value); setActive(-1); }}
                  onKeyDown={onKey}
                />
              </div>
              <div id={'fs-rm' + uid} className={cx('fs-field-msg', 'fs-range-msg', error && 'is-error')} aria-live="polite">
                {error ? <>{ic(CircleX, 12)}<span>{error}</span></>
                  : typed ? <span><b>{typed.label}</b>, from {fromText(typed.start(t), t)}. Enter applies.</span>
                  : <span>A number and a unit: m, h, d, w or mon.</span>}
              </div>
            </div>
            <div className="fs-menu-sep" />
            <ul role="listbox" id={'fs-rl' + uid} aria-label="Presets" className="fs-range-list">
              {customLabel && (
                <li role="option" aria-selected="true" className="fs-menu-item" data-state="checked" onClick={() => setOpen(false)}>
                  <span className="fs-menu-check">{ic(Check)}</span>
                  <span className="fs-range-label">{customLabel}</span>
                  <span className="fs-menu-hint">custom</span>
                </li>
              )}
              {items.map((r, i) => {
                const checked = !customLabel && current?.text === r.text;
                return (
                  <li
                    key={r.text}
                    id={'fs-ro' + uid + '-' + i}
                    role="option"
                    aria-selected={checked}
                    className="fs-menu-item"
                    data-state={checked ? 'checked' : 'unchecked'}
                    data-highlighted={i === active ? '' : undefined}
                    onMouseMove={() => { if (active !== i) setActive(i); }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => apply(r)}
                  >
                    {checked && <span className="fs-menu-check">{ic(Check)}</span>}
                    <span className="fs-range-label">{r.label}</span>
                    <span className="fs-menu-hint is-mono">{r.text}</span>
                  </li>
                );
              })}
            </ul>
            {footer && <><div className="fs-menu-sep" /><div className="fs-range-foot">{footer}</div></>}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  );
}

/* ───────────────────────── Filter chip ───────────────────────── */

export interface FilterChipProps extends Preview {
  field: string;
  value: string;
  /** Excluded value: the chip says NOT. */
  exclude?: boolean;
  /** Kept but not applied; still removable. */
  paused?: boolean;
  /** Always shown: a chip can always be removed. Backspace or Delete on the chip does the same. */
  onRemove: () => void;
  /** Opens the filter's editor (or toggles include/exclude). */
  onClick?: () => void;
  /** Forces a state on the remove button, for documentation only. */
  removePreview?: string;
  className?: string;
}

export function FilterChip({ field, value, exclude, paused, onRemove, onClick, className, removePreview, 'data-preview': preview }: FilterChipProps) {
  const desc = `${field} ${exclude ? 'is not' : 'is'} ${value}`;
  return (
    <span className={cx('fs-chip', exclude && 'is-exclude', paused && 'is-paused', className)} data-preview={preview}>
      <button
        type="button"
        className="fs-chip-main"
        onClick={onClick}
        aria-label={`${exclude ? 'NOT ' : ''}${field}:${value} filter${paused ? ', paused' : ''}`}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); onRemove(); }
        }}
      >
        {exclude && <><span className="fs-chip-not" aria-hidden="true">NOT</span>{' '}</>}
        <span className="fs-chip-field" aria-hidden="true">{field}:</span>
        <span className="fs-chip-value" aria-hidden="true">{value}</span>
      </button>
      <button type="button" className="fs-chip-remove" aria-label={`Remove filter: ${desc}`} onClick={onRemove} data-preview={removePreview}>
        {ic(X, 12)}
      </button>
    </span>
  );
}

/* ───────────────────────── Table ───────────────────────── */

export interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  /** list: 28px rows (logs, events). summary: 40px rows (services, top lists). */
  density?: 'list' | 'summary';
  /** Rows can be selected: the table becomes a grid with aria-selected rows. */
  selectable?: boolean;
}
export function Table({ density = 'list', selectable, className, children, ...rest }: TableProps) {
  return (
    <table role={selectable ? 'grid' : undefined} className={cx('fs-table', 'fs-table-' + density, className)} {...rest}>
      {children}
    </table>
  );
}

export function TableHead({ children, className }: { children: React.ReactNode; className?: string }) {
  return <thead className={className}><tr className="fs-thead-row">{children}</tr></thead>;
}

export interface TableHeaderCellProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  sort?: 'asc' | 'desc' | 'none';
  onSort?: () => void;
}
export function TableHeaderCell({ numeric, sort, onSort, className, children, ...rest }: TableHeaderCellProps) {
  const arrow = sort === 'asc' ? ic(ArrowUp, 12) : sort === 'desc' ? ic(ArrowDown, 12) : null;
  return (
    <th
      scope="col"
      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
      className={cx('fs-th', numeric && 'is-num', className)}
      {...rest}
    >
      {onSort ? <button type="button" className="fs-th-sort" onClick={onSort}>{children}{arrow}</button> : <>{children}{arrow}</>}
    </th>
  );
}

export function TableBody(props: React.ComponentPropsWithRef<'tbody'>) {
  return <tbody {...props} />;
}

export interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement>, Preview {
  /** The row whose details are open. Paints the selected background and a 2px bar in link. */
  selected?: boolean;
  /** Makes the row interactive: click, Enter or Space select it. */
  onSelect?: () => void;
}
export const TableRow = React.forwardRef<HTMLTableRowElement, TableRowProps>(function TableRow(
  { selected, onSelect, className, onClick, onKeyDown, tabIndex, ...rest },
  ref,
) {
  const interactive = !!onSelect;
  return (
    <tr
      ref={ref}
      {...rest}
      aria-selected={interactive ? !!selected : undefined}
      tabIndex={interactive ? (tabIndex ?? -1) : tabIndex}
      className={cx('fs-tr', interactive && 'is-interactive', selected && 'is-selected', className)}
      onClick={(e) => { onClick?.(e); if (!e.defaultPrevented) onSelect?.(); }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (!e.defaultPrevented && interactive && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onSelect!(); }
      }}
    />
  );
});

export interface TableCellProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  /** Right-aligned tabular numbers. */
  numeric?: boolean;
  /** 12px monospace: messages, IDs, timestamps. */
  mono?: boolean;
  muted?: boolean;
  /** One line with an ellipsis. */
  truncate?: boolean;
}
export function TableCell({ numeric, mono, muted, truncate, className, children, ...rest }: TableCellProps) {
  return (
    <td className={cx('fs-td', numeric && 'is-num', mono && 'is-mono', muted && 'is-muted', truncate && 'is-truncate', className)} {...rest}>
      {truncate ? <div className="fs-td-clip">{children}</div> : children}
    </td>
  );
}

/* ───────────────────────── Tabs ───────────────────────── */

export interface TabsProps extends React.ComponentPropsWithoutRef<typeof TabsPrimitive.Root> {}
export function Tabs({ className, ...p }: TabsProps) {
  return <TabsPrimitive.Root className={cx('fs-tabs', className)} {...p} />;
}
export function TabList({ className, ...p }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cx('fs-tablist', className)} {...p} />;
}
export interface TabProps extends React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>, Preview {
  /** A count after the label, such as matching logs. */
  count?: React.ReactNode;
}
export const Tab = React.forwardRef<HTMLButtonElement, TabProps>(function Tab({ className, count, children, ...p }, ref) {
  return (
    <TabsPrimitive.Trigger ref={ref} className={cx('fs-tab', className)} {...p}>
      <span className="fs-tab-label">{children}</span>
      {count != null && <span className="fs-tab-count">{count}</span>}
    </TabsPrimitive.Trigger>
  );
});
export function TabPanel({ className, ...p }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cx('fs-tabpanel', className)} {...p} />;
}

/* ───────────────────────── Tooltip ───────────────────────── */

export interface TooltipProps {
  content: React.ReactNode;
  /** Keyboard shortcut shown after the text. */
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delayDuration?: number;
  /** One focusable element, such as a Button. */
  children: React.ReactElement;
}
export function Tooltip({ content, shortcut, side = 'top', align = 'center', open, defaultOpen, onOpenChange, delayDuration = 400, children }: TooltipProps) {
  const ref = React.useRef<HTMLElement>(null);
  const container = useThemeContainer(ref);
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration} skipDelayDuration={300}>
      <TooltipPrimitive.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <TooltipPrimitive.Trigger asChild ref={ref as any}>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal container={container ?? undefined}>
          <TooltipPrimitive.Content side={side} align={align} sideOffset={6} collisionPadding={8} className="fs-tooltip">
            <span>{content}</span>
            {shortcut && <Kbd>{shortcut}</Kbd>}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

/* ───────────────────────── Side panel ───────────────────────── */

export type PanelWidth = number | `${number}%`;
export interface SidePanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The heading, e.g. the log message. */
  title: React.ReactNode;
  /** A line above the title: status badge, time, service. */
  meta?: React.ReactNode;
  /** Buttons before Close, e.g. previous/next row and copy link. */
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  /** Default 480px; never wider than 70% of its container. */
  width?: PanelWidth;
  /** false keeps focus in the list so J and K keep working. Default true. */
  autoFocus?: boolean;
  /** A drag handle on the left edge (arrow keys too) sets the width, from minWidth to 70% of the container. */
  resizable?: boolean;
  /** Smallest width when resizable. Default 360. */
  minWidth?: number;
  onWidthChange?: (width: number) => void;
  className?: string;
}
export function SidePanel({ open, onOpenChange, title, meta, actions, footer, children, width = 480, autoFocus = true, resizable, minWidth = 360, onWidthChange, className }: SidePanelProps) {
  const [w, setW] = React.useState<PanelWidth>(width);
  const [pixels, setPixels] = React.useState(minWidth);
  React.useEffect(() => { setW(width); }, [width]);
  const ref = React.useRef<HTMLDivElement>(null);
  const maxW = () => { const box = ref.current?.parentElement; return box ? Math.floor(box.clientWidth * 0.7) : 900; };
  React.useLayoutEffect(() => { if (ref.current) setPixels(ref.current.offsetWidth); }, [w, open]);
  const current = () => ref.current?.offsetWidth ?? minWidth;
  const apply = (n: number) => { const v = Math.max(minWidth, Math.min(maxW(), Math.round(n))); setW(v); onWidthChange?.(v); };
  const drag = React.useRef<{ x: number; w: number } | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogPrimitive.Content
        ref={ref}
        className={cx('fs-panel', className)}
        style={{ ['--fs-panel-width' as any]: typeof w === 'number' ? w + 'px' : w }}
        aria-describedby={undefined}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => { if (e.target instanceof HTMLInputElement && e.target.value && ref.current?.contains(e.target)) e.preventDefault(); }}
        onOpenAutoFocus={(e) => { if (!autoFocus) e.preventDefault(); }}
      >
        {resizable && (
          <div
            className="fs-panel-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize details panel"
            aria-valuenow={pixels}
            aria-valuemin={minWidth}
            tabIndex={0}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, w: current() }; }}
            onPointerMove={(e) => { if (drag.current) apply(drag.current.w + (drag.current.x - e.clientX)); }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') { e.preventDefault(); apply(current() + 16); }
              else if (e.key === 'ArrowRight') { e.preventDefault(); apply(current() - 16); }
            }}
          />
        )}
        <header className="fs-panel-header">
          <div className="fs-panel-headline">
            {meta && <div className="fs-panel-meta">{meta}</div>}
            <DialogPrimitive.Title className="fs-panel-title">{title}</DialogPrimitive.Title>
          </div>
          <div className="fs-panel-actions">
            {actions}
            <Tooltip content="Close" shortcut="Esc">
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" iconOnly icon={ic(X)}>Close details</Button>
              </DialogPrimitive.Close>
            </Tooltip>
          </div>
        </header>
        <div className="fs-panel-body">{children}</div>
        {footer && <footer className="fs-panel-footer">{footer}</footer>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Root>
  );
}

/* ───────────────────────── Status badge ───────────────────────── */

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** error and warn are for problems only and always carry their icon. */
  tone?: 'fatal' | 'error' | 'warn' | 'info' | 'neutral';
  size?: 'sm' | 'md';
  /** An icon for info or neutral (fatal, error and warn have fixed ones). */
  icon?: React.ReactNode;
}
export function StatusBadge({ tone = 'neutral', size = 'md', icon, className, children, ...rest }: StatusBadgeProps) {
  const s = size === 'sm' ? 12 : 13;
  const glyph = tone === 'fatal' ? ic(OctagonX, s) : tone === 'error' ? ic(CircleX, s) : tone === 'warn' ? ic(TriangleAlert, s) : icon ?? null;
  return (
    <span className={cx('fs-badge', 'fs-badge-' + tone, 'fs-badge-' + size, className)} {...rest}>
      {glyph}
      <span>{children}</span>
    </span>
  );
}

/* ───────────────────────── Line chart ───────────────────────── */

export interface LineSeries {
  name: string;
  values: Array<number | null>;
  /** Fixed slot 0–7 for this entity (e.g. a service) so it keeps its colour everywhere. Defaults to its index. */
  colorIndex?: number;
  /** A dashed line: tells apart series of one entity that share its colour, such as p50 and p99 beside p95. */
  dashed?: boolean;
  area?: boolean;
}
export interface LineChartProps {
  title?: React.ReactNode;
  /** One timestamp (ms) per value. */
  times: number[];
  series: LineSeries[];
  /** Hides the legend, when something else names the series. */
  hideLegend?: boolean;
  /** Plot height in px, axes included. Default 160. */
  height?: number;
  /** Unit after values in the tooltip and table, e.g. "logs" or "ms". */
  unit?: string;
  formatValue?: (v: number) => string;
  formatTime?: (t: number) => string;
  /** Called with [start, end] in ms after a drag across the plot. */
  onZoom?: (range: [number, number]) => void;
  /** Refetching: keeps the last render at reduced opacity. */
  loading?: boolean;
  emptyMessage?: string;
  /** Controlled crosshair (an index into times), to sync several charts. null hides it. */
  cursorIndex?: number | null;
  onCursorChange?: (index: number | null) => void;
  /** Series names hidden at first (the legend toggles them). */
  defaultHidden?: string[];
  /** A drag in progress, as [startIndex, endIndex]. For documentation. */
  selection?: [number, number] | null;
  /** Names at the line ends when 2–4 series are shown and they don't collide. Default true. */
  endLabels?: boolean;
  /** The "Table" toggle that swaps the plot for its numbers. Default true. */
  tableToggle?: boolean;
  actions?: React.ReactNode;
  /** Moments to mark with a dashed line and a label, e.g. a new service.version. */
  markers?: Array<{ time: number; label: string }>;
  /** Shown in the header while a range is selected (by a drag, or `selection`), after its time span: e.g. Zoom in, View traces, View logs for that time. */
  selectionActions?: React.ReactNode;
  /** 'head' puts the legend in the header row, so charts side by side keep their plots level. Default 'below'. */
  legendPosition?: 'below' | 'head';
  /** Dims every series but this one, e.g. while its table row is pointed at. */
  highlight?: string | null;
  /** IANA time zone for axis labels and tooltips, e.g. "Europe/Copenhagen". Default: the viewer's. */
  timeZone?: string;
  className?: string;
  'aria-label'?: string;
}

const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return +(v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return +(v / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K';
  if (a < 10 && v !== Math.round(v)) return String(+v.toFixed(2));
  return Math.round(v).toLocaleString('en-US');
};
const full = (v: number) => (Math.round(v * 100) / 100).toLocaleString('en-US');
function niceStep(max: number, count: number) {
  const raw = max / count || 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
const MIN = 60000;
const STEPS = [MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, 60 * MIN, 120 * MIN, 180 * MIN, 360 * MIN, 720 * MIN, 1440 * MIN, 2880 * MIN, 10080 * MIN];
const seriesColor = (slot: number) => (slot >= 0 && slot < 8 ? `var(--chart-${slot + 1})` : 'var(--chart-other)');

export function LineChart({
  title, times, series, hideLegend, height = 160, unit, formatValue, formatTime, onZoom, loading, emptyMessage = 'No data in this time range',
  cursorIndex, onCursorChange, defaultHidden, selection, endLabels = true, tableToggle = true, actions, markers = [], selectionActions, legendPosition = 'below', highlight, timeZone, className, 'aria-label': ariaLabel,
}: LineChartProps) {
  const tzFmt = React.useMemo(() => {
    if (!timeZone) return null;
    const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone });
    const hms = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone });
    return { hm: (t: number) => hm.format(t), hms: (t: number) => hms.format(t) };
  }, [timeZone]);
  const long = times.length > 1 && times[times.length - 1]! - times[0]! > 36 * 60 * MIN;
  const tickT = long ? dayMonth : tzFmt ? tzFmt.hm : hhmm;
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(640);
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set(defaultHidden ?? []));
  const [ownCursor, setOwnCursor] = React.useState<number | null>(null);
  const [drag, setDrag] = React.useState<[number, number] | null>(null);
  const [table, setTable] = React.useState(false);
  const [announce, setAnnounce] = React.useState('');
  const kbd = React.useRef(false);
  const fmtV = formatValue ?? compact;
  const exact = formatValue ?? full;
  const fmtT = formatTime ?? (tzFmt ? tzFmt.hms : hhmmss);
  const uid = React.useId().replace(/:/g, '');

  React.useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const set = () => setWidth(Math.max(240, Math.floor(el.getBoundingClientRect().width)));
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const controlled = cursorIndex !== undefined;
  const cursor = controlled ? cursorIndex : ownCursor;
  const setCursor = (i: number | null) => { if (!controlled) setOwnCursor(i); onCursorChange?.(i); };

  const slots = series.map((s, i) => s.colorIndex ?? i);
  const visible = series.map((s, i) => ({ s, i, slot: slots[i]! })).filter((v) => !hidden.has(v.s.name));
  const n = times.length;
  const hasData = n > 0 && visible.some((v) => v.s.values.some((x) => x != null));

  let yMax = 0;
  for (const v of visible) for (const x of v.s.values) if (x != null && x > yMax) yMax = x;
  const step = niceStep(yMax || 1, 4);
  const top = Math.max(step * Math.ceil((yMax || 1) / step), step);
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(t);

  const labelsOn = endLabels && visible.length >= 2 && visible.length <= 4 && hasData;
  const longest = labelsOn ? Math.max(...visible.map((v) => v.s.name.length)) : 0;
  const M = { top: 8, right: labelsOn ? Math.min(160, 14 + longest * 6.4) : 12, bottom: 22, left: 8 + Math.max(...ticks.map((t) => fmtV(t).length)) * 6.6 + 6 };
  const pw = Math.max(40, width - M.left - M.right);
  const ph = height - M.top - M.bottom;
  const x = (i: number) => M.left + (n <= 1 ? pw / 2 : (i / (n - 1)) * pw);
  const y = (v: number) => M.top + ph - (v / top) * ph;

  // end labels: skip all if any two collide
  let ends: Array<{ name: string; yy: number; slot: number }> = [];
  if (labelsOn) {
    ends = visible.map((v) => {
      let j = n - 1; while (j > 0 && v.s.values[j] == null) j--;
      return { name: v.s.name, yy: y(v.s.values[j] ?? 0), slot: v.slot };
    }).sort((a, b) => a.yy - b.yy);
    for (let k = 1; k < ends.length; k++) if (ends[k]!.yy - ends[k - 1]!.yy < 13) { ends = []; break; }
  }

  // time ticks
  const span = n > 1 ? times[n - 1]! - times[0]! : 0;
  const maxTicks = Math.max(2, Math.floor(pw / 84));
  const tstep = STEPS.find((s) => span / s <= maxTicks) ?? STEPS[STEPS.length - 1]!;
  const tTicks: number[] = [];
  if (n > 1) {
    const off = new Date(times[0]!).getTimezoneOffset() * MIN;
    let t = Math.ceil((times[0]! - off) / tstep) * tstep + off;
    for (; t <= times[n - 1]!; t += tstep) tTicks.push(t);
  }
  const tx = (t: number) => M.left + (span ? ((t - times[0]!) / span) * pw : pw / 2);

  const path = (vals: Array<number | null>) => {
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
      pen = true;
    });
    return d;
  };

  const areaPath = (vals: Array<number | null>) => {
    let d = '', from = -1;
    for (let i = 0; i <= vals.length; i++) {
      const v = vals[i];
      if (v != null) {
        d += (from < 0 ? `M${x(i).toFixed(1)} ${y(0).toFixed(1)}` : '') + `L${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
        if (from < 0) from = i;
      } else if (from >= 0) {
        d += `L${x(i - 1).toFixed(1)} ${y(0).toFixed(1)}Z`;
        from = -1;
      }
    }
    return d;
  };

  const idxAt = (clientX: number) => {
    const r = wrapRef.current!.querySelector('svg')!.getBoundingClientRect();
    const px = clientX - r.left - M.left;
    return Math.max(0, Math.min(n - 1, Math.round((px / pw) * (n - 1))));
  };

  const describe = (i: number) =>
    fmtT(times[i]!) + ': ' + visible.map((v) => `${v.s.name} ${v.s.values[i] == null ? 'no data' : exact(v.s.values[i]!) + (unit ? ' ' + unit : '')}`).join(', ');

  const onKey = (e: React.KeyboardEvent) => {
    if (!hasData) return;
    let i = cursor ?? n - 1;
    if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
    else if (e.key === 'ArrowRight') i = Math.min(n - 1, i + 1);
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = n - 1;
    else if (e.key === 'Escape') { if (cursor != null) { e.stopPropagation(); setCursor(null); } return; }
    else return;
    e.preventDefault();
    kbd.current = true;
    setCursor(i);
    setAnnounce(describe(i));
  };

  const sel = drag ?? selection ?? null;
  const showCursor = cursor != null && hasData && !drag;
  const flip = showCursor && x(cursor!) > M.left + pw * 0.6;

  const legend = !hideLegend && series.length > 1 && (
    <div className="fs-legend" role="group" aria-label="Series">
      {series.map((s, i) => {
        const off = hidden.has(s.name);
        return (
          <button
            key={s.name}
            type="button"
            className={cx('fs-legend-item', off && 'is-off')}
            aria-pressed={!off}
            onClick={() => setHidden((h) => { const nh = new Set(h); off ? nh.delete(s.name) : nh.add(s.name); return nh; })}
          >
            <span className={cx('fs-key', s.dashed && 'is-dashed')} style={{ ['--fs-key-c' as any]: seriesColor(slots[i]!), background: s.dashed ? undefined : seriesColor(slots[i]!) }} />
            {s.name}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={cx('fs-chart', loading && 'is-loading', className)} aria-busy={loading || undefined}>
      {(title || tableToggle || actions || (legend && legendPosition === 'head')) && (
        <div className="fs-chart-head">
          {title && <div className="fs-chart-title" id={'fs-ct' + uid}>{title}</div>}
          {legendPosition === 'head' && legend}
          <div className="fs-chart-actions">
            {sel && selectionActions && !drag && !table && (
              <div className="fs-chart-selbar" role="group" aria-label="Selected time">
                <span className="fs-chart-selbar-time">{tickT(times[Math.min(sel[0], sel[1])]!)}–{tickT(times[Math.max(sel[0], sel[1])]!)}</span>
                {selectionActions}
              </div>
            )}
            {actions}
            {tableToggle && (
              <Button size="sm" variant="ghost" icon={ic(table ? ChartLine : Table2)} pressed={table} onClick={() => setTable((t) => !t)}>
                {table ? 'Chart' : 'Table'}
              </Button>
            )}
          </div>
        </div>
      )}
      {legendPosition !== 'head' && legend}
      {table ? (
        <div className="fs-chart-table" style={{ maxHeight: height + 40 }}>
          <Table density="list" aria-labelledby={title ? 'fs-ct' + uid : undefined} aria-label={title ? undefined : ariaLabel}>
            <TableHead>
              <TableHeaderCell>Time</TableHeaderCell>
              {visible.map((v) => <TableHeaderCell key={v.s.name} numeric>{v.s.name}</TableHeaderCell>)}
            </TableHead>
            <TableBody>
              {times.map((t, i) => (
                <TableRow key={t}>
                  <TableCell mono muted>{fmtT(t)}</TableCell>
                  {visible.map((v) => <TableCell key={v.s.name} numeric>{v.s.values[i] == null ? '–' : exact(v.s.values[i]!)}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div
          ref={wrapRef}
          className="fs-chart-plot"
          tabIndex={hasData ? 0 : -1}
          role="group"
          aria-roledescription="line chart"
          aria-labelledby={title ? 'fs-ct' + uid : undefined}
          aria-label={title ? undefined : ariaLabel}
          aria-describedby={'fs-ch' + uid}
          onKeyDown={onKey}
              onBlur={() => { if (kbd.current) { kbd.current = false; setCursor(null); } }}
        >
          <span id={'fs-ch' + uid} className="fs-sr">
            {hasData ? `${visible.length} series over ${fmtT(times[0]!)} to ${fmtT(times[n - 1]!)}. Arrow keys read values${onZoom ? '; drag to zoom' : ''}.` : emptyMessage}
          </span>
          <svg width={width} height={height} className="fs-chart-svg" aria-hidden="true">
            <defs><clipPath id={'fs-clip' + uid}><rect x={M.left} y={M.top - 4} width={pw} height={ph + 8} /></clipPath></defs>
            {ticks.map((t) => (
              <g key={t}>
                <line className="fs-grid" x1={M.left} x2={M.left + pw} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
                {hasData && <text className="fs-tick" x={M.left - 6} y={y(t)} dy="0.32em" textAnchor="end">{fmtV(t)}</text>}
              </g>
            ))}
            {tTicks.map((t) => (
              <text key={t} className="fs-tick" x={tx(t)} y={height - 6} textAnchor="middle">{tickT(t)}</text>
            ))}
            {sel && (
              <g className="fs-brush">
                <rect x={x(Math.min(sel[0], sel[1]))} y={M.top} width={Math.max(1, Math.abs(x(sel[1]) - x(sel[0])))} height={ph} />
                <line x1={x(sel[0])} x2={x(sel[0])} y1={M.top} y2={M.top + ph} />
                <line x1={x(sel[1])} x2={x(sel[1])} y1={M.top} y2={M.top + ph} />
              </g>
            )}
            {span > 0 && markers.filter((m) => m.time >= times[0]! && m.time <= times[n - 1]!).map((m) => (
              <g key={m.time + m.label} className="fs-marker">
                <line x1={Math.round(tx(m.time)) + 0.5} x2={Math.round(tx(m.time)) + 0.5} y1={M.top} y2={M.top + ph} />
                <text x={tx(m.time) + 4} y={M.top + 10}>{m.label}</text>
              </g>
            ))}
            {hasData && (
              <g clipPath={`url(#fs-clip${uid})`}>
                {visible.filter((v) => v.s.area).map((v) => <path key={v.s.name} className="fs-area" d={areaPath(v.s.values)} style={{ fill: seriesColor(v.slot) }} />)}
                {visible.map((v) => <path key={v.s.name} className="fs-line" d={path(v.s.values)} style={{ stroke: seriesColor(v.slot), strokeDasharray: v.s.dashed ? '5 3' : undefined, opacity: highlight && highlight !== v.s.name ? 0.15 : undefined }} />)}
              </g>
            )}
            {ends.map((e) => (
              <text key={e.name} className="fs-end" x={M.left + pw + 6} y={e.yy} dy="0.32em">{e.name}</text>
            ))}
            {showCursor && (
              <g>
                <line className="fs-cross" x1={Math.round(x(cursor!)) + 0.5} x2={Math.round(x(cursor!)) + 0.5} y1={M.top} y2={M.top + ph} />
                {visible.map((v) => v.s.values[cursor!] == null ? null : (
                  <circle key={v.s.name} className="fs-dot" cx={x(cursor!)} cy={y(v.s.values[cursor!]!)} r={4} style={{ fill: seriesColor(v.slot) }} />
                ))}
              </g>
            )}
            {!hasData && <text className="fs-empty" x={M.left + pw / 2} y={M.top + ph / 2} textAnchor="middle" dy="0.32em">{emptyMessage}</text>}
            {hasData && (
              <rect
                className="fs-hit"
                x={M.left} y={M.top} width={pw} height={ph}
                onPointerMove={(e) => {
                  const i = idxAt(e.clientX);
                  kbd.current = false;
                  if (drag) setDrag([drag[0], i]);
                  else if (i !== cursor) setCursor(i);
                }}
                onPointerLeave={() => { if (!drag) setCursor(null); }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !onZoom) return;
                  (e.target as Element).setPointerCapture(e.pointerId);
                  const i = idxAt(e.clientX);
                  setDrag([i, i]);
                }}
                onPointerUp={(e) => {
                  if (!drag) return;
                  const a = Math.min(drag[0], drag[1]), b = Math.max(drag[0], drag[1]);
                  setDrag(null);
                  setCursor(idxAt(e.clientX));
                  if (b > a) onZoom?.([times[a]!, times[b]!]);
                }}
                onPointerCancel={() => setDrag(null)}
              />
            )}
          </svg>
          {showCursor && (
            <div className={cx('fs-chart-tip', flip && 'is-flipped')} style={flip ? { right: width - x(cursor!) + 12 } : { left: x(cursor!) + 12 }} aria-hidden="true">
              <div className="fs-chart-tip-time">{fmtT(times[cursor!]!)}</div>
              {visible.map((v) => (
                <div key={v.s.name} className="fs-chart-tip-row">
                  <span className={cx('fs-key', v.s.dashed && 'is-dashed')} style={{ ['--fs-key-c' as any]: seriesColor(v.slot), background: v.s.dashed ? undefined : seriesColor(v.slot) }} />
                  <span className="fs-chart-tip-val">{v.s.values[cursor!] == null ? '–' : exact(v.s.values[cursor!]!)}{unit ? <span className="fs-chart-tip-unit"> {unit}</span> : null}</span>
                  <span className="fs-chart-tip-name">{v.s.name}</span>
                </div>
              ))}
            </div>
          )}
          <div className="fs-sr" aria-live="polite">{announce}</div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Segmented control ───────────────────────── */

export interface SegmentedOption {
  value: string;
  label: React.ReactNode;
  /** A count after the label, e.g. matching logs. */
  count?: React.ReactNode;
  /** A leading icon at 14px (12px at size sm). */
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Documentation only: forces a look (hover, focus) on this option. */
  preview?: string;
}
export interface SegmentedControlProps {
  options: SegmentedOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** md is 28px (control-md), sm is 24px (control-sm). */
  size?: 'sm' | 'md';
  /** Required: names the choice, e.g. "Trace view". */
  'aria-label': string;
  className?: string;
}
/** Two to four mutually exclusive views of the same thing, side by side. A radio group: arrow keys move and choose. */
export function SegmentedControl({ options, value, defaultValue, onValueChange, size = 'md', className, 'aria-label': label }: SegmentedControlProps) {
  const [inner, setInner] = React.useState(defaultValue ?? options[0]?.value);
  const current = value ?? inner;
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const focusIndex = options.findIndex((o) => o.value === current && !o.disabled);
  const tabStop = focusIndex >= 0 ? focusIndex : enabled[0];
  const choose = (v: string) => { if (value === undefined) setInner(v); onValueChange?.(v); };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    let pos = enabled.indexOf(i);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') pos = (pos + 1) % enabled.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') pos = (pos - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') pos = 0;
    else if (e.key === 'End') pos = enabled.length - 1;
    else return;
    e.preventDefault();
    const j = enabled[pos]!;
    refs.current[j]?.focus();
    choose(options[j]!.value);
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx('fs-seg', 'fs-seg-' + size, className)}>
      {options.map((o, i) => {
        const on = o.value === current;
        return (
          <button
            key={o.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={i === tabStop ? 0 : -1}
            disabled={o.disabled}
            data-preview={o.preview}
            className="fs-seg-item"
            onClick={() => choose(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.icon}
            <span>{o.label}</span>
            {o.count != null && <span className="fs-seg-count">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────────────────── Span bar ───────────────────────── */

export interface SpanBarProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'content'> {
  /** The operation or route, e.g. "POST /payments/authorize". */
  name: string;
  /** The service that owns the span. Always named: after the label, and in the accessible name. */
  service: string;
  /** The duration as shown, e.g. "2.00 s". */
  duration: string;
  /** The service's fixed slot: 0 is chart-1 … 7 is chart-8. Services use only 0, 2, 6, 4, 5 (blue, green, violet, pink, forest). */
  colorIndex: number;
  /** origin: the error started in this span (full error style). passed: it only passed on a child's error (a quiet mark). */
  error?: 'origin' | 'passed';
  /** The span whose details are open: a 2px link outline. */
  selected?: boolean;
  /** label: name, then service and duration (flame graph). duration: the duration only (waterfall, where the name has its own column). none: no text, for spans too short to read. */
  content?: 'label' | 'duration' | 'none';
  /** Called on click, Enter or Space. */
  onSelect?: () => void;
  /** Recedes while other spans are highlighted (a legend service, Find span matches): faint ground and edge, muted text. */
  dimmed?: boolean;
  /** One of the highlighted spans: a 1px text-coloured outline, so even grey services stand out. */
  highlighted?: boolean;
  /** Replaces the tooltip and accessible name, e.g. the list of spans in a merged bar. */
  tooltip?: string;
  /** Bar height in px. Default 28 (flame graph); 20 in a 28px waterfall row, centred, leaving room for the selected outline. */
  height?: number;
  /** A group of repeated sibling spans shown as one bar, e.g. 6 for "SELECT prices × 6". duration is then the group's total. */
  count?: number;
  /** Documentation only: forces a look (hover, focus). */
  'data-preview'?: string;
}
/** One span in a flame graph or waterfall, tinted with its service's colour. Place it in a positioned box that sets its start and width. */
export const SpanBar = React.forwardRef<HTMLButtonElement, SpanBarProps>(function SpanBar(
  { name, service, duration, colorIndex, error, selected, content = 'label', onSelect, onClick, dimmed, highlighted, tooltip, count, height, className, style, ...rest },
  ref,
) {
  const errText = error === 'origin' ? ', error started here' : error === 'passed' ? ', passed on an error from a child span' : '';
  const grouped = count != null && count > 1;
  const label = grouped ? `${name} × ${count}` : name;
  const full = tooltip ?? `${label} ${service} · ${duration}${errText}`;
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      aria-pressed={selected ?? false}
      aria-label={full}
      title={full}
      onClick={(e) => { onClick?.(e); if (!e.defaultPrevented) onSelect?.(); }}
      className={cx('fs-span', content === 'none' && 'fs-span-bare', error && 'is-err-' + error, selected && 'is-selected', dimmed && 'is-dimmed', highlighted && !dimmed && 'is-highlighted', grouped && 'is-group', className)}
      style={{ ['--fs-span-c' as any]: seriesColor(colorIndex), ...(height ? { height } : null), ...style }}
    >
      {content !== 'none' && error === 'origin' && <span className="fs-span-origin">{ic(CircleX, 12)}</span>}
      {content !== 'none' && error === 'passed' && <span className="fs-span-passed">{ic(CircleX, 12)}</span>}
      {content === 'label' && <span className="fs-span-name">{label}</span>}
      {/* The space keeps the words apart for screen readers. */}{' '}
      {content === 'label' && <span className="fs-span-meta">{service} · {duration}</span>}
      {content === 'duration' && <span className="fs-span-meta">{duration}</span>}
    </button>
  );
});

/* ───────────────────────── Approximate label ───────────────────────── */

export interface ApproximateLabelProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Why the match is approximate. Shown on hover and read by screen readers. */
  reason?: string;
}
/** Marks a log or other item that was matched by service and time instead of by trace or span ID. */
export function ApproximateLabel({ reason = 'Matched by service and time: this log has no trace ID', className, ...rest }: ApproximateLabelProps) {
  return (
    <span className={cx('fs-approx', className)} title={reason} {...rest}>
      <span aria-hidden="true">≈</span>
      <span>approx.</span>
      <span className="fs-sr">{reason}</span>
    </span>
  );
}

/* ───────────────────────── Service legend ───────────────────────── */

export interface LegendService {
  name: string;
  /** The service's fixed slot (0 chart-1 … 7 chart-8; 8 and up chart-other grey). */
  colorIndex: number;
  /** Optional count after the name, e.g. spans in this trace. */
  count?: React.ReactNode;
}
export interface ServiceLegendProps {
  services: LegendService[];
  /** The service kept highlighted by a click, or null. */
  value?: string | null;
  onValueChange?: (name: string | null) => void;
  /** Called while a service is pointed at or focused (null when that ends), so the graph can highlight it before any click. */
  onPreviewChange?: (name: string | null) => void;
  /** Default "Services". */
  'aria-label'?: string;
  className?: string;
}
/** Names each service beside its colour. Pointing at or focusing one highlights its spans; clicking keeps it on. */
export function ServiceLegend({ services, value = null, onValueChange, onPreviewChange, className, 'aria-label': label = 'Services' }: ServiceLegendProps) {
  const [preview, setPreview] = React.useState<string | null>(null);
  const show = (n: string | null) => { setPreview(n); onPreviewChange?.(n); };
  const active = preview ?? value;
  return (
    <ul aria-label={label} className={cx('fs-svclegend', active && 'has-active', className)}>
      {services.map((s) => (
        <li key={s.name}>
          <button
            type="button"
            aria-pressed={value === s.name}
            className={cx('fs-svclegend-item', s.name === active && 'is-active')}
            onMouseEnter={() => show(s.name)}
            onMouseLeave={() => show(null)}
            onFocus={() => show(s.name)}
            onBlur={() => show(null)}
            onClick={() => onValueChange?.(value === s.name ? null : s.name)}
          >
            <span className="fs-svclegend-dot" style={{ background: seriesColor(s.colorIndex) }} aria-hidden="true" />
            <span>{s.name}</span>
            {s.count != null && <span className="fs-svclegend-count">{s.count}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── Environment select ───────────────────────── */

export interface EnvironmentSelectProps {
  /** A deployment.environment.name value as found in the data, NOT_SET, or "all". */
  value: string;
  onValueChange?: (value: string) => void;
  /** The deployment.environment.name values found in the data, as written there (e.g. "prod", "staging"). */
  environments: string[];
  /** Data without deployment.environment.name exists: adds "Not set" (value EnvironmentSelect.NOT_SET). Default true. */
  includeNotSet?: boolean;
  size?: 'sm' | 'md';
  /** Trigger width. Default 184px. */
  width?: number | string;
  open?: boolean;
  defaultOpen?: boolean;
  className?: string;
}
/** The deployment.environment.name a list page shows. One per page, in the top bar; never mix environments silently. */
export const ENV_NOT_SET = '__not_set__';
export function EnvironmentSelect({ value, onValueChange, environments = [], includeNotSet = true, size = 'md', width = 184, open, defaultOpen, className }: EnvironmentSelectProps) {
  const options: SelectOption[] = environments.map((e) => ({ value: e, label: e }));
  if (includeNotSet) options.push({ value: ENV_NOT_SET, label: 'Not set', hint: 'no environment' });
  options.push({ value: 'all', label: 'All environments', hint: 'names each' });
  return (
    <Select
      options={options}
      value={value}
      onValueChange={onValueChange}
      size={size}
      width={width}
      icon={ic(Layers)}
      aria-label="Environment (deployment.environment.name)"
      open={open}
      defaultOpen={defaultOpen}
      className={className}
    />
  );
}

/* ───────────────────────── Attribute list ───────────────────────── */

export interface Attribute { key: string; value: string | number | boolean | null }
export interface AttributeGroup {
  /** "Span attributes", "Log attributes" or "Resource". */
  title: string;
  /** The key this group has in View raw, e.g. "attributes" or "resource". */
  jsonKey: string;
  attributes: Attribute[];
}
export interface AttributeListProps {
  groups: AttributeGroup[];
  /** Filter on (exclude false) or exclude (true) a value. */
  onFilter?: (key: string, value: string, exclude: boolean, group: string) => void;
  onCopy?: (key: string, value: string) => void;
  /** Keys whose value opens something, e.g. trace_id. */
  onOpen?: Record<string, () => void>;
  /** Show the search field from this many attributes. Default 12. */
  searchFrom?: number;
  defaultRaw?: boolean;
  defaultQuery?: string;
  /** Documentation only: shows one row's actions as if hovered. */
  previewKey?: string;
  className?: string;
}
/** Attributes in groups (what happened, then what produced it), each value copyable, filterable and excludable, with search and a raw JSON view. */
export function AttributeList({ groups, onFilter, onCopy, onOpen, searchFrom = 12, defaultRaw = false, defaultQuery = '', previewKey, className }: AttributeListProps) {
  const [raw, setRaw] = React.useState(defaultRaw);
  const [query, setQuery] = React.useState(defaultQuery);
  const [said, setSaid] = React.useState('');
  const total = groups.reduce((n, g) => n + g.attributes.length, 0);
  const q = query.trim().toLowerCase();
  const str = (v: Attribute['value']) => (v == null ? 'null' : String(v));
  const json = React.useMemo(() => {
    const o: Record<string, Record<string, Attribute['value']>> = {};
    groups.forEach((g) => { o[g.jsonKey] = {}; g.attributes.forEach((a) => { o[g.jsonKey]![a.key] = a.value; }); });
    return JSON.stringify(o, null, 2);
  }, [groups]);
  const copy = (text: string, what: string, key?: string) => {
    try { navigator.clipboard?.writeText(text); } catch (e) { /* not allowed here */ }
    if (key) onCopy?.(key, text);
    setSaid(what + ' copied');
  };
  return (
    <div className={cx('fs-attrs', className)}>
      <div className="fs-attrs-bar">
        {total >= searchFrom && !raw && (
          <Input size="sm" icon={ic(Search, 12)} placeholder={`Filter ${total} attributes`} aria-label="Filter attributes" value={query} onChange={(e) => setQuery(e.target.value)} wrapperClassName="fs-attrs-search" />
        )}
        <span className="fs-attrs-grow" />
        {raw && <Button size="sm" variant="ghost" icon={ic(Copy, 12)} onClick={() => copy(json, 'JSON')}>Copy JSON</Button>}
        <Button size="sm" variant="ghost" icon={ic(Braces, 12)} pressed={raw} onClick={() => setRaw(!raw)}>View raw</Button>
      </div>
      {raw ? (
        <pre className="fs-attrs-raw" tabIndex={0} aria-label="Attributes as JSON">{json}</pre>
      ) : (
        groups.map((g) => {
          const rows = g.attributes.filter((a) => !q || a.key.toLowerCase().includes(q) || str(a.value).toLowerCase().includes(q));
          return (
            <section key={g.jsonKey} className="fs-attrs-group" aria-label={g.title}>
              <h4 className="fs-attrs-title">{g.title}<span className="fs-attrs-count">{q ? `${rows.length} of ${g.attributes.length}` : g.attributes.length}</span></h4>
              {rows.length === 0 ? <p className="fs-attrs-none">No attributes match.</p> : (
                <dl className="fs-attrs-rows">
                  {rows.map((a) => {
                    const v = str(a.value), open = onOpen?.[a.key];
                    return (
                      <div key={a.key} className={cx('fs-attr', previewKey === a.key && 'is-preview')}>
                        <dt title={a.key}>{a.key}</dt>
                        <dd>{open ? <button type="button" className="fs-attr-link" onClick={open}>{v}</button> : v}</dd>
                        <dd className="fs-attr-acts">
                          <Tooltip content="Copy value"><Button size="sm" variant="ghost" iconOnly icon={ic(Copy, 12)} onClick={() => copy(v, a.key, a.key)}>Copy {a.key}</Button></Tooltip>
                          {onFilter && <Tooltip content={`Filter on ${a.key}`}><Button size="sm" variant="ghost" iconOnly icon={ic(Plus, 12)} onClick={() => onFilter(a.key, v, false, g.jsonKey)}>Filter on {a.key}</Button></Tooltip>}
                          {onFilter && <Tooltip content={`Exclude ${a.key}`}><Button size="sm" variant="ghost" iconOnly icon={ic(Minus, 12)} onClick={() => onFilter(a.key, v, true, g.jsonKey)}>Exclude {a.key}</Button></Tooltip>}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </section>
          );
        })
      )}
      <div className="fs-sr" aria-live="polite">{said}</div>
    </div>
  );
}

/* ───────────────────────── Stack trace ───────────────────────── */

export interface StackTraceProps {
  /** exception.type, e.g. "java.net.http.HttpTimeoutException". */
  type: string;
  /** exception.message. */
  message?: string;
  /** exception.stacktrace, line breaks kept. */
  stacktrace: string;
  /** Lines shown before "Show all". Default 8. */
  collapsedLines?: number;
  defaultExpanded?: boolean;
  /** From a setting that says which code is yours (e.g. "com.fjordshop."): those frames are semibold and other frames muted. Without it every line looks the same. */
  highlight?: string;
  /** Start with long lines wrapped. Default false: lines scroll sideways. */
  defaultWrap?: boolean;
  className?: string;
}
/** An exception: type and message first, then the stack trace in mono with line breaks kept, collapsed when long, with a copy button. */
export function StackTrace({ type, message, stacktrace, collapsedLines = 8, defaultExpanded = false, highlight, defaultWrap = false, className }: StackTraceProps) {
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [wrap, setWrap] = React.useState(defaultWrap);
  const [copied, setCopied] = React.useState(false);
  const lines = stacktrace.replace(/\s+$/, '').split('\n');
  const long = lines.length > collapsedLines + 2;
  const shown = long && !expanded ? lines.slice(0, collapsedLines) : lines;
  const uid = React.useId().replace(/:/g, '');
  const kind = (l: string) => {
    if (!highlight) return '';
    const t = l.trim();
    if (/^Caused by:/.test(t)) return 'is-cause';
    if (highlight && l.includes(highlight)) return 'is-own';
    if (/^at |^\.\.\. \d+ more/.test(t)) return 'is-lib';
    return '';
  };
  return (
    <div className={cx('fs-exc', className)}>
      <div className="fs-exc-head">
        <span className="fs-exc-type">{ic(CircleX, 14)}<span>{type}</span></span>
        <span className="fs-exc-tools">
        <Button size="sm" variant="ghost" icon={ic(WrapText, 12)} pressed={wrap} onClick={() => setWrap(!wrap)}>Wrap lines</Button>
        <Tooltip content={copied ? 'Copied' : 'Copy type, message and stack trace'}>
          <Button size="sm" variant="ghost" icon={ic(copied ? Check : Copy, 12)} onClick={() => { try { navigator.clipboard?.writeText(type + (message ? ': ' + message : '') + '\n' + stacktrace); } catch (e) { /* not allowed here */ } setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
        </Tooltip>
        </span>
      </div>
      {message && <p className="fs-exc-msg">{message}</p>}
       <pre id={'fs-exc' + uid} className={cx('fs-exc-stack', wrap && 'is-wrapped')} tabIndex={0} aria-label="Stack trace">
        {shown.map((l, i) => <span key={i} className={cx('fs-exc-line', kind(l))}>{l + '\n'}</span>)}
      </pre>
      {long && (
        <button type="button" className="fs-exc-more" aria-expanded={expanded} aria-controls={'fs-exc' + uid} onClick={() => setExpanded(!expanded)}>
          {ic(expanded ? ChevronUp : ChevronDown, 12)}{expanded ? 'Show fewer lines' : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}

/* ───────────────────────── Checkbox ───────────────────────── */

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  /** Some but not all children are checked. */
  indeterminate?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** The label; the whole row is clickable. */
  children?: React.ReactNode;
  /** Documentation only: forces a look (hover, focus). */
  'data-preview'?: string;
}
/** A native checkbox, drawn with the system's tokens. */
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { indeterminate, onCheckedChange, onChange, children, className, style, 'data-preview': preview, ...rest },
  ref,
) {
  const inner = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => { if (inner.current) inner.current.indeterminate = !!indeterminate; }, [indeterminate]);
  return (
    <label className={cx('fs-check', rest.disabled && 'is-disabled', className)} style={style} data-preview={preview}>
      <input
        ref={(el) => { inner.current = el; if (typeof ref === 'function') ref(el); else if (ref) (ref as any).current = el; }}
        type="checkbox"
        className="fs-check-input"
        onChange={(e) => { onChange?.(e); onCheckedChange?.(e.target.checked); }}
        {...rest}
      />
      <span className="fs-check-box" aria-hidden="true">{indeterminate ? ic(Minus, 12) : ic(Check, 12)}</span>
      {children != null && <span className="fs-check-label">{children}</span>}
    </label>
  );
});

/* ───────────────────────── Filter list ───────────────────────── */

export interface FilterValue {
  value: string;
  /** Shown instead of value. */
  label?: React.ReactNode;
  count: number;
  checked?: boolean;
  /** A service: its slot's 8px dot before the name. */
  colorIndex?: number;
  /** A level or status: shown as its StatusBadge. */
  tone?: 'fatal' | 'error' | 'warn' | 'info' | 'neutral';
  /** Monospace value: IDs, pod names, versions. */
  mono?: boolean;
}
export interface FilterGroup {
  /** The field, e.g. "service.name". */
  key: string;
  /** Heading. Use the field name unless several fields are combined (then a plain name such as "Level"). */
  title: string;
  /** Explains a combined field, e.g. "severity_text and severity_number". */
  hint?: string;
  values: FilterValue[];
  /** Start folded. */
  defaultFolded?: boolean;
}
export interface FilterListProps {
  groups: FilterGroup[];
  onToggle?: (key: string, value: string, checked: boolean) => void;
  /** The whole list folded into a 40px rail. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Values shown per group before "Show all". Default 6. */
  visible?: number;
  /** Default 232px. */
  width?: number;
  className?: string;
}
/** Filters with counts down the left of an explorer: each field a group, each value a checkbox with its count. The list folds into a rail. */
export function FilterList({ groups, onToggle, collapsed = false, onCollapsedChange, visible = 6, width = 232, className }: FilterListProps) {
  const [folded, setFolded] = React.useState<Record<string, boolean>>({});
  const [all, setAll] = React.useState<Record<string, boolean>>({});
  const active = groups.reduce((n, g) => n + g.values.filter((v) => v.checked).length, 0);
  const fmt = (n: number) => n.toLocaleString('en-US');
  if (collapsed) {
    return (
      <aside className={cx('fs-filters', 'is-collapsed', className)} aria-label="Filters">
        <Tooltip content="Show filters" side="right">
          <Button variant="ghost" iconOnly icon={ic(ListFilter)} aria-expanded={false} onClick={() => onCollapsedChange?.(false)}>Show filters</Button>
        </Tooltip>
        {active > 0 && <span className="fs-filters-active" aria-label={active + ' active'}>{active}</span>}
      </aside>
    );
  }
  return (
    <aside className={cx('fs-filters', className)} aria-label="Filters" style={{ width }}>
      <div className="fs-filters-head">
        <span>Filters</span>
        {onCollapsedChange && (
          <Tooltip content="Hide filters">
            <Button size="sm" variant="ghost" iconOnly icon={ic(PanelLeftClose, 12)} aria-expanded={true} onClick={() => onCollapsedChange(true)}>Hide filters</Button>
          </Tooltip>
        )}
      </div>
      {groups.map((g) => {
        const isFolded = folded[g.key] ?? !!g.defaultFolded;
        const vals = all[g.key] ? g.values : g.values.slice(0, visible);
        const gid = 'fs-fg-' + g.key.replace(/[^a-z0-9]/gi, '-');
        return (
          <section key={g.key} className="fs-filters-group">
            <h3 className="fs-filters-title">
              <button type="button" aria-expanded={!isFolded} aria-controls={gid} onClick={() => setFolded({ ...folded, [g.key]: !isFolded })}>
                {ic(isFolded ? ChevronRight : ChevronDown, 12)}<span>{g.title}</span>
              </button>
            </h3>
            {!isFolded && (
              <div id={gid}>
                {g.hint && <p className="fs-filters-hint">{g.hint}</p>}
                <ul className="fs-filters-values">
                  {vals.map((v) => (
                    <li key={v.value}>
                      <Checkbox checked={!!v.checked} disabled={v.count === 0 && !v.checked} onCheckedChange={(c) => onToggle?.(g.key, v.value, c)}>
                        <span className="fs-filters-label">
                          {v.colorIndex != null && <span className="fs-filters-dot" style={{ background: seriesColor(v.colorIndex) }} aria-hidden="true" />}
                          {v.tone ? <StatusBadge tone={v.tone} size="sm">{v.label ?? v.value}</StatusBadge> : <span className={cx('fs-filters-text', v.mono && 'is-mono')} title={v.value}>{v.label ?? v.value}</span>}
                        </span>
                        <span className="fs-filters-count">{fmt(v.count)}</span>
                      </Checkbox>
                    </li>
                  ))}
                </ul>
                {g.values.length > visible && (
                  <button type="button" className="fs-filters-more" onClick={() => setAll({ ...all, [g.key]: !all[g.key] })}>
                    {all[g.key] ? 'Show fewer' : `Show all ${g.values.length}`}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </aside>
  );
}

/* ───────────────────────── Volume chart ───────────────────────── */

export interface VolumeSeries {
  name: string;
  /** One count per bucket. */
  values: number[];
  /** error and warn for problems (status colours); neutral (chart-other grey) for everything else, OK included. */
  tone: 'error' | 'warn' | 'neutral';
}
export interface VolumeMarker {
  /** Bucket index. */
  index: number;
  /** Shown in the tooltip, e.g. "FATAL". */
  label: string;
  count?: number;
}
export interface VolumeChartProps {
  title?: React.ReactNode;
  /** Bucket start times (ms). */
  times: number[];
  /** Bottom to top. Problems go on top, where they are seen first. */
  series: VolumeSeries[];
  /** Rare events too small to see as a bar (FATAL): an octagon above the bucket. */
  markers?: VolumeMarker[];
  markerName?: string;
  /** A time to mark with a 2px link line, e.g. the open log. */
  cursor?: number | null;
  /** Plot height, default 96. */
  height?: number;
  /** "logs", "spans". */
  unit?: string;
  formatTime?: (t: number) => string;
  /** Called with [start, end] in ms after a drag across the bars. */
  onZoom?: (range: [number, number]) => void;
  actions?: React.ReactNode;
  className?: string;
}
const volColor = (t: VolumeSeries['tone']) => (t === 'error' ? 'var(--status-error)' : t === 'warn' ? 'var(--status-warn)' : 'var(--chart-other)');
const niceMax = (v: number) => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
/** Counts over time as stacked bars, one stack per bucket, with a legend that names every series and its total. Drag to zoom. */
export function VolumeChart({ title, times, series, markers = [], markerName = 'FATAL', cursor, height = 96, unit = '', formatTime, onZoom, actions, className }: VolumeChartProps) {
  const n = times.length;
  const totals = times.map((_, i) => series.reduce((s, x) => s + (x.values[i] || 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const fmtT = formatTime ?? hhmm;
  const [hover, setHover] = React.useState<number | null>(null);
  const [drag, setDrag] = React.useState<[number, number] | null>(null);
  const plot = React.useRef<HTMLDivElement>(null);
  const step = n > 1 ? times[1]! - times[0]! : 60000;
  const idxAt = (x: number) => { const r = plot.current!.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.floor(((x - r.left) / r.width) * n))); };
  const markerAt: Record<number, VolumeMarker> = {}; markers.forEach((m) => { markerAt[m.index] = m; });
  const sum = (x: VolumeSeries) => x.values.reduce((a, b) => a + (b || 0), 0);
  const fmtN = (v: number) => v.toLocaleString('en-US');
  const short = (v: number) => (v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0).replace(/\.0$/, '') + 'k' : String(v));
  const labelEvery = Math.max(1, Math.round(n / 6));
  const cursorX = cursor != null && n ? ((cursor - times[0]!) / (step * n)) * 100 : null;
  const sel: [number, number] | null = drag ? [Math.min(drag[0], drag[1]), Math.max(drag[0], drag[1])] : null;
  return (
    <figure className={cx('fs-vol', className)}>
      <div className="fs-vol-head">
        {title && <figcaption className="fs-vol-title">{title}</figcaption>}
        <ul className="fs-vol-legend">
          {series.slice().reverse().map((x) => (
            <li key={x.name}><span className="fs-vol-key" style={{ background: volColor(x.tone) }} aria-hidden="true" />{x.name}<span className="fs-vol-total">{fmtN(sum(x))}</span></li>
          ))}
          {markers.length > 0 && (
            <li className="fs-vol-markkey">{ic(OctagonX, 12)}<span>{markerName}</span><span className="fs-vol-total">{fmtN(markers.reduce((a, m) => a + (m.count ?? 1), 0))}</span></li>
          )}
        </ul>
        {actions && <div className="fs-vol-actions">{actions}</div>}
      </div>
      <div className="fs-vol-body">
        <div className="fs-vol-y" aria-hidden="true" style={{ height }}>
          <span style={{ top: -8 }}>{short(max)}</span><span style={{ top: height / 2 - 8 }}>{short(max / 2)}</span><span style={{ bottom: -6 }}>0</span>
        </div>
        <div
          ref={plot}
          className="fs-vol-plot"
          style={{ height }}
          role="img"
          aria-label={(typeof title === 'string' ? title + '. ' : '') + series.map((x) => `${x.name} ${fmtN(sum(x))}`).join(', ') + (unit ? ' ' + unit : '') + ` from ${fmtT(times[0]!)} to ${fmtT(times[n - 1]! + step)}.`}
          onPointerMove={(e) => { const i = idxAt(e.clientX); setHover(i); if (drag) setDrag([drag[0], i]); }}
          onPointerLeave={() => { if (!drag) setHover(null); }}
          onPointerDown={(e) => { if (e.button !== 0 || !onZoom) return; (e.target as HTMLElement).setPointerCapture(e.pointerId); const i = idxAt(e.clientX); setDrag([i, i]); }}
          onPointerUp={() => { if (sel && sel[1] > sel[0]) onZoom?.([times[sel[0]]!, times[sel[1]]! + step]); setDrag(null); }}
          onPointerCancel={() => setDrag(null)}
        >
          <div className="fs-vol-grid" aria-hidden="true" />
          <div className="fs-vol-bars" aria-hidden="true">
            {times.map((t, i) => (
              <div key={t} className={cx('fs-vol-col', hover === i && 'is-hover')}>
                {series.map((x) => <span key={x.name} style={{ height: ((x.values[i] || 0) / max) * height, background: volColor(x.tone) }} />)}
                {markerAt[i] && <span className="fs-vol-mark" style={{ bottom: (totals[i]! / max) * height + 2 }}>{ic(OctagonX, 12)}</span>}
              </div>
            ))}
          </div>
          {sel && <div className="fs-vol-sel" style={{ left: (sel[0] / n) * 100 + '%', width: ((sel[1] - sel[0] + 1) / n) * 100 + '%' }} aria-hidden="true" />}
          {cursorX != null && cursorX >= 0 && cursorX <= 100 && <span className="fs-vol-cursor" style={{ left: `calc(${cursorX}% - 1px)` }} aria-hidden="true" />}
          {hover != null && !drag && (
            <div className={cx('fs-chart-tip', hover > n * 0.6 && 'is-flipped')} style={hover > n * 0.6 ? { right: `${((n - hover) / n) * 100}%` } : { left: `${((hover + 1) / n) * 100}%` }} aria-hidden="true">
              <div className="fs-chart-tip-time">{fmtT(times[hover]!)}–{fmtT(times[hover]! + step)}</div>
              {markerAt[hover] && <div className="fs-chart-tip-row"><span className="fs-vol-markkey">{ic(OctagonX, 12)}</span><span className="fs-chart-tip-val">{markerAt[hover].count ?? 1}</span><span className="fs-chart-tip-name">{markerAt[hover].label}</span></div>}
              {series.slice().reverse().map((x) => (
                <div key={x.name} className="fs-chart-tip-row"><span className="fs-key" style={{ background: volColor(x.tone) }} /><span className="fs-chart-tip-val">{fmtN(x.values[hover] || 0)}</span><span className="fs-chart-tip-name">{x.name}</span></div>
              ))}
            </div>
          )}
        </div>
        <span />
        <div className="fs-vol-x" aria-hidden="true">
          {times.map((t, i) => (i % labelEvery === 0 && i <= n - labelEvery * 0.8 ? <span key={t} style={{ left: (i / n) * 100 + '%', transform: i === 0 ? 'none' : 'translateX(-50%)' }}>{fmtT(t)}</span> : null))}
          <span style={{ left: '100%', transform: 'translateX(-100%)' }}>{fmtT(times[n - 1]! + step)}</span>
        </div>
      </div>
      <div className="fs-sr"><table>
        <caption>{typeof title === 'string' ? title : 'Volume'} per bucket</caption>
        <thead><tr><th scope="col">Time</th>{series.map((x) => <th key={x.name} scope="col">{x.name}</th>)}</tr></thead>
        <tbody>{times.map((t, i) => <tr key={t}><th scope="row">{fmtT(t)}</th>{series.map((x) => <td key={x.name}>{x.values[i] || 0}</td>)}</tr>)}</tbody>
      </table></div>
    </figure>
  );
}

/* ───────────────────────── Sparkline ───────────────────────── */

export interface SparklineProps {
  values: Array<number | null>;
  /** error and warn draw the line in their status colour: only for the metric that is the problem. Default neutral (text-muted). */
  tone?: 'neutral' | 'warn' | 'error';
  /** Default 72 x 20. */
  width?: number;
  height?: number;
  /** Start the scale at 0 (counts, rates). Default true. */
  zero?: boolean;
  /** Required: what the line shows, e.g. "Error rate, last 30 minutes, rising from 0.2% to 30%". */
  'aria-label': string;
  className?: string;
}
/** A small trend line next to a number in a table row. No axes, no tooltip: the number beside it is the value. */
export function Sparkline({ values = [], tone = 'neutral', width = 72, height = 20, zero = true, className, 'aria-label': label }: SparklineProps) {
  const nums = values.filter((v): v is number => v != null);
  const max = Math.max(...nums, 0), min = zero || !nums.length ? 0 : Math.min(...nums);
  const span = max - min || 1, n = values.length;
  let d = '', pen = false;
  values.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    const xx = n <= 1 ? width / 2 : (i / (n - 1)) * (width - 2) + 1;
    const yy = height - 2 - ((v - min) / span) * (height - 4);
    d += (pen ? 'L' : 'M') + xx.toFixed(1) + ' ' + yy.toFixed(1);
    pen = true;
  });
  return (
    <svg className={cx('fs-spark', tone !== 'neutral' && 'is-' + tone, className)} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <line className="fs-spark-base" x1={0} x2={width} y1={height - 1.5} y2={height - 1.5} />
      <path d={d} />
    </svg>
  );
}

export { displayZone, setDisplayZone, zoneLabel, sameDay } from './zone';
