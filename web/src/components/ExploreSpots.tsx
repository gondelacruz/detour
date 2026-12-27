import { useState } from 'react';
import { ExploreSpot, ExploreSpots as Found } from '../lib/api';
import { coverNames, pickedOf } from '../lib/cover';
import { rangeText } from '../lib/dates';
import { CATEGORIES, categoryOf } from '../lib/placeKinds';
import { Trip, uid, updateTrip, useTrips } from '../lib/trips';
import { IconCheck, IconMap, IconPlus } from './Icons';
import { Picture } from './Picture';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

// Explore's answer to a search for places rather than trips ("tapas in Madrid", "Sagrada Familia"): the places themselves, each
// with its photo (Google Maps' own for a restaurant), its rating and price when Google has them, and why it is worth it. Saved to a
// trip, a place goes on that trip's Vision board; Explore stays open.

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const low = (s?: string) => (s || '').toLowerCase();

export type SpotView = 'grid' | 'cards' | 'list';

const factsOf = (s: ExploreSpot) => [
  s.rating ? `★ ${s.rating.toFixed(1)}${s.reviews ? ` (${s.reviews >= 1000 ? `${Math.round(s.reviews / 100) / 10}k` : s.reviews})` : ''}` : '',
  s.price, CAT_ONE[categoryOf(s.kind, s.name)],
].filter(Boolean).join(' · ');
const mapsOf = (s: ExploreSpot, city: string) => s.maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${city}`)}`;

/** The + in a place's corner: add it to a trip (a tick once it is on one) */
function AddCorner({ s, on, onAdd, size = 'small' }: { s: ExploreSpot; on: boolean; onAdd: () => void; size?: 'small' | 'big' | 'row' }) {
  return (
    <button className={`exs-add ${size}${on ? ' on' : ''}`} aria-label={on ? `${s.name} is on a trip` : `Add ${s.name} to a trip`}
      onClick={(e) => { e.stopPropagation(); onAdd(); }}>
      {on ? <IconCheck size={size === 'big' ? 18 : 15} /> : <IconPlus />}
    </button>
  );
}

/** The places found, like Explore's trips: two by two, one full card at a time, or a list (as the view picked) */
export function SpotResults({ found, view }: { found: Found; view: SpotView }) {
  const [saving, setSaving] = useState<ExploreSpot | null>(null);
  const [open, setOpen] = useState<ExploreSpot | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const city = found.city;
  const on = (s: ExploreSpot) => saved.includes(s.name);
  return (
    <section className={`ex-sec exs exs-${view}`}>
      <h2 className="ex-h">{found.title}<small>{found.from_maps ? 'From Google Maps' : city}</small></h2>
      {view === 'cards' ? (
        <div className="it-deck ex-deck exs-deck">
          {found.spots.map((s) => (
            <article key={s.name} className="it-card exs-big" aria-label={s.name}>
              <Picture src={s.photo || undefined} name={s.name} country={city} place kind={s.kind} alt="" className="it-bg" />
              <div className="it-cover">
                <AddCorner s={s} on={on(s)} onAdd={() => setSaving(s)} size="big" />
                <span className="it-cover-txt">
                  {factsOf(s) && <span className="idea-country">{factsOf(s)}</span>}
                  <b className="ex-deck-title">{s.name}</b>
                  {s.why && <span className="ex-deck-route">{s.why}</span>}
                  <a className="exs-maps" href={mapsOf(s, city)} target="_blank" rel="noopener noreferrer"><IconMap size={14} />Open in Google Maps</a>
                </span>
              </div>
            </article>
          ))}
        </div>
      ) : view === 'list' ? (
        <div className="ex-rows">
          {found.spots.map((s) => (
            <article key={s.name} className="ex-row">
              <div className="ex-row-head" role="button" tabIndex={0} onClick={() => setOpen(s)} onKeyDown={(e) => e.key === 'Enter' && setOpen(s)}>
                <Picture src={s.photo || undefined} name={s.name} country={city} place kind={s.kind} alt="" />
                <span className="ex-row-txt">
                  {factsOf(s) && <small>{factsOf(s)}</small>}
                  <b>{s.name}</b>
                  {s.why && <span>{s.why}</span>}
                </span>
                <span className="ex-row-side"><AddCorner s={s} on={on(s)} onAdd={() => setSaving(s)} size="row" /></span>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="ex-grid">
          {found.spots.map((s) => (
            <div key={s.name} className="ex-card exs-card" role="button" tabIndex={0} onClick={() => setOpen(s)} onKeyDown={(e) => e.key === 'Enter' && setOpen(s)}>
              <Picture src={s.photo || undefined} name={s.name} country={city} place kind={s.kind} alt="" />
              <AddCorner s={s} on={on(s)} onAdd={() => setSaving(s)} />
              <span className="ex-card-txt">
                <b>{s.name}</b>
                {factsOf(s) && <small>{factsOf(s)}</small>}
              </span>
            </div>
          ))}
        </div>
      )}
      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          <div className="exs-sheet">
            <div className="exs-sheet-pic"><Picture src={open.photo || undefined} name={open.name} country={city} place kind={open.kind} alt="" /></div>
            {factsOf(open) && <small className="exs-facts">{factsOf(open)}</small>}
            {open.why && <p>{open.why}</p>}
            {open.area && <p className="small muted">{open.area}, {city}</p>}
            <div className="ex-actions two">
              <a className="btn" href={mapsOf(open, city)} target="_blank" rel="noopener noreferrer"><IconMap size={15} />Maps</a>
              <button className="btn big" onClick={() => { const s = open; setOpen(null); setSaving(s); }}><IconPlus />{on(open) ? 'Add to another trip' : 'Add to a trip'}</button>
            </div>
          </div>
        </Sheet>
      )}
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
        ...(spot.lat != null && spot.lon != null ? { lat: spot.lat, lon: spot.lon } : {}),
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
