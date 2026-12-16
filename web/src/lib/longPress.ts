import { useRef } from 'react';

/** A long press (or a right click): half a second held still opens a menu, and the tap that would follow is swallowed. Spread the
    returned handlers on the element; `fired` says whether the last press was a long one, for a click handler to check. */
export function useLongPress(onLong: () => void, ms = 480) {
  const timer = useRef<number>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const mine = (e: React.SyntheticEvent) => (e.currentTarget as Node).contains(e.target as Node);
  const cancel = () => { window.clearTimeout(timer.current); start.current = null; };
  return {
    fired,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        // (a sheet opened from it is drawn elsewhere, but its events still come through React)
        if (e.button !== 0 || !mine(e)) return;
        fired.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          fired.current = true;
          start.current = null;
          try { navigator.vibrate?.(12); } catch { /* no buzz here */ }
          onLong();
        }, ms);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current;
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        if (!mine(e)) return;
        e.preventDefault();
        if (fired.current) return;           // a held touch: the timer has opened it already
        cancel(); fired.current = true; onLong();
      },
      onClickCapture: (e: React.MouseEvent) => { if (fired.current && mine(e)) { e.preventDefault(); e.stopPropagation(); fired.current = false; } },
    },
  };
}
