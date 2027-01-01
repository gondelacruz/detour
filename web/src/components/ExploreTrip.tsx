import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, ExploreTrip, explorePlan, faresFrom } from '../lib/api';
import { ExploreDayPage } from './ExploreDay';
import { AddToTripSheet, UseDayButton, UseWhole } from './UseOnTrip';
import { useLongPress } from '../lib/longPress';

/** How long a trip or a day is held before it goes to one of your trips: longer than a menu, so scrolling past never opens it */
const HOLD_MS = 750;
import { useAccount } from '../lib/account';
import { applyAll } from '../lib/applyPlan';
import { ideaFromExplore } from '../lib/ideas';
import { deleteTrip, Person, saveTrip, updateTrip, useTrips } from '../lib/trips';
import { MONTHS } from '../lib/dates';
import { Flag } from './Flag';
import { IconClose, IconDown, IconHeart, IconNext } from './Icons';
import { useToast } from './Toast';
import { Picture } from './Picture';
import { Sheet } from './Sheet';
import { MapPin, TripMap } from './TripMap';

// A trip found on Explore, wherever it shows: Explore's results, Roam's pages. Liking it makes it an idea, a trip of your own on
// the Board under Ideas; holding it down adds it (or one of its days) to a trip you have.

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

// ---- Liked trips: each one is an idea, a trip of your own (lib/ideas.ts), on the Board under Ideas ----
const LIKED_KEY = 'detour.v2.liked';
let moved = false;
export function useLiked() {
  const trips = useTrips();
  const account = useAccount();
  const me: Person = { id: 'me', me: true, name: account.name === 'You' ? 'You' : account.name, from: account.homeCity, passports: account.passports, visas: account.visas };
  const ideaOf = (t: ExploreTrip) => trips.find((x) => x.explore?.id === t.id);
  const like = (t: ExploreTrip) => {
    const idea = saveTrip(ideaFromExplore(t, me));
    // Its days, when Explore had not written them yet
    if (!t.plan.length) planOf(t, me.from).then((plan) => updateTrip(idea.id, (x) => (x.schedule?.days.some((d) => d.items.length) ? x : applyAll(x, plan)))).catch(() => {});
    return idea;
  };
  // Trips liked before ideas: made into ideas once
  useEffect(() => {
    if (moved) return;
    moved = true;
    try {
      const old: ExploreTrip[] = JSON.parse(localStorage.getItem(LIKED_KEY) ?? localStorage.getItem('detour.v2.explore.saved') ?? '[]');
      old.reverse().forEach((t) => { if (t?.id && !trips.some((x) => x.explore?.id === t.id)) like(t); });
      localStorage.removeItem(LIKED_KEY); localStorage.removeItem('detour.v2.explore.saved');
    } catch { /* nothing to move */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    ideaOf,
    isLiked: (t: ExploreTrip) => !!ideaOf(t),
    toggle: (t: ExploreTrip) => { const have = ideaOf(t); if (have) deleteTrip(have.id); else like(t); },
    like,
  };
}

// ---- Day plans: written once per trip, then remembered ----
const plans = new Map<string, Promise<ExploreTrip['plan']>>();
export function planOf(t: ExploreTrip, origin?: string) {
  if (t.plan?.length) return Promise.resolve(t.plan);
  if (!plans.has(t.id)) {
    const p = explorePlan(t, origin).then((r) => r.plan);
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
          <PlanLine key={i} trip={trip} entry={p} />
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

export type Detail = { home?: string; flightFor: (t: ExploreTrip) => number | null; /** In place of Plan this trip: used where the trip is being made already */ onPlan?: (t: ExploreTrip) => void; planLabel?: string };

// Trips taken off Explore with the ×: kept on this device, and never shown again
const HIDDEN_KEY = 'detour.v2.explore.hidden';
let hiddenIds: string[] = (() => { try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); } catch { return []; } })();
const hiddenListeners = new Set<() => void>();
function setHidden(ids: string[]) {
  hiddenIds = ids.slice(-500);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(hiddenIds)); } catch { /* for this visit */ }
  hiddenListeners.forEach((f) => f());
}
export function useHidden() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); hiddenListeners.add(f); return () => { hiddenListeners.delete(f); }; }, []);
  return { isHidden: (t: ExploreTrip) => hiddenIds.includes(t.id), hide: (t: ExploreTrip) => setHidden([...hiddenIds.filter((x) => x !== t.id), t.id]) };
}

/** The × beside the heart: takes the trip off Explore */
export function HideButton({ trip }: { trip: ExploreTrip }) {
  const { hide } = useHidden();
  const say = useToast();
  return (
    <button className="ex-like ex-hide" aria-label={`Remove ${trip.title}`} onClick={(e) => { e.stopPropagation(); hide(trip); say('Removed. You won’t see it again'); }}>
      <IconClose />
    </button>
  );
}

/** The × and the heart, together on a picture's corner (or at a row's side) */
export function TripActions({ trip, size }: { trip: ExploreTrip; size: 'corner' | 'small' | 'row' }) {
  return <span className={`ex-acts ${size}`}><HideButton trip={trip} /><LikeButton trip={trip} /></span>;
}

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
export function TripDetail({ trip, home, flightFor, onPlan, planLabel }: { trip: ExploreTrip } & Detail) {
  const planTrip = usePlanTrip();
  const plan = onPlan || planTrip;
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
          {days.map((p, i) => <PlanLine key={i} trip={trip} entry={p} />)}
        </ol>
      ) : error ? (
        <p className="small muted">{error} <button className="vb-link" style={{ margin: 0 }} onClick={() => setTries(tries + 1)}>Try again</button></p>
      ) : (
        <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Writing the days…</p>
      )}
      {days && <UseWhole trip={trip} plan={days} />}
      <div className="ex-actions">
        <button className="btn big" onClick={() => plan({ ...trip, plan: days || [] })}>{planLabel || 'Plan this trip'}</button>
      </div>
    </div>
  );
}

/** One line of a trip's days; held down, it goes into one of your trips */
function PlanLine({ trip, entry }: { trip: ExploreTrip; entry: ExploreTrip['plan'][number] }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  const press = useLongPress(() => setAdding(true), HOLD_MS);
  return (
    <li {...press.handlers} className="ex-plan-open" role="button" tabIndex={0} aria-label={`See day ${entry.days} in ${entry.place}`}
      onClick={(e) => { if (press.fired.current || (e.target as HTMLElement).closest('button')) return; setOpen(true); }}
      onKeyDown={(e) => e.key === 'Enter' && setOpen(true)}>
      <span className="ex-days">{entry.days.includes('–') || entry.days.includes('-') ? 'Days' : 'Day'} {entry.days}</span>
      <div><b>{entry.place}</b><p>{entry.text}</p><UseDayButton trip={trip} entry={entry} /></div>
      <span className="ex-plan-go" aria-hidden="true"><IconNext /></span>
      {adding && <AddToTripSheet from={trip} entry={entry} onClose={() => setAdding(false)} />}
      {open && <ExploreDayPage trip={trip} entry={entry} onClose={() => setOpen(false)} />}
    </li>
  );
}

/** Held down, a trip goes into one of yours (or becomes an idea) */
function useAddTo(trip: ExploreTrip) {
  const [adding, setAdding] = useState(false);
  const press = useLongPress(() => setAdding(true), HOLD_MS);
  return { handlers: press.handlers, sheet: adding ? <AddToTripSheet from={trip} onClose={() => setAdding(false)} /> : null };
}

/** A trip opened in a sheet: its pictures, then its detail */
export function TripSheet({ trip, onClose, ...detail }: { trip: ExploreTrip; onClose: () => void } & Detail) {
  return (
    <Sheet title={trip.title} onClose={onClose}>
      <div className="ex-pics-wrap">
        <div className="ex-pics">{picturesOf(trip).map((n) => <Picture key={n} name={n} also={[trip.stops[0].name]} country={trip.country} alt="" />)}</div>
        <LikeButton trip={trip} className="corner" />
      </div>
      <TripDetail trip={trip} {...detail} />
    </Sheet>
  );
}

/** A small picture card, for a grid */
export function TripCard({ trip, onOpen, flight }: { trip: ExploreTrip; onOpen: (t: ExploreTrip) => void; flight: number | null }) {
  const add = useAddTo(trip);
  return (
    <div className="ex-card" role="button" tabIndex={0} onClick={() => onOpen(trip)} onKeyDown={(e) => e.key === 'Enter' && onOpen(trip)} {...add.handlers}>
      {add.sheet}
      <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
      {flight != null && <span className="ex-price">✈ {euros(flight)}</span>}
      <TripActions trip={trip} size="small" />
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
  const add = useAddTo(trip);
  return (
    <article className="it-card" aria-label={trip.title}>
      <Picture key={names[shown]} name={names[shown]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" className="it-bg" />
      <div className="it-scroll" ref={scroller} onScroll={(e) => { if (!opened && e.currentTarget.scrollTop > 40) setOpened(true); }}>
        {add.sheet}
        <div className="it-cover" {...add.handlers} onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          const r = e.currentTarget.getBoundingClientRect();
          setShown((n) => (e.clientX < r.left + r.width / 3 ? (n - 1 + names.length) % names.length : (n + 1) % names.length));
        }}>
          {names.length > 1 && <span className="hero-dots it-dots" aria-hidden="true">{names.map((d, i) => <i key={d} className={i === shown ? 'on' : ''} />)}</span>}
          <TripActions trip={trip} size="corner" />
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
  const add = useAddTo(trip);
  return (
    <article className={`ex-row${open ? ' open' : ''}`}>
      {add.sheet}
      <div className="ex-row-head" {...add.handlers} role="button" tabIndex={0} aria-expanded={open} onClick={() => setOpen(!open)} onKeyDown={(e) => e.key === 'Enter' && setOpen(!open)}>
        <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
        <span className="ex-row-txt">
          <small>{trip.country} · {trip.days} days · about {euros(trip.total_each)}</small>
          <b>{trip.title}</b>
          <span>{trip.summary}</span>
        </span>
        <span className="ex-row-side"><TripActions trip={trip} size="row" /><span className="ex-row-chev" aria-hidden="true"><IconDown /></span></span>
      </div>
      {open && <div className="ex-row-body"><TripDetail trip={trip} {...detail} /></div>}
    </article>
  );
}
