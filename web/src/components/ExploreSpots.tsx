import { useState } from 'react';
import { ExploreSpot, ExploreSpots as Found } from '../lib/api';
import { coverNames, pickedOf } from '../lib/cover';
import { rangeText } from '../lib/dates';
import { CATEGORIES, categoryOf } from '../lib/placeKinds';
import { Trip, uid, updateTrip, useTrips } from '../lib/trips';
import { IconBookmark, IconCheck } from './Icons';
import { Picture } from './Picture';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

// Explore's answer to a search for places rather than trips ("tapas in Madrid", "Sagrada Familia"): the places themselves, each
// with its photo (Google Maps' own for a restaurant), its rating and price when Google has them, and why it is worth it. Saved to a
// trip, a place goes to that trip's Places and its Vision board.

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const low = (s?: string) => (s || '').toLowerCase();

export function SpotResults({ found }: { found: Found }) {
  const [saving, setSaving] = useState<ExploreSpot | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  return (
    <section className="ex-sec exs">
      <h2 className="ex-h">{found.title}<small>{found.from_maps ? 'From Google Maps' : found.city}</small></h2>
      <div className="exs-grid">
        {found.spots.map((s) => {
          const cat = categoryOf(s.kind, s.name);
          const facts = [s.rating ? `★ ${s.rating.toFixed(1)}${s.reviews ? ` (${s.reviews >= 1000 ? `${Math.round(s.reviews / 100) / 10}k` : s.reviews})` : ''}` : '', s.price, CAT_ONE[cat]].filter(Boolean);
          const isSaved = saved.includes(s.name);
          return (
            <article key={s.name} className="exs-card">
              <a className="exs-pic" href={s.maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${found.city}`)}`} target="_blank" rel="noopener noreferrer" aria-label={`${s.name} on Google Maps`}>
                <Picture src={s.photo || undefined} name={s.name} country={found.city} place kind={s.kind} alt="" />
              </a>
              <button className={`exs-save${isSaved ? ' on' : ''}`} aria-label={isSaved ? `${s.name} is saved` : `Save ${s.name} to a trip`} onClick={() => setSaving(s)}>
                {isSaved ? <IconCheck size={15} /> : <IconBookmark size={15} />}
              </button>
              <div className="exs-txt">
                <b>{s.name}</b>
                {facts.length > 0 && <small className="exs-facts">{facts.join(' · ')}</small>}
                {s.why && <p>{s.why}</p>}
              </div>
            </article>
          );
        })}
      </div>
      {saving && <SaveSpotSheet spot={saving} found={found} onClose={() => setSaving(null)} onSaved={() => setSaved((l) => [...l, saving.name])} />}
    </section>
  );
}

/** Which trip it goes to: the ones going to that city first, then that country, then the rest */
function SaveSpotSheet({ spot, found, onClose, onSaved }: { spot: ExploreSpot; found: Found; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const city = low(found.city);
  const stopOf = (t: Trip) => [t.destination?.name, ...(t.plan?.stops || []).map((s) => s.name)].find((n) => low(n) === city || (city && low(n).includes(city)));
  const score = (t: Trip) => (stopOf(t) ? 0 : found.country && [t.destination?.name, t.destination?.country].some((n) => low(n) === low(found.country)) ? 1 : 2);
  const trips = useTrips().filter((t) => t.destination).sort((a, b) => score(a) - score(b));
  const save = (t: Trip) => {
    const already = (t.places || []).some((p) => low(p.name) === low(spot.name));
    if (!already) {
      updateTrip(t.id, (x) => ({ ...x, places: [...(x.places || []), {
        id: uid(), name: spot.name, stop: stopOf(t) || found.city, area: spot.area || undefined, note: spot.why || undefined, kind: spot.kind,
        source: 'typed', via: `From “${found.title}” on Explore`, addedAt: new Date().toISOString(),
        ...(spot.photo ? { post: { image: spot.photo, at: new Date().toISOString() } } : {}),
      }] }));
    }
    onSaved();
    onClose();
    toast(already ? `${spot.name} is already in ${t.title}` : `${spot.name} is on ${t.title}'s Vision board`);
  };
  return (
    <Sheet title={`Save ${spot.name} to…`} onClose={onClose}>
      <div className="pick-trips" role="list">
        {trips.map((t) => (
          <button key={t.id} role="listitem" className="pick-trip" onClick={() => save(t)}>
            <Picture src={pickedOf(t)[0]} name={coverNames(t)[0]} country={t.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
            {score(t) === 0 && <span className="pick-match">{found.city}</span>}
            <span className="pick-txt"><b>{t.title}</b><small>{t.dates ? rangeText(t.dates.start, t.dates.end) : t.explore ? 'Idea' : 'Plan'}</small></span>
          </button>
        ))}
      </div>
      {!trips.length && <p className="small muted">No trips yet. Add one from the Board, then save places to it.</p>}
    </Sheet>
  );
}
