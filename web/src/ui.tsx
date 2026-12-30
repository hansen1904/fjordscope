import { type AnchorHTMLAttributes, type ReactNode, useEffect, useState } from "react";
import { Button, EnvironmentSelect, ENV_NOT_SET, icons, StatusBadge } from "./ds";
import { health, type Health, percent } from "./format";
import { slotColor, useNames, useSlot } from "./names";
import { href, setParams } from "./route";
import { span, TimeControls, useTime } from "./time";


export const icon = (Icon: (typeof icons)[keyof typeof icons], size = 14) => <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;

/** The bar on top of every page, and the page below it. */
export function Page({ title, actions, env, children, fill }: { title: ReactNode; actions?: ReactNode; env?: boolean; children: ReactNode; fill?: boolean }) {
  return (
    <>
      <header className="top">
        <h1 className="ui-title">{title}</h1>
        {env && <EnvironmentMenu />}
        <div className="top-end">
          {actions ?? (
            <>
              <TimeControls />
              <ShareButton />
            </>
          )}
        </div>
      </header>
      <main className={fill ? "fill" : "flow"}>{children}</main>
    </>
  );
}

function EnvironmentMenu() {
  const { env } = useTime();
  const { names } = useNames();
  const found = names?.environments ?? [];
  // Keep the choice visible when it has no data in this time range.
  const all = env && env !== ENV_NOT_SET && !found.includes(env) ? [...found, env].sort() : found;
  return (
    <EnvironmentSelect
      value={env || "all"}
      environments={all}
      includeNotSet={Boolean(names?.notSet) || env === ENV_NOT_SET}
      onValueChange={(v) => setParams({ env: v === "all" ? null : v })}
    />
  );
}

export function CopyButton({ text, label, done = "Copied", ...rest }: { text: () => string; label: string; done?: string; showLabel?: boolean; kind?: "share" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const share = rest.kind === "share";
  return (
    <Button
      variant={rest.showLabel ? "secondary" : "ghost"}
      iconOnly={!rest.showLabel}
      title={label}
      icon={icon(copied ? icons.Check : share ? icons.Link2 : icons.Copy)}
      onClick={() => void navigator.clipboard?.writeText(text()).then(() => setCopied(true))}
    >
      {copied ? done : rest.showLabel ? "Share" : label}
    </Button>
  );
}

/** Copies a link that shows the same time range later on. */
function ShareButton() {
  const { start, end } = useTime();
  const link = () => {
    const url = new URL(location.href);
    const [path, query = ""] = url.hash.split("?");
    const q = new URLSearchParams(query);
    q.delete("range");
    q.delete("live");
    q.set("from", String(start));
    q.set("to", String(end));
    url.hash = `${path}?${q}`;
    return url.toString();
  };
  return <CopyButton kind="share" showLabel label={`Copy a link to ${span(start, end)}`} done="Link copied" text={link} />;
}

type LinkButtonProps = AnchorHTMLAttributes<HTMLAnchorElement> & { icon?: ReactNode; size?: "sm" | "md" };
export const LinkButton = ({ icon: i, size = "sm", children, ...rest }: LinkButtonProps) => (
  <a className={`fs-btn fs-btn-secondary fs-btn-${size}`} {...rest}>
    {i}
    <span className="fs-btn-label">{children}</span>
  </a>
);

export function Dot({ service }: { service: string }) {
  const slot = useSlot();
  return <i className="dot" style={{ background: slotColor(slot(service)) }} aria-hidden="true" />;
}

/** A service's name. The dot gives its colour in charts, so leave it out where there are none. */
export const ServiceName = ({ name, link, dot = true }: { name: string; link?: boolean; dot?: boolean }) => (
  <span className="svc">
    {dot && <Dot service={name} />}
    {link ? <a href={href(["services", name])}>{name}</a> : <span>{name || "unknown service"}</span>}
  </span>
);

const TONES = { fatal: "fatal", error: "error", warn: "warn", info: "info" } as const;
export const levelTone = (level: string) => TONES[level as keyof typeof TONES] ?? "neutral";
export const LevelBadge = ({ level }: { level: string }) => (
  <StatusBadge size="sm" tone={levelTone(level)}>
    {level ? level.toUpperCase() : "NO LEVEL"}
  </StatusBadge>
);

export function Notice({ tone = "warn", children, end }: { tone?: "error" | "warn" | "info"; children: ReactNode; end?: ReactNode }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : undefined}>
      {icon(tone === "error" ? icons.CircleX : tone === "warn" ? icons.TriangleAlert : icons.Info)}
      <div>{children}</div>
      {end && <span className="notice-end">{end}</span>}
    </div>
  );
}

/** The class that colours a problem by how bad it is. */
export const PROBLEM: Partial<Record<Health, string>> = { critical: "bad", warning: "warned" };
export const PROBLEM_SLOT: Partial<Record<Health, number>> = { critical: 7, warning: 3 };
export const problemIcon = (errorRatio: number, size?: number) => icon(health(errorRatio) === "critical" ? icons.CircleX : icons.TriangleAlert, size);

export const ErrorRate = ({ value }: { value: number | null }) =>
  value === null ? <>–</> : PROBLEM[health(value)] ? <strong className={PROBLEM[health(value)]}>{problemIcon(value, 12)} {percent(value)}</strong> : <>{percent(value)}</>;

export const Card = ({ title, note, end, children, className = "" }: { title?: ReactNode; note?: ReactNode; end?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {title && (
      <div className="card-head">
        <h2 className="ui-heading">{title}</h2>
        {note && <span className="muted">{note}</span>}
        {end && <div className="card-end">{end}</div>}
      </div>
    )}
    {children}
  </section>
);

/**
 * J and K (or the arrows) step through a list, and Esc closes what is open.
 * Keys typed into a field or an open menu are left alone.
 */
export function useKeys(keys: { step?: (d: 1 | -1) => void; close?: () => void; search?: () => void }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t.closest("input, textarea, select, [role=listbox], [role=radiogroup], [role=tablist], [role=separator], .fs-chart-plot")) return;
      if (e.key === "Escape" && keys.close) keys.close();
      else if ((e.key === "j" || e.key === "ArrowDown") && keys.step) keys.step(1);
      else if ((e.key === "k" || e.key === "ArrowUp") && keys.step) keys.step(-1);
      else if (e.key === "/" && keys.search) keys.search();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
}
