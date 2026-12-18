import { type PointerEvent, useState } from "react";

/**
 * Drag to select a time range on a chart. A plain click selects the bucket
 * under the pointer instead.
 */
export function useBrush(toTime: (px: number) => number, onRange: (a: number, b: number) => void, onClick: (t: number) => void) {
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const px = (e: PointerEvent<SVGSVGElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  return {
    drag,
    handlers: {
      onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag([px(e), px(e)]);
      },
      onPointerUp: (e: PointerEvent<SVGSVGElement>) => {
        if (!drag) return;
        const [a, b] = [drag[0], px(e)].sort((x, y) => x - y) as [number, number];
        setDrag(null);
        if (b - a < 5) onClick(toTime(b));
        else onRange(toTime(a), toTime(b));
      },
      onPointerCancel: () => setDrag(null),
    },
    track: (e: PointerEvent<SVGSVGElement>) => {
      const x = px(e);
      setDrag((d) => d && [d[0], x]);
      return x;
    },
  };
}
