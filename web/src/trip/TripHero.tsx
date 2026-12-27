import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Picture } from '../components/Picture';
import { Spot, SpotsMap } from '../components/SpotsMap';
import { coverNames, pickedOf } from '../lib/cover';
import { useOpenDay } from '../lib/heroDay';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Trip } from '../lib/trips';

// The top of a trip: its pictures to tap through (the group's own pick, else the place and what there is to do there), or on
// Schedule and Places the map of what is in them. The layer lies behind the page at its full size; the page covers all but its
// top. On the map pages the page pulls down to show more of the map, which then moves and zooms like any map.

export type HeroMode = 'pics' | 'schedule' | 'places';

const placeOf = (t: Trip) => t.destination?.name || t.title;
const countryOf = (t: Trip) => (t.destination?.kind === 'city' ? t.destination.country : t.destination?.name);

/** The pictures at the top: the group's own pick (addresses), else names to find pictures of. */
export function heroDeck(t: Trip): { src?: string; name: string }[] {
  const picked = pickedOf(t);
  return picked.length ? picked.map((src, i) => ({ src, name: `${t.title} ${i + 1}` })) : coverNames(t).map((name) => ({ name }));
}

function spotsOf(t: Trip, mode: HeroMode, day: number | null = null): Spot[] {
  const d = day != null ? t.schedule?.days[day] : undefined;
  if (mode === 'schedule' && d) {
    // One day open on the Schedule page: all of that day's spots, in order
    return sortItems(d.items).filter((x) => !NOT_A_SPOT.has(x.kind))
      .map((it) => ({ name: it.name, sub: `Day ${day! + 1} · ${it.when}`, info: it.note || d.title, lat: it.lat, lon: it.lon, stop: d.stop }));
  }
  if (mode === 'schedule') {
    return (t.schedule?.days || []).map((d, i) => ({ i, d, it: sortItems(d.items).find((x) => !NOT_A_SPOT.has(x.kind)) })).filter((x) => x.it)
      .map(({ i, d, it }) => ({ name: it!.name, sub: `Day ${i + 1} · ${it!.when}`, info: it!.note || d.title, lat: it!.lat, lon: it!.lon, stop: d.stop }));
  }
  return (t.places || []).slice(0, 14).map((p) => ({ name: p.name, stop: p.stop, sub: [p.kind, p.area || p.stop].filter(Boolean).join(' · ') || undefined, info: p.note }));
}

export const hasMap = (t: Trip, mode: HeroMode) => mode !== 'pics' && spotsOf(t, mode).length > 0;


/** The layer behind the page: `height` tall, of which the top `shown` pixels show above the page. */
export function HeroLayer({ trip, mode, height, shown, at, open }: { trip: Trip; mode: HeroMode; height: number; shown: number; at: number; open: boolean }) {
  const day = useOpenDay(trip.id);
  if (hasMap(trip, mode)) {
    const spots = spotsOf(trip, mode, day);
    // Keep the pins clear of the round buttons on top, and in the part that shows until the page is pulled down
    const buttons = document.querySelector('.trip-bar .round')?.getBoundingClientRect().bottom || 70;
    return (
      <div className={`hero-layer is-map${open ? ' open' : ''}`} style={{ height }}>
        {height > 0 && <SpotsMap trip={trip} spots={spots.length ? spots : spotsOf(trip, mode)} height={height} line={mode === 'schedule'} labels={false}
          padTop={buttons} padBottom={Math.max(0, height - shown + 24)} gestures="full" />}
      </div>
    );
  }
  const deck = heroDeck(trip);
  const i = at % deck.length;
  // The pictures side by side, the one shown in view; a swipe drags the strip (useSwipe)
  return (
    <div className="hero-layer" style={{ height }}>
      <div className="hero-strip" style={{ transform: `translateX(${-i * 100}%)` }}>
        {deck.map((pic, n) => (Math.abs(n - i) <= 1
          ? <Picture key={pic.src || pic.name} src={pic.src} name={pic.name} also={[placeOf(trip)]} country={countryOf(trip)} alt="" className="hero-pic" />
          : <span key={pic.src || pic.name} className="hero-pic" />))}
      </div>
    </div>
  );
}

/** Swiping the pictures on top left and right: the strip follows the finger, and past a little way (or flicked) shows the next
    or the one before. Only a sideways move that starts on the picture counts; up and down still scroll the page. */
export function useSwipe(count: number, at: number, setAt: (n: number) => void, area: React.RefObject<HTMLElement>) {
  const s = useRef<{ x: number; y: number; t: number; dx: number; side: boolean | null } | null>(null);
  const swiped = useRef(false);
  const strip = () => document.querySelector<HTMLElement>('.hero-strip');
  const show = (n: number, dx: number, animate: boolean) => {
    const el = strip();
    if (!el) return;
    el.style.transition = animate ? '' : 'none';
    el.style.transform = dx ? `translateX(calc(${-n * 100}% + ${dx}px))` : `translateX(${-n * 100}%)`;
  };
  return {
    swiped,
    handlers: {
      onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
        const t = e.target as HTMLElement;
        swiped.current = false;
        s.current = count > 1 && area.current?.contains(t) && !t.closest('button') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), dx: 0, side: null } : null;
      },
      onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
        const d = s.current;
        if (!d) return;
        const dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
        if (d.side === null && Math.abs(dx) + Math.abs(dy) > 8) d.side = Math.abs(dx) > Math.abs(dy);
        if (!d.side) return;
        // Past the ends, the strip only gives a little
        d.dx = (at === 0 && dx > 0) || (at === count - 1 && dx < 0) ? dx / 3 : dx;
        show(at, d.dx, false);
      },
      onTouchEnd: () => {
        const d = s.current;
        s.current = null;
        if (!d?.side) return;
        swiped.current = true;
        const fast = Math.abs(d.dx) / Math.max(1, performance.now() - d.t) > 0.4;
        const next = (d.dx < -50 || (fast && d.dx < -15)) ? Math.min(count - 1, at + 1) : (d.dx > 50 || (fast && d.dx > 15)) ? Math.max(0, at - 1) : at;
        show(next, 0, true);
        setAt(next);
      },
    },
  };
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

/** Pulling the page down from its top: the sheet follows the finger and shows more of the layer behind it, and stays wherever it
    is let go; a quick flick goes all the way (down to `max`, or back up). Nothing else changes while the finger moves: the map
    is framed again once the page has settled (`shift`). */
/** Whether a touch starts on something that scrolls sideways (the tabs, a row of cards): that is no pull on the sheet */
export function inSideScroller(t: EventTarget | null, stop: HTMLElement | null): boolean {
  for (let el = t as HTMLElement | null; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

export function usePull(sheet: React.RefObject<HTMLElement>, max: number) {
  const [open, setOpenState] = useState(false);
  const pos = useRef(0);
  const [shift, setShift] = useState(0);
  const drag = useRef<{ x: number; y: number; from: number; moved: number; lastY: number; lastT: number; v: number; down: boolean | null } | null>(null);
  const place = (y: number, animate: boolean) => {
    const el = sheet.current;
    if (!el) return;
    el.style.transition = animate ? 'transform .34s cubic-bezier(.2,.8,.2,1)' : 'none';
    el.style.transform = y ? `translateY(${y}px)` : '';
  };
  const settle = (y: number) => {
    pos.current = y;
    place(y, true);
    setShift(y);
    setOpenState(y > 0);
  };
  const setOpen = (v: boolean) => settle(v ? max : 0);
  useEffect(() => { if (open) settle(Math.min(pos.current || max, max)); else place(0, true); }, [max]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    open,
    shift: open ? shift : 0,
    setOpen,
    handlers: {
      onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
        const y = e.touches[0].clientY;
        if (inSideScroller(e.target, e.currentTarget)) { drag.current = null; return; }
        drag.current = open || e.currentTarget.scrollTop <= 0 ? { x: e.touches[0].clientX, y, from: pos.current, moved: pos.current, lastY: y, lastT: performance.now(), v: 0, down: null } : null;
      },
      onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d) return;
        const y = e.touches[0].clientY;
        const dy = y - d.y;
        // A sideways move is someone swiping something, not pulling the sheet
        if (d.down === null && Math.abs(dy) + Math.abs(e.touches[0].clientX - d.x) > 8) d.down = Math.abs(dy) > Math.abs(e.touches[0].clientX - d.x);
        if (d.down === false) { drag.current = null; place(d.from, true); return; }
        if (d.down === null) return;
        if (!open && (dy < 0 || e.currentTarget.scrollTop > 0)) { drag.current = null; place(0, true); return; }
        const now = performance.now();
        if (now > d.lastT) { d.v = 0.6 * ((y - d.lastY) / (now - d.lastT)) + 0.4 * d.v; d.lastY = y; d.lastT = now; }
        d.moved = Math.max(0, Math.min(max + 30, d.from + dy));
        place(d.moved, false);
      },
      onTouchEnd: () => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        // A flick (px per ms) goes all the way
        if (d.v > 0.35 && d.moved > d.from) return settle(max);
        if (d.v < -0.35 && d.moved < d.from) return settle(0);
        settle(d.moved < 50 ? 0 : Math.min(d.moved, max));
      },
      onWheel: (e: React.WheelEvent<HTMLElement>) => {
        if (!open && e.currentTarget.scrollTop <= 0 && e.deltaY < -40) settle(max);
        else if (open && e.deltaY > 20) settle(0);
      },
    },
  };
}
