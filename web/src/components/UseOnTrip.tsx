import { useState, useSyncExternalStore } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconNext, IconSpark } from './Icons';
import type { ExploreTrip } from '../lib/api';
import { addToDay, addToPlaces, applyAll, daysIn, daysOfTrip, PlanEntry, replaceDay } from '../lib/applyPlan';
import { dateOfDay } from '../lib/schedule';
import { parse } from '../lib/dates';
import { Trip, updateTrip, useTrip } from '../lib/trips';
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

function UseDaySheet({ target, from, entry, onClose }: { target: Trip; from: ExploreTrip; entry: PlanEntry; onClose: () => void }) {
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
