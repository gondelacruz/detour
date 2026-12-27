import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, DayFillItem, ExploreTrip, dayFill } from '../lib/api';
import { activities } from '../lib/applyPlan';
import { useSpotsAt } from '../lib/geo';
import { IconBack, IconPlus } from './Icons';
import { Picture } from './Picture';
import { MapPin, TripMap } from './TripMap';
import { AddToTripSheet } from './UseOnTrip';

// One day of a trip found on Explore over the whole screen: where to go and where to eat, slot by slot, with a map. The day's
// line from the itinerary is all Explore has, so the AI that fills a trip's days writes the specifics, once a day.

type Entry = ExploreTrip['plan'][number];
const SLOTS = ['Breakfast', 'Morning', 'Lunch', 'Afternoon', 'Dinner', 'Night'];
const filled = new Map<string, Promise<DayFillItem[]>>();

function specificsOf(trip: ExploreTrip, entry: Entry) {
  const key = `${trip.id}|${entry.days}|${entry.place}`;
  if (!filled.has(key)) {
    const p = dayFill({ place: entry.place, country: trip.country, title: entry.text.slice(0, 120), slots: SLOTS, day: [], avoid: [] }).then((r) => r.items);
    p.catch(() => filled.delete(key));
    filled.set(key, p);
  }
  return filled.get(key)!;
}

const EAT = new Set(['Breakfast', 'Lunch', 'Dinner']);
const label = (e: Entry) => `${e.days.includes('–') || e.days.includes('-') ? 'Days' : 'Day'} ${e.days}`;

export function ExploreDayPage({ trip, entry, onClose }: { trip: ExploreTrip; entry: Entry; onClose: () => void }) {
  const [items, setItems] = useState<DayFillItem[] | null>(null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let live = true;
    setError('');
    specificsOf(trip, entry).then((x) => live && setItems(x)).catch((err) => live && setError(err instanceof ApiError ? err.message : 'Couldn’t find the places just now.'));
    return () => { live = false; };
  }, [trip.id, entry.days, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const b = document.body; const was = b.style.overflow; b.style.overflow = 'hidden'; return () => { b.style.overflow = was; }; }, []);

  const stop = trip.stops.find((s) => s.name.toLowerCase() === entry.place.toLowerCase() && s.lat != null && s.lon != null) || trip.stops.find((s) => s.lat != null && s.lon != null);
  const near = stop ? { lat: stop.lat!, lon: stop.lon! } : null;
  const found = useSpotsAt(near && items ? items.map((x) => ({ name: x.name, near })) : []);
  const pins: MapPin[] = (items || []).map((x, i) => (found[x.name] ? { key: `${x.name}-${i}`, ...found[x.name], label: x.name, sub: x.slot, picture: x.name, country: entry.place } : null)).filter(Boolean) as MapPin[];
  const lines = activities(entry.text);
  const eat = (items || []).filter((x) => EAT.has(x.slot) || /restaurant|food|cafe|bar|market/.test(x.kind));

  return createPortal(
    <div className="act tp xd" role="dialog" aria-modal="true" aria-label={`${label(entry)} in ${entry.place}`}>
      <div className="act-hero">
        <Picture name={entry.place} country={trip.country} place alt="" />
        <button className="round act-back" aria-label="Back to the trip" onClick={onClose}><IconBack /></button>
        <button className="round xd-add" aria-label="Add this day to a trip" onClick={() => setAdding(true)}><IconPlus /></button>
      </div>
      <div className="act-body">
        <small className="k" style={{ color: 'var(--accent)' }}>{label(entry)} · {trip.title}</small>
        <h1 className="serif act-name">{entry.place}</h1>
        <p className="xd-sum">{entry.text}</p>

        <section className="act-sec">
          <h2>Where to go</h2>
          {items ? (
            <ol className="xd-list">
              {items.map((x, i) => (
                <li key={`${x.name}-${i}`}>
                  <Picture name={x.name} country={entry.place} place kind={x.kind} alt="" className="xd-pic" />
                  <span className="xd-txt">
                    <small>{x.slot}{x.hours ? ` · ${x.hours < 1 ? `${Math.round(x.hours * 60)} min` : `${x.hours} h`}` : ''}</small>
                    <b>{x.name}</b>
                    {(x.note || x.area) && <span>{[x.area, x.note].filter(Boolean).join(' · ')}</span>}
                  </span>
                </li>
              ))}
            </ol>
          ) : error ? (
            <>
              <ul className="xd-lines">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
              <p className="small muted">{error} <button className="vb-link" style={{ margin: 0 }} onClick={() => setTries(tries + 1)}>Try again</button></p>
            </>
          ) : (
            <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the places for the day…</p>
          )}
        </section>

        {eat.length > 0 && (
          <section className="act-sec">
            <h2>Where to eat</h2>
            <div className="xd-eat">
              {eat.map((x, i) => (
                <span key={`${x.name}-${i}`}>
                  <Picture name={x.name} country={entry.place} place kind={x.kind || 'restaurant'} alt="" />
                  <small>{x.slot}</small><b>{x.name}</b>
                </span>
              ))}
            </div>
          </section>
        )}

        {pins.length > 0 && (
          <section className="act-sec">
            <h2>On the map</h2>
            <div className="ex-map"><TripMap center={pins[0]} pins={pins} line={pins.length > 1} numbers={pins.length > 1} labels={false} height={230} maxZoom={15} gestures="cooperative" /></div>
          </section>
        )}
        <button className="btn big xd-use" onClick={() => setAdding(true)}><IconPlus />Add this day to a trip</button>
        <p className="small muted">Written by the AI. Check opening times before you go.</p>
      </div>
      {adding && <AddToTripSheet from={trip} entry={entry} onClose={() => setAdding(false)} />}
    </div>,
    document.body,
  );
}
