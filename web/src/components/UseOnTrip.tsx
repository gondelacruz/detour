import { useState, useSyncExternalStore } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconNext, IconSpark } from './Icons';
import type { ExploreTrip } from '../lib/api';
import { addToDay, addToPlaces, applyAll, daysIn, daysOfTrip, PlanEntry, replaceDay } from '../lib/applyPlan';
import { rangeText, todayIso } from '../lib/dates';
import { coverNames, pickedOf } from '../lib/cover';
import { Picture } from './Picture';
import { dateOfDay } from '../lib/schedule';
import { parse } from '../lib/dates';
import { Trip, updateTrip, useTrip, useTrips } from '../lib/trips';
import { planOf, useLiked } from './ExploreTrip';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

// Explore opened from a trip's days ("Explore itineraries"): the trip the itineraries are for, kept for the visit, so any
// trip on Explore can be used on it, all of it or a day.

const KEY = 'detour.v2.itinerariesFor';
const listeners = new Set<() => void>();
let current = (() => { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } })();
export function setItinerariesFor(id: string) {
  current = id;
  try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
export function useItinerariesFor(): Trip | undefined {
  const id = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current);
  const trip = useTrip(id || undefined);
  return trip && !trip.deleted ? trip : undefined;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Under an Explore trip's days: use all of them on your trip */
export function UseWhole({ trip, plan }: { trip: ExploreTrip; plan: PlanEntry[] }) {
  const target = useItinerariesFor();
  const toast = useToast();
  const go = useNavigate();
  if (!target || !plan.length) return null;
  const has = !!target.schedule?.days.some((d) => d.items.length);
  return (
    <div className="use-whole">
      <button className="btn big" onClick={() => {
        if (has && !confirm(`Use “${trip.title}” for every day of ${target.title}? The days you planned are replaced.`)) return;
        updateTrip(target.id, (t) => applyAll(t, plan));
        toast(`${target.title} now follows “${trip.title}”`);
        setItinerariesFor('');
        go(`/trip/${target.id}/schedule`);
      }}>Use this itinerary for {target.title}</button>
      <p className="small muted">Or tap one day above to use just that day.</p>
    </div>
  );
}

/** One day of an Explore trip: a button to use it on your trip, when Explore was opened from one */
export function UseDayButton({ trip, entry }: { trip: ExploreTrip; entry: PlanEntry }) {
  const target = useItinerariesFor();
  const [open, setOpen] = useState(false);
  if (!target) return null;
  return (
    <>
      <button className="use-day" onClick={() => setOpen(true)}>Use this day</button>
      {open && <UseDaySheet target={target} from={trip} entry={entry} onClose={() => setOpen(false)} />}
    </>
  );
}

type Mode = 'replace' | 'add';

export function UseDaySheet({ target, from, entry, onClose }: { target: Trip; from: ExploreTrip; entry: PlanEntry; onClose: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode | null>(null);
  const range = daysIn(entry);
  const [part, setPart] = useState<number | undefined>(range.length > 1 ? range[0] : undefined);
  const days = daysOfTrip(target);
  const pick = (i: number) => {
    updateTrip(target.id, (t) => (mode === 'replace' ? replaceDay(t, entry, i, part) : addToDay(t, entry, i, part)));
    toast(mode === 'replace' ? `Day ${i + 1} of ${target.title} replaced` : `Added to day ${i + 1} of ${target.title}`);
    onClose();
  };
  return (
    <Sheet title={`${range.length > 1 ? 'Days' : 'Day'} ${entry.days} · ${entry.place}`} onClose={onClose}>
      <p className="small muted" style={{ marginBottom: 12 }}>{entry.text}</p>
      {range.length > 1 && (
        <>
          <span className="k">Which of these days</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0 14px' }}>
            {range.map((n) => <button key={n} className={`chip${part === n ? ' on' : ''}`} aria-pressed={part === n} onClick={() => setPart(n)}>Day {n}</button>)}
          </div>
        </>
      )}
      {!mode ? (
        <div className="use-modes">
          <button onClick={() => setMode('replace')}><b>Replace a day</b><span>This day instead of one of yours</span></button>
          <button onClick={() => setMode('add')}><b>Add to a day</b><span>Its plans added to one of your days</span></button>
          <button onClick={() => {
            updateTrip(target.id, (t) => addToPlaces(t, entry, from.title, part));
            toast(`Saved to the places of ${target.title}, to fit in later`);
            onClose();
          }}><b>Save to places</b><span>Keep its spots in {target.title}’s places for later</span></button>
        </div>
      ) : (
        <>
          <span className="k">{mode === 'replace' ? 'Which day does it replace?' : 'Add it to which day?'}</span>
          <div className="use-days">
            {days.map((d, i) => {
              const date = dateOfDay(target, i);
              return (
                <button key={d.id} onClick={() => pick(i)}>
                  <small>{date ? `${DOW[parse(date).getDay()]} ${parse(date).getDate()}` : `Day ${i + 1}`}</small>
                  <b>{d.items.length ? d.title : `Day ${i + 1} · free`}</b>
                  <span>{d.stop}{d.items.length ? ` · ${d.items.length} plan${d.items.length === 1 ? '' : 's'}` : ''}</span>
                </button>
              );
            })}
          </div>
          <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setMode(null)}>Back</button>
        </>
      )}
    </Sheet>
  );
}

/** "Explore itineraries": Explore, asked for other ways to spend the same days in the same place (for one of your trips, each
    one can then be used on it) */
export function ItinerariesLink({ q, sub, forId }: { q: string; sub: string; forId?: string }) {
  return (
    <Link className="explore-its" to={`/explore?q=${encodeURIComponent(q)}${forId ? `&for=${forId}` : ''}`}>
      <span className="bubble-ico"><IconSpark /></span>
      <span><b>Explore itineraries</b><small>{sub}</small></span>
      <IconNext />
    </Link>
  );
}

/** Held down on a trip or one of its days on Explore: add it to one of your trips (or ideas). A whole trip gives its days as the
    itinerary or its places for later; a day can replace a day, go into one, or go to the places. */
export function AddToTripSheet({ from, entry, onClose }: { from: ExploreTrip; entry?: PlanEntry; onClose: () => void }) {
  const trips = byMatch(useTrips().filter((t) => t.destination), from, entry);
  const { isLiked, like } = useLiked();
  const toast = useToast();
  const go = useNavigate();
  const [busy, setBusy] = useState('');
  // Straight to the trip's places: from there each one goes on a day
  const add = async (target: Trip) => {
    setBusy(target.id);
    try {
      const plan = entry ? [entry] : await planOf(from);
      const before = (target.places || []).length;
      let after = before;
      updateTrip(target.id, (t) => { const x = plan.reduce((y, e) => addToPlaces(y, e, from.title), t); after = (x.places || []).length; return x; });
      const n = after - before;
      toast(n ? `${n} place${n > 1 ? 's' : ''} added to ${target.title}` : `Those are already in ${target.title}`);
      onClose();
      go(`/trip/${target.id}/places`);
    } catch {
      toast('Couldn’t get its places just now. Try again in a moment.');
      setBusy('');
    }
  };
  return (
    <Sheet title={entry ? 'Add these places to a trip' : 'Add its places to a trip'} onClose={onClose}>
      <p className="small muted" style={{ marginBottom: 12 }}>{entry ? `${entry.place}: ${entry.text}` : `Everything “${from.title}” does goes to the trip’s Places. Put them on days from there.`}</p>
      {!entry && !isLiked(from) && (
        <button className="use-new" onClick={() => { const idea = like(from); toast('Saved as an idea'); onClose(); go(`/trip/${idea.id}`); }}>
          <b>Save as a new idea</b><span>Its own trip, on the Board under Ideas</span>
        </button>
      )}
      <div className="pick-trips" role="list">
        {trips.map((t) => (
          <button key={t.id} role="listitem" className="pick-trip" disabled={!!busy} onClick={() => add(t)}>
            <Picture src={pickedOf(t)[0]} name={coverNames(t)[0]} country={t.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
            {(busy === t.id || matches(t, from, entry)) && <span className="pick-match">{busy === t.id ? 'Adding…' : 'Same place'}</span>}
            <span className="pick-txt">
              <b>{t.title}</b>
              <small>{t.dates ? rangeText(t.dates.start, t.dates.end) : t.explore ? 'Idea' : 'Plan'}</small>
            </span>
          </button>
        ))}
      </div>
      {!trips.length && <p className="small muted">No trips yet. {entry ? 'Like the trip first to save it as an idea.' : ''}</p>}
    </Sheet>
  );
}

const low = (s?: string) => (s || '').toLowerCase();
/** Whether a trip of yours goes where the Explore trip (or the day) does: the same city or country */
function matches(t: Trip, from: ExploreTrip, entry?: PlanEntry): boolean {
  const mine = [t.destination?.name, t.destination?.country, ...(t.plan?.stops || []).map((s) => s.name)].map(low).filter(Boolean);
  const theirs = entry ? [entry.place, from.country] : [from.country, ...from.stops.map((s) => s.name)];
  return theirs.map(low).filter(Boolean).some((x) => mine.some((m) => m === x || m.includes(x) || x.includes(m)));
}
/** Your trips, the ones going to the same place first (the city before the country), then the next to come, then the rest */
function byMatch(trips: Trip[], from: ExploreTrip, entry?: PlanEntry): Trip[] {
  const city = low(entry?.place || from.stops[0]?.name);
  const score = (t: Trip) => {
    const names = [t.destination?.name, ...(t.plan?.stops || []).map((s) => s.name)].map(low);
    if (city && names.some((n) => n === city)) return 0;
    if (matches(t, from, entry)) return 1;
    return t.dates && t.dates.end >= todayIso() ? 2 : 3;
  };
  return [...trips].sort((a, b) => score(a) - score(b) || (a.dates?.start || '9').localeCompare(b.dates?.start || '9') || b.updatedAt.localeCompare(a.updatedAt));
}
