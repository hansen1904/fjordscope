import { createContext, type ReactNode, useContext, useMemo } from "react";
import { type Names, useApi } from "./api";
import { useTime } from "./time";

// The chart colours for names. Amber, orange and red are kept for trouble.
const SLOTS = [0, 2, 6, 4, 5];
const OTHER = 8;

/** The colour for a place in a sorted list of names. The rest share grey. */
export const slotAt = (i: number) => SLOTS[i] ?? OTHER;

type Value = { names?: Names; error?: string; slot: (service: string) => number };
const Ctx = createContext<Value>({ slot: () => OTHER });

/**
 * The services and environments found in the data. Colours go by name among the
 * instrumented services, whatever is filtered, so a service looks the same on
 * every page. Sources that only have logs never appear in charts, and are grey.
 */
export function NamesProvider({ children }: { children: ReactNode }) {
  const { start, end } = useTime();
  const { data, error } = useApi<Names>(`/api/names?start=${start}&end=${end}`);
  const value = useMemo(() => {
    const services = data?.instrumented ?? [];
    return { names: data, error, slot: (service: string) => slotAt(services.indexOf(service)) };
  }, [data, error]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useNames = () => useContext(Ctx);
export const useSlot = () => useContext(Ctx).slot;
export const slotColor = (slot: number) => (slot < 8 ? `var(--chart-${slot + 1})` : "var(--chart-other)");
