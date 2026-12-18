import { type ReactNode, useEffect, useRef } from "react";

type Props = { title: ReactNode; label: string; onClose: () => void; onStep?: (d: 1 | -1) => void; children: ReactNode };

/** A panel over the right side of the page, so the list behind keeps its place. */
export function Panel({ title, label, onClose, onStep, children }: Props) {
  const ref = useRef<HTMLElement>(null);
  const latest = useRef({ onClose, onStep });
  latest.current = { onClose, onStep };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape") latest.current.onClose();
      else if (e.key === "j" || e.key === "ArrowDown") latest.current.onStep?.(1);
      else if (e.key === "k" || e.key === "ArrowUp") latest.current.onStep?.(-1);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      before?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <aside ref={ref} className="panel" role="dialog" aria-label={label} tabIndex={-1}>
      <div className="panel-head">
        <div className="panel-title">{title}</div>
        {onStep && (
          <>
            <button title="Previous (k)" aria-label="Previous" onClick={() => onStep(-1)}>
              ↑
            </button>
            <button title="Next (j)" aria-label="Next" onClick={() => onStep(1)}>
              ↓
            </button>
          </>
        )}
        <button title="Close (Esc)" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="panel-body">{children}</div>
    </aside>
  );
}
