import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Picture } from '../components/Picture';
import { Spot, SpotsMap } from '../components/SpotsMap';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Trip } from '../lib/trips';

// The top of a trip: pictures of the place to tap through, or on Schedule and Places the map of what is in them. It lies behind
// the page at its full size; the page covers all but its top. Pulled down from the top, the page slides down and more of the
// picture or map shows, without it changing size.

export type HeroMode = 'pics' | 'schedule' | 'places';

const placeOf = (t: Trip) => t.destination?.name || t.title;
const countryOf = (t: Trip) => (t.destination?.kind === 'city' ? t.destination.country : t.destination?.name);

/** The pictures of the trip: the place, then what there is to do there. */
export function heroNames(t: Trip): string[] {
  return [...new Set([placeOf(t), ...(t.highlights || []), ...(t.places || []).map((p) => p.name)])].slice(0, 7);
}

function spotsOf(t: Trip, mode: HeroMode): Spot[] {
  if (mode === 'schedule') {
    return (t.schedule?.days || []).map((d, i) => ({ i, d, it: sortItems(d.items).find((x) => !NOT_A_SPOT.has(x.kind)) })).filter((x) => x.it)
      .map(({ i, d, it }) => ({ name: it!.name, sub: `Day ${i + 1}`, lat: it!.lat, lon: it!.lon, stop: d.stop }));
  }
  return (t.places || []).slice(0, 14).map((p) => ({ name: p.name, stop: p.stop }));
}

export const hasMap = (t: Trip, mode: HeroMode) => mode !== 'pics' && spotsOf(t, mode).length > 0;

/** The layer behind the page: `height` tall, of which the top `shown` pixels show above the page. */
export function HeroLayer({ trip, mode, height, shown, at, open }: { trip: Trip; mode: HeroMode; height: number; shown: number; at: number; open: boolean }) {
  const names = heroNames(trip);
  const n = names.length;
  if (hasMap(trip, mode)) {
    // Keep the pins clear of the round buttons on top, and in the part that shows until the page is pulled down
    const buttons = document.querySelector('.trip-bar .round')?.getBoundingClientRect().bottom || 70;
    return (
      <div className="hero-layer is-map" style={{ height }}>
        {height > 0 && <SpotsMap trip={trip} spots={spotsOf(trip, mode)} height={height} line={mode === 'schedule'} labels={open}
          padTop={buttons} padBottom={Math.max(0, height - shown + 34)} />}
      </div>
    );
  }
  return (
    <div className="hero-layer" style={{ height }}>
      <Picture key={names[at % n]} name={names[at % n]} also={[placeOf(trip)]} country={countryOf(trip)} alt="" className="hero-pic" />
      {n > 1 && <span className="hero-dots" style={{ top: shown - 62 }} aria-hidden="true">{names.map((x, i) => <i key={x} className={i === at % n ? 'on' : ''} />)}</span>}
    </div>
  );
}

/** The height of an element, kept up to date: give the returned ref to the element (it may come and go). */
export function useHeight<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [h, setH] = useState(0);
  const current = useRef<T | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, [el]);
  const ref = useCallback((node: T | null) => { current.current = node; setEl(node); }, []);
  return [Object.assign(ref, { current: el }), h] as const;
}

/** Pulling the page down from its top: the sheet follows the finger and shows more of the layer behind it. Let go past a
    third of the way and it stays open (the sheet's top a little above the bottom); pushed back up, it closes. */
export function usePull(sheet: React.RefObject<HTMLElement>, max: number) {
  const [open, setOpenState] = useState(false);
  // How far the page is pulled down: it stays wherever it is let go
  const pos = useRef(0);
  const [shift, setShift] = useState(0);
  const setOpen = (v: boolean) => { pos.current = v ? max : 0; setShift(pos.current); setOpenState(v); place(pos.current, true); };
  const drag = useRef<{ y: number; from: number; moved: number } | null>(null);
  const place = (y: number, animate: boolean) => {
    const el = sheet.current;
    if (!el) return;
    el.style.transition = animate ? 'transform .32s cubic-bezier(.2,.8,.2,1)' : 'none';
    el.style.transform = y ? `translateY(${y}px)` : '';
  };
  useEffect(() => { if (open) { pos.current = Math.min(pos.current || max, max); place(pos.current, true); } else place(0, true); }, [open, max]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    open,
    shift: open ? shift : 0,
    setOpen,
    handlers: {
      onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
        drag.current = open || e.currentTarget.scrollTop <= 0 ? { y: e.touches[0].clientY, from: open ? pos.current : 0, moved: open ? pos.current : 0 } : null;
      },
      onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d) return;
        const dy = e.touches[0].clientY - d.y;
        if (!open && (dy < 0 || e.currentTarget.scrollTop > 0)) { drag.current = null; place(0, true); return; }
        d.moved = Math.max(0, Math.min(max + 30, d.from + dy));
        place(d.moved, false);
      },
      onTouchEnd: () => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved < 50) { setOpen(false); return; }
        pos.current = Math.min(d.moved, max);
        place(pos.current, true);
        setShift(pos.current);
        if (!open) setOpenState(true);
      },
      onWheel: (e: React.WheelEvent<HTMLElement>) => {
        if (!open && e.currentTarget.scrollTop <= 0 && e.deltaY < -40) { pos.current = max; setShift(max); setOpenState(true); }
        else if (open && e.deltaY > 20) setOpen(false);
      },
    },
  };
}
