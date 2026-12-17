import { useRef } from 'react';

/** A long press (or a right click): half a second held still opens a menu, and the tap that would follow is swallowed. Spread the
    returned handlers on the element; `fired` says whether the last press was a long one, for a click handler to check. */
export function useLongPress(onLong: () => void, ms = 480) {
  const timer = useRef<number>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const el = useRef<HTMLElement | null>(null);
  const shade = useRef<number>();
  const mine = (e: React.SyntheticEvent) => (e.currentTarget as Node).contains(e.target as Node);
  // While it is held, the thing being pressed darkens and sinks a little (lp-hold), so it is clear what the menu will be for; when the
  // menu opens it springs back (lp-done)
  const unmark = () => { window.clearTimeout(shade.current); el.current?.classList.remove('lp-hold'); };
  const cancel = () => { window.clearTimeout(timer.current); start.current = null; unmark(); };
  return {
    fired,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        // (a sheet opened from it is drawn elsewhere, but its events still come through React)
        if (e.button !== 0 || !mine(e)) return;
        fired.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        el.current = e.currentTarget as HTMLElement;
        el.current.style.setProperty('--lp-ms', `${ms - 120}ms`);
        if (getComputedStyle(el.current).position === 'static') el.current.style.position = 'relative';
        window.clearTimeout(timer.current);
        window.clearTimeout(shade.current);
        // A short wait first, so a quick tap or a scroll does not flash
        shade.current = window.setTimeout(() => el.current?.classList.add('lp-hold'), 120);
        timer.current = window.setTimeout(() => {
          fired.current = true;
          start.current = null;
          const t = el.current;
          unmark();
          if (t) { t.classList.add('lp-done'); window.setTimeout(() => t.classList.remove('lp-done'), 380); }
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
