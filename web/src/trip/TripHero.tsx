import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Spot, SpotsMap } from '../components/SpotsMap';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Trip } from '../lib/trips';

// The top of a trip: pictures of the place to tap through, or on Schedule and Places the map of what is in them. Pulled down
// from the top of the page (or tapped, for a map) it opens full screen.

export type HeroMode = 'pics' | 'schedule' | 'places';

const placeOf = (t: Trip) => t.destination?.name || t.title;
const countryOf = (t: Trip) => (t.destination?.kind === 'city' ? t.destination.country : undefined);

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

/** A box that tells its children its height, for the map, which is drawn to a size in pixels. */
function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  return [ref, h] as const;
}

function Deck({ trip, at, setAt }: { trip: Trip; at: number; setAt: (n: number) => void }) {
  const names = heroNames(trip);
  const n = names.length;
  return (
    <>
      <Picture key={names[at % n]} name={names[at % n]} also={[placeOf(trip)]} country={countryOf(trip)} alt="" className="hero-pic" />
      {n > 1 && <span className="hero-dots" aria-hidden="true">{names.map((x, i) => <i key={x} className={i === at % n ? 'on' : ''} />)}</span>}
      {n > 1 && <span className="sr">Picture {(at % n) + 1} of {n}: {names[at % n]}. Tap for the next.</span>}
      {n > 1 && <button className="hero-tap" aria-label="Next picture" onClick={(e) => { e.stopPropagation(); setAt((at + 1) % n); }} />}
    </>
  );
}

function HeroMap({ trip, mode, height, big }: { trip: Trip; mode: HeroMode; height: number; big?: boolean }) {
  const spots = spotsOf(trip, mode);
  if (!height) return null;
  // Keep the pins clear of the round buttons on top, and of the page's rounded edge below (on the trip page)
  const buttons = document.querySelector('.trip-bar .round')?.getBoundingClientRect().bottom || 70;
  return <SpotsMap trip={trip} spots={spots} height={height} line={mode === 'schedule'} labels={big ? spots.length <= 8 : false} padTop={buttons} padBottom={big ? 0 : 34} />;
}

export function TripHero({ trip, mode, full, onFull }: { trip: Trip; mode: HeroMode; full: boolean; onFull: (v: boolean) => void }) {
  const [at, setAt] = useState(0);
  const [box, h] = useHeight<HTMLDivElement>();
  const map = mode !== 'pics' && spotsOf(trip, mode).length > 0;
  return (
    <>
      <div ref={box} className={`trip-hero hero${map ? ' is-map' : ''}`} onClick={map ? () => onFull(true) : undefined}>
        {map ? <HeroMap trip={trip} mode={mode} height={h} /> : <Deck trip={trip} at={at} setAt={setAt} />}
      </div>
      {full && <FullHero trip={trip} mode={map ? mode : 'pics'} at={at} setAt={setAt} onClose={() => onFull(false)} />}
    </>
  );
}

function FullHero({ trip, mode, at, setAt, onClose }: { trip: Trip; mode: HeroMode; at: number; setAt: (n: number) => void; onClose: () => void }) {
  const [box, h] = useHeight<HTMLDivElement>();
  const start = useRef<number | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div ref={box} className={`hero-full${mode !== 'pics' ? ' is-map' : ''}`} role="dialog" aria-label={mode === 'pics' ? `Pictures of ${placeOf(trip)}` : 'Map'}
      onTouchStart={(e) => { start.current = e.touches[0].clientY; }}
      onTouchMove={(e) => { if (start.current != null && start.current - e.touches[0].clientY > 80) { start.current = null; onClose(); } }}>
      {mode === 'pics' ? <Deck trip={trip} at={at} setAt={setAt} /> : <HeroMap trip={trip} mode={mode} height={h} big />}
      <button className="round hero-close" aria-label="Close" onClick={onClose}><IconClose size={18} /></button>
    </div>,
    document.body,
  );
}

/** Opens the top full screen when the page, already at its top, is pulled down further (or scrolled up with a wheel). */
export function usePullToOpen(onOpen: () => void) {
  const start = useRef<number | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => { start.current = e.currentTarget.scrollTop <= 0 ? e.touches[0].clientY : null; },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      if (start.current == null) return;
      if (e.currentTarget.scrollTop > 0) { start.current = null; return; }
      if (e.touches[0].clientY - start.current > 70) { start.current = null; onOpen(); }
    },
    onWheel: (e: React.WheelEvent<HTMLElement>) => { if (e.currentTarget.scrollTop <= 0 && e.deltaY < -40) onOpen(); },
  };
}
