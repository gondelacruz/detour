import { useRef, useState } from 'react';

// Pulling past the end of a list for more of it: the further the finger goes past the edge, the fuller a ring gets; let go once
// it is full and `onFire` runs (it shows spinning until that is done). One gesture, three ways:
//  - 'end-y': past the bottom of a list that scrolls down (the finger moves up)
//  - 'end-x': past the last card of a row that scrolls sideways (the finger moves left)
//  - 'start-y': down from the top (the finger moves down), with `atTop` saying whether what is under the finger is at its top

export type PullEdge = 'end-y' | 'end-x' | 'start-y';
const FULL = 200;       // pixels of pull for a full ring: a long, deliberate pull, not a flick past the end

export function usePullMore(edge: PullEdge, onFire: () => Promise<unknown> | void, opts: { enabled?: boolean; atTop?: (t: HTMLElement) => boolean } = {}) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef<{ x: number; y: number; ok: boolean } | null>(null);
  const wheel = useRef({ sum: 0, t: 0 });
  const firing = useRef(false);
  const enabled = opts.enabled !== false && !busy && !firing.current;
  const atEdge = (el: HTMLElement, target: HTMLElement) => {
    if (edge === 'end-y') return el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    if (edge === 'end-x') return el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    return opts.atTop ? opts.atTop(target) : el.scrollTop <= 0;
  };
  const fire = async () => {
    if (firing.current) return;
    firing.current = true;
    setBusy(true); setPull(1);
    try { await onFire(); } finally {
      setBusy(false); setPull(0);
      // The wheel keeps rolling for a moment after a flick: wait for it before another pull can count
      wheel.current.sum = 0;
      setTimeout(() => { firing.current = false; }, 700);
    }
  };
  const handlers = {
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      start.current = enabled ? { x: e.touches[0].clientX, y: e.touches[0].clientY, ok: atEdge(e.currentTarget, e.target as HTMLElement) } : null;
    },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      const s = start.current;
      if (!s) return;
      // Reached the edge during the move: measure from here
      if (!s.ok) { if (atEdge(e.currentTarget, e.target as HTMLElement)) { s.ok = true; s.x = e.touches[0].clientX; s.y = e.touches[0].clientY; } return; }
      const d = edge === 'end-y' ? s.y - e.touches[0].clientY : edge === 'end-x' ? s.x - e.touches[0].clientX : e.touches[0].clientY - s.y;
      setPull(Math.max(0, Math.min(1, d / FULL)));
    },
    onTouchEnd: () => {
      start.current = null;
      if (pull >= 1) fire(); else setPull(0);
    },
    onWheel: (e: React.WheelEvent<HTMLElement>) => {
      // A mouse or trackpad: keep scrolling past the end
      if (!enabled || edge === 'start-y') { wheel.current.sum = 0; return; }
      const d = edge === 'end-y' ? e.deltaY : e.deltaX || e.deltaY;
      if (d <= 0 || !atEdge(e.currentTarget, e.target as HTMLElement)) { wheel.current.sum = 0; setPull(0); return; }
      const now = performance.now();
      if (now - wheel.current.t > 600) wheel.current.sum = 0;
      wheel.current = { sum: wheel.current.sum + d, t: now };
      const p = Math.min(1, wheel.current.sum / (FULL * 5));
      setPull(p);
      if (p >= 1) { wheel.current.sum = 0; fire(); }
    },
  };
  return { pull, busy, handlers };
}

/** The ring: fills with the pull, spins while more are found. No words: the ring says it */
export function PullRing({ pull, busy }: { pull: number; busy: boolean }) {
  if (!pull && !busy) return null;
  const r = 13, c = 2 * Math.PI * r;
  return (
    <div className={`pull-ring${busy ? ' busy' : ''}`} role="status" aria-label={busy ? 'Finding more trips' : 'Pull for more trips'}>
      <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
        <circle cx="16" cy="16" r={r} fill="none" stroke="#e3e1da" strokeWidth="3" />
        <circle cx="16" cy="16" r={r} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={busy ? c * 0.7 : c * (1 - pull)} transform="rotate(-90 16 16)" />
      </svg>
    </div>
  );
}
