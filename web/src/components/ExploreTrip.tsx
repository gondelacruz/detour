import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, ExploreTrip, explorePlan, faresFrom } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { Flag } from './Flag';
import { IconDown, IconHeart } from './Icons';
import { Picture } from './Picture';
import { Sheet } from './Sheet';
import { MapPin, TripMap } from './TripMap';

// A trip found on Explore, wherever it shows: Explore's results and the Board's Liked tab. Liking keeps a copy on this device (with
// its day plan once written), so the Board can show it without searching again.

export const NEXT_MONTH = (new Date().getMonth() + 1) % 12 + 1;
export const euros = (n: number | null | undefined) => (n == null ? '—' : `€${Math.round(n).toLocaleString('en-GB')}`);
export const routeLine = (t: ExploreTrip) => t.stops.map((s) => s.name).join(' → ');
/** The pictures of a trip: its most striking sight first, then its stops */
export const picturesOf = (t: ExploreTrip) => [...new Set([t.picture || t.stops[0].name, ...t.stops.map((s) => s.name)])].slice(0, 5);

export function monthsLine(best: number[]) {
  if (!best.length) return 'Most of the year';
  const sorted = [...best].sort((a, b) => a - b);
  const wraps = sorted.includes(1) && sorted.includes(12) && sorted.length < 12;
  const order = wraps ? [...sorted.filter((m) => m > 6), ...sorted.filter((m) => m <= 6)] : sorted;
  const run = order.every((m, i) => i === 0 || m === (order[i - 1] % 12) + 1);
  const short = (m: number) => MONTHS[m - 1].slice(0, 3);
  return run && order.length > 2 ? `${short(order[0])}–${short(order[order.length - 1])}` : order.map(short).join(', ');
}

// ---- Liked trips, kept on this device and shared by every screen ----
const LIKED_KEY = 'detour.v2.liked';
const listeners = new Set<() => void>();
let liked: ExploreTrip[] = (() => {
  try {
    const now = localStorage.getItem(LIKED_KEY) ?? localStorage.getItem('detour.v2.explore.saved');   // saved before likes
    return JSON.parse(now || '[]');
  } catch { return []; }
})();
function setLiked(next: ExploreTrip[]) {
  liked = next;
  try { localStorage.setItem(LIKED_KEY, JSON.stringify(next)); } catch { /* full: kept for this visit */ }
  listeners.forEach((l) => l());
}
export function useLiked() {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => liked);
  return {
    liked: list,
    isLiked: (t: ExploreTrip) => list.some((x) => x.id === t.id),
    toggle: (t: ExploreTrip) => setLiked(list.some((x) => x.id === t.id) ? list.filter((x) => x.id !== t.id) : [t, ...list]),
  };
}

// ---- Day plans: written once per trip, then remembered ----
const plans = new Map<string, Promise<ExploreTrip['plan']>>();
function planOf(t: ExploreTrip, origin?: string) {
  if (t.plan?.length) return Promise.resolve(t.plan);
  if (!plans.has(t.id)) {
    const p = explorePlan(t, origin).then((r) => {
      if (liked.some((x) => x.id === t.id)) setLiked(liked.map((x) => (x.id === t.id ? { ...x, plan: r.plan } : x)));
      return r.plan;
    });
    p.catch(() => plans.delete(t.id));
    plans.set(t.id, p);
  }
  return plans.get(t.id)!;
}

/** A trip's day plan: there already, or written once when asked for (null while it is written) */
export function useDays(trip: ExploreTrip, home?: string) {
  const [days, setDays] = useState<ExploreTrip['plan'] | null>(trip.plan?.length ? trip.plan : null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (days) return;
    let live = true;
    setError('');
    planOf(trip, home).then((p) => live && setDays(p)).catch((err) => live && setError(err instanceof ApiError ? err.message : 'Couldn’t write the days just now.'));
    return () => { live = false; };
  }, [trip.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  return { days, error, retry: () => setTries((n) => n + 1) };
}

/** What you'd do each day, as a list */
export function DayPlan({ trip, home }: { trip: ExploreTrip; home?: string }) {
  const { days, error, retry } = useDays(trip, home);
  if (days) {
    return (
      <ol className="ex-plan">
        {days.map((p, i) => (
          <li key={i}>
            <span className="ex-days">{p.days.includes('–') || p.days.includes('-') ? 'Days' : 'Day'} {p.days}</span>
            <div><b>{p.place}</b><p>{p.text}</p></div>
          </li>
        ))}
      </ol>
    );
  }
  if (error) return <p className="small muted">{error} <button className="vb-link" style={{ margin: 0 }} onClick={retry}>Try again</button></p>;
  return <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Writing the days…</p>;
}

/** Return flights from home to each place, by place */
export function useFares(home?: string) {
  const [fares, setFares] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!home) return;
    let live = true;
    faresFrom(home, 5).then((r) => live && setFares(Object.fromEntries(Object.entries(r.fares).filter(([, f]) => f.flight > 0).map(([k, f]) => [k, f.flight])))).catch(() => {});
    return () => { live = false; };
  }, [home]);
  return (t: ExploreTrip) => t.stops.map((s) => fares[s.name]).find((f) => f != null) ?? null;
}

/** Plan this trip: Add trip, with this route already chosen */
export function usePlanTrip() {
  const navigate = useNavigate();
  return (t: ExploreTrip) => {
    try { sessionStorage.setItem('detour.v2.fromExplore', JSON.stringify(t)); } catch { /* the place alone, then */ }
    navigate(`/add?explore=${encodeURIComponent(t.id)}&place=${encodeURIComponent(t.stops.length === 1 ? t.stops[0].name : t.country)}`);
  };
}

export type Detail = { home?: string; flightFor: (t: ExploreTrip) => number | null };

export function LikeButton({ trip, className = '' }: { trip: ExploreTrip; className?: string }) {
  const { isLiked, toggle } = useLiked();
  const on = isLiked(trip);
  return (
    <button className={`ex-like${on ? ' on' : ''} ${className}`} aria-pressed={on} aria-label={on ? 'Liked' : 'Like'} onClick={(e) => { e.stopPropagation(); toggle(trip); }}>
      <IconHeart on={on} />
    </button>
  );
}

/** Everything about a trip: the numbers, the route on a map, what you'd do each day, and what to do next. */
export function TripDetail({ trip, home, flightFor }: { trip: ExploreTrip } & Detail) {
  const { isLiked, toggle } = useLiked();
  const plan = usePlanTrip();
  const [days, setDays] = useState<ExploreTrip['plan'] | null>(trip.plan?.length ? trip.plan : null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (days) return;
    let live = true;
    setError('');
    planOf(trip, home).then((p) => live && setDays(p)).catch((err) => live && setError(err instanceof ApiError ? err.message : 'Couldn’t write the days just now.'));
    return () => { live = false; };
  }, [trip.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const flight = flightFor(trip);
  const pins: MapPin[] = trip.stops.filter((s) => s.lat != null && s.lon != null).map((s, i) => ({ key: `${s.name}-${i}`, lat: s.lat!, lon: s.lon!, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: trip.country }));
  const on = isLiked(trip);
  return (
    <div className="ex-detail">
      <p className="ex-sum">{trip.summary}</p>
      <div className="kpi-grid">
        <div><small>How long</small><b>{trip.days} days</b><small>{trip.stops.length === 1 ? trip.stops[0].name : `${trip.stops.length} stops`}</small></div>
        <div><small>There, each</small><b>about {euros(trip.total_each)}</b><small>{trip.day_each ? `${euros(trip.day_each)} a day, without flights` : 'without flights'}</small></div>
        <div><small>Best time</small><b>{monthsLine(trip.best)}</b><small>{trip.best.includes(NEXT_MONTH) ? `Good in ${MONTHS[NEXT_MONTH - 1]}` : 'Usually'}</small></div>
        <div><small>Flights</small><b>{flight != null ? `from ${euros(flight)}` : '—'}</b><small>{home ? `Return from ${home}` : 'Add your city to see prices'}</small></div>
      </div>
      {pins.length > 0 && (
        <div className="ex-map"><TripMap center={pins[0]} pins={pins} line={pins.length > 1} numbers={pins.length > 1} labels={false} height={190} maxZoom={pins.length > 1 ? 9 : 6} gestures="cooperative" /></div>
      )}
      <h3 className="ex-sub">What you’d do</h3>
      {days ? (
        <ol className="ex-plan">
          {days.map((p, i) => (
            <li key={i}>
              <span className="ex-days">{p.days.includes('–') || p.days.includes('-') ? 'Days' : 'Day'} {p.days}</span>
              <div><b>{p.place}</b><p>{p.text}</p></div>
            </li>
          ))}
        </ol>
      ) : error ? (
        <p className="small muted">{error} <button className="vb-link" style={{ margin: 0 }} onClick={() => setTries(tries + 1)}>Try again</button></p>
      ) : (
        <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Writing the days…</p>
      )}
      <div className="ex-actions">
        <button className="btn big" onClick={() => plan({ ...trip, plan: days || [] })}>Plan this trip</button>
        <button className={`btn ghost big ex-like-btn${on ? ' on' : ''}`} onClick={() => toggle({ ...trip, plan: days || trip.plan })}><IconHeart on={on} />{on ? 'Liked' : 'Like'}</button>
      </div>
    </div>
  );
}

/** A trip opened in a sheet: its pictures, then its detail */
export function TripSheet({ trip, onClose, ...detail }: { trip: ExploreTrip; onClose: () => void } & Detail) {
  return (
    <Sheet title={trip.title} onClose={onClose}>
      <div className="ex-pics">{picturesOf(trip).map((n) => <Picture key={n} name={n} also={[trip.stops[0].name]} country={trip.country} alt="" />)}</div>
      <TripDetail trip={trip} {...detail} />
    </Sheet>
  );
}

/** A small picture card, for a grid */
export function TripCard({ trip, onOpen, flight }: { trip: ExploreTrip; onOpen: (t: ExploreTrip) => void; flight: number | null }) {
  return (
    <div className="ex-card" role="button" tabIndex={0} onClick={() => onOpen(trip)} onKeyDown={(e) => e.key === 'Enter' && onOpen(trip)}>
      <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
      {flight != null && <span className="ex-price">✈ {euros(flight)}</span>}
      <LikeButton trip={trip} className="small" />
      <span className="ex-card-txt">
        <small>{trip.country} · {trip.days} days</small>
        <b>{trip.title}</b>
      </span>
    </div>
  );
}

/** A trip as a full card to swipe through, like an idea trip's destinations: the picture first, then scroll for everything else. */
export function DeckCard({ trip, ...detail }: { trip: ExploreTrip } & Detail) {
  const scroller = useRef<HTMLDivElement>(null);
  const names = picturesOf(trip);
  const [shown, setShown] = useState(0);
  const [opened, setOpened] = useState(false);     // the day plan is written once the card is scrolled into
  return (
    <article className="it-card" aria-label={trip.title}>
      <Picture key={names[shown]} name={names[shown]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" className="it-bg" />
      <div className="it-scroll" ref={scroller} onScroll={(e) => { if (!opened && e.currentTarget.scrollTop > 40) setOpened(true); }}>
        <div className="it-cover" onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          const r = e.currentTarget.getBoundingClientRect();
          setShown((n) => (e.clientX < r.left + r.width / 3 ? (n - 1 + names.length) % names.length : (n + 1) % names.length));
        }}>
          {names.length > 1 && <span className="hero-dots it-dots" aria-hidden="true">{names.map((d, i) => <i key={d} className={i === shown ? 'on' : ''} />)}</span>}
          <LikeButton trip={trip} className="corner" />
          <span className="it-cover-txt">
            <span className="idea-country"><Flag country={trip.country} size={18} />{trip.country} · {trip.days} days</span>
            <b className="ex-deck-title">{trip.title}</b>
            <span className="ex-deck-route">{routeLine(trip)}</span>
          </span>
          <button className="it-more" aria-label={`More about ${trip.title}`} onClick={() => scroller.current?.scrollTo({ top: scroller.current.clientHeight - 60, behavior: 'smooth' })}>
            <IconDown />
          </button>
        </div>
        <div className="it-content">
          <span className="handle" aria-hidden="true" />
          {opened ? <TripDetail trip={trip} {...detail} /> : <p className="ex-sum">{trip.summary}</p>}
        </div>
      </div>
    </article>
  );
}

/** A trip in a list: its picture on the left and the words on the right; it opens in place. */
export function TripRow({ trip, ...detail }: { trip: ExploreTrip } & Detail) {
  const [open, setOpen] = useState(false);
  return (
    <article className={`ex-row${open ? ' open' : ''}`}>
      <div className="ex-row-head" role="button" tabIndex={0} aria-expanded={open} onClick={() => setOpen(!open)} onKeyDown={(e) => e.key === 'Enter' && setOpen(!open)}>
        <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
        <span className="ex-row-txt">
          <small>{trip.country} · {trip.days} days · about {euros(trip.total_each)}</small>
          <b>{trip.title}</b>
          <span>{trip.summary}</span>
        </span>
        <span className="ex-row-side"><LikeButton trip={trip} /><span className="ex-row-chev" aria-hidden="true"><IconDown /></span></span>
      </div>
      {open && <div className="ex-row-body"><TripDetail trip={trip} {...detail} /></div>}
    </article>
  );
}
