import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "fjordscope.theme";
const dark = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

const read = (): Theme => {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "system";
};

/** The design tokens switch on data-theme, so the system setting is written there too. */
export function applyTheme() {
  const t = read();
  document.documentElement.dataset.theme = t === "system" ? (dark.matches ? "dark" : "light") : t;
}

dark.addEventListener("change", applyTheme);

export function setTheme(t: Theme) {
  localStorage.setItem(KEY, t);
  applyTheme();
  for (const fn of listeners) fn();
}

export const useTheme = () =>
  useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, read);
