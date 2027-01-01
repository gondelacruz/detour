import { useEffect, useRef, useState } from 'react';
import { ApiError, ExploreSpot, ExploreSpots as Found, SpotInfo, exploreSpot } from '../lib/api';
import { coverNames, pickedOf } from '../lib/cover';
import { rangeText } from '../lib/dates';
import { CATEGORIES, categoryOf } from '../lib/placeKinds';
import { Trip, uid, updateTrip, useTrips } from '../lib/trips';
import { IconCheck, IconDown, IconLink, IconMap, IconPlus } from './Icons';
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
  const [rowOpen, setRowOpen] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const city = found.city;
  const on = (s: ExploreSpot) => saved.includes(s.name);
  return (
    <section className={`ex-sec exs exs-${view}`}>
      <h2 className="ex-h">{found.title}<small>{found.from_maps ? 'From Google Maps' : city}</small></h2>
      {view === 'cards' ? (
        <div className="it-deck ex-deck exs-deck">
          {found.spots.map((s) => <SpotCard key={s.name} s={s} found={found} on={on(s)} onAdd={() => setSaving(s)} />)}
        </div>
      ) : view === 'list' ? (
        <div className="ex-rows">
          {found.spots.map((s) => (
            <article key={s.name} className={`ex-row${rowOpen === s.name ? ' open' : ''}`}>
              <div className="ex-row-head" role="button" tabIndex={0} aria-expanded={rowOpen === s.name}
                onClick={() => setRowOpen(rowOpen === s.name ? '' : s.name)} onKeyDown={(e) => e.key === 'Enter' && setRowOpen(rowOpen === s.name ? '' : s.name)}>
                <Picture src={s.photo || undefined} name={s.name} country={city} place kind={s.kind} alt="" />
                <span className="ex-row-txt">
                  {factsOf(s) && <small>{factsOf(s)}</small>}
                  <b>{s.name}</b>
                  {s.why && <span>{s.why}</span>}
                </span>
                <span className="ex-row-side"><AddCorner s={s} on={on(s)} onAdd={() => setSaving(s)} size="row" /><span className="ex-row-chev" aria-hidden="true"><IconDown /></span></span>
              </div>
              {rowOpen === s.name && <div className="ex-row-body"><SpotDetail s={s} found={found} on={on(s)} onAdd={() => setSaving(s)} /></div>}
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
            <SpotDetail s={open} found={found} on={on(open)} onAdd={() => { const s = open; setOpen(null); setSaving(s); }} />
          </div>
        </Sheet>
      )}
      {saving && <SaveSpotSheet spot={saving} found={found} onClose={() => setSaving(null)} onSaved={() => setSaved((l) => [...l, saving.name])} />}
    </section>
  );
}

/** One place as a full card, like Explore's trips: its photo first, and scrolling down shows the rest */
function SpotCard({ s, found, on, onAdd }: { s: ExploreSpot; found: Found; on: boolean; onAdd: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);       // the details are looked up once the card is scrolled into
  return (
    <article className="it-card exs-big" aria-label={s.name}>
      <Picture src={s.photo || undefined} name={s.name} country={found.city} place kind={s.kind} alt="" className="it-bg" />
      <div className="it-scroll" ref={scroller} onScroll={(e) => { if (!opened && e.currentTarget.scrollTop > 40) setOpened(true); }}>
        <div className="it-cover">
          <AddCorner s={s} on={on} onAdd={onAdd} size="big" />
          <span className="it-cover-txt">
            {factsOf(s) && <span className="idea-country">{factsOf(s)}</span>}
            <b className="ex-deck-title">{s.name}</b>
            {s.why && <span className="ex-deck-route">{s.why}</span>}
          </span>
          <button className="it-more" aria-label={`More about ${s.name}`} onClick={() => scroller.current?.scrollTo({ top: scroller.current.clientHeight - 60, behavior: 'smooth' })}>
            <IconDown />
          </button>
        </div>
        <div className="it-content">
          <span className="handle" aria-hidden="true" />
          {opened ? <SpotDetail s={s} found={found} on={on} onAdd={onAdd} /> : <p className="ex-sum">{s.why}</p>}
        </div>
      </div>
    </article>
  );
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const short = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));
const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);
const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** Everything about one place: what reviewers say, what to order, the menu, tips, hours and a few reviews */
export function SpotDetail({ s, found, on, onAdd }: { s: ExploreSpot; found: Found; on: boolean; onAdd: () => void }) {
  const [info, setInfo] = useState<SpotInfo | null>(null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [allHours, setAllHours] = useState(false);
  useEffect(() => {
    let live = true;
    setError('');
    exploreSpot(s, found.city, found.country).then((got) => live && setInfo(got))
      .catch((err) => live && setError(err instanceof ApiError ? err.message : 'Couldn’t look this up just now.'));
    return () => { live = false; };
  }, [s.name, found.city, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const food = ['restaurant', 'cafe', 'bar'].includes(s.kind);
  const g = info?.google;
  const rating = g?.rating ?? s.rating;
  const count = g?.reviews ?? s.reviews;
  const price = g?.price || s.price;
  const today = DAY_NAMES[new Date().getDay()];
  const todayHours = g?.hours.find(([d]) => d === today)?.[1];
  const actions = (
    <div className="exs-acts">
      <a className="btn" href={mapsOf(s, found.city)} target="_blank" rel="noopener noreferrer"><IconMap size={15} />Maps</a>
      {g?.website && <a className="btn" href={g.website} target="_blank" rel="noopener noreferrer"><IconLink />Website</a>}
      {g?.phone && <a className="btn" href={telOf(g.phone)}>Call</a>}
      <button className="btn big" onClick={onAdd}><IconPlus />{on ? 'Add to another trip' : 'Add to a trip'}</button>
    </div>
  );
  if (!info) {
    return (
      <div className="ex-detail exs-detail">
        {s.why && <p className="ex-sum">{s.why}</p>}
        {error
          ? <p className="small muted">{error} <button className="vb-link" style={{ margin: 0 }} onClick={() => setTries(tries + 1)}>Try again</button></p>
          : <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>{food ? 'Reading the reviews and the menu…' : 'Reading up on it…'}</p>}
        {actions}
      </div>
    );
  }
  return (
    <div className="ex-detail exs-detail">
      <div className="kpi-grid">
        <div><small>Rating</small><b>{rating ? `★ ${rating.toFixed(1)}` : '—'}</b><small>{count ? `${short(count)} reviews on Google` : 'No Google rating'}</small></div>
        <div><small>{food ? 'Price' : 'Kind'}</small><b>{food ? price || '—' : CAT_ONE[categoryOf(s.kind, s.name)] || 'Place'}</b><small>{g?.category || s.area || found.city}</small></div>
        <div><small>Today</small><b className="exs-kpi-sm">{todayHours || '—'}</b><small>{g?.hours.length ? today : 'Hours not listed'}</small></div>
        <div><small>Best time</small><b className="exs-kpi-sm">{info.best_time || '—'}</b><small>{info.written ? 'From the reviews' : ' '}</small></div>
      </div>

      {(info.summary || g?.said.length) ? (
        <>
          <h3 className="ex-sub">What people say</h3>
          {info.summary && <p className="ex-sum exs-sum">{info.summary}</p>}
          {(info.loved.length > 0 || info.watch.length > 0) && (
            <div className="exs-chips">
              {info.loved.map((x) => <span key={x} className="exs-chip good">{x}</span>)}
              {info.watch.map((x) => <span key={x} className="exs-chip watch">{x}</span>)}
            </div>
          )}
          <small className="exs-src">
            {info.from_reviews ? `AI summary of reviews on Google Maps` : info.known ? 'Written by AI from what it knows of this place' : 'The AI doesn’t know this place well, so there are no picks'}
          </small>
        </>
      ) : null}

      {info.picks.length > 0 && (
        <>
          <h3 className="ex-sub">{food ? 'What to order' : 'Don’t miss'}</h3>
          <ol className="exs-picks">
            {info.picks.map((p) => <li key={p.name}><b>{p.name}</b>{p.why && <span>{p.why}</span>}</li>)}
          </ol>
        </>
      )}

      {food && (info.menu.length > 0 || g?.menu) && (
        <>
          <h3 className="ex-sub">On the menu</h3>
          {info.menu.length > 0 && (
            <ul className="exs-menu">
              {info.menu.map((m) => (
                <li key={m.name}><span><b>{m.name}</b>{m.note && <small>{m.note}</small>}</span>{m.price && <em>{m.price}</em>}</li>
              ))}
            </ul>
          )}
          {info.menu.length > 0 && <small className="exs-src">Typical dishes and prices, written by AI: the menu changes, so check it.</small>}
          {g?.menu && <a className="exs-menu-link" href={g.menu} target="_blank" rel="noopener noreferrer"><IconLink />See the full menu</a>}
        </>
      )}

      {(info.tips.length > 0 || (g?.tags.length ?? 0) > 0) && (
        <>
          <h3 className="ex-sub">Good to know</h3>
          {info.tips.length > 0 && <ul className="exs-tips">{info.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
          {g && g.tags.length > 0 && <div className="exs-chips">{g.tags.map((t) => <span key={t} className="exs-chip">{t}</span>)}</div>}
        </>
      )}

      {g && g.hours.length > 0 && (
        <>
          <h3 className="ex-sub">Opening hours</h3>
          <ul className="exs-hours">
            {(allHours ? g.hours : g.hours.filter(([d]) => d === today)).map(([d, h]) => <li key={d} className={d === today ? 'on' : ''}><span>{d}</span><span>{h}</span></li>)}
          </ul>
          {g.hours.length > 1 && <button className="vb-link exs-more" onClick={() => setAllHours(!allHours)}>{allHours ? 'Only today' : 'The whole week'}</button>}
        </>
      )}

      {g && g.review_list.length > 0 && (
        <>
          <h3 className="ex-sub">Reviews</h3>
          <div className="exs-reviews">
            {g.review_list.slice(0, 3).map((r, i) => (
              <figure key={i} className="exs-review">
                <blockquote>{r.text}</blockquote>
                <figcaption>{r.rating ? <span className="exs-stars" aria-label={`${r.rating} stars`}>{stars(r.rating)}</span> : null}{[r.name, r.when].filter(Boolean).join(' · ')}</figcaption>
              </figure>
            ))}
          </div>
        </>
      )}

      {g?.address && <p className="small muted exs-addr">{g.address}</p>}
      {actions}
    </div>
  );
}

/** Which trip it goes to: the ones going to that city first, then that country, then the rest */
function SaveSpotSheet({ spot, found, onClose, onSaved }: { spot: ExploreSpot; found: Found; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const city = low(found.city);
  const stopOf = (t: Trip) => [t.destination?.name, ...(t.plan?.stops || []).map((s) => s.name)].find((n) => low(n) === city || (city && low(n).includes(city)));
  const score = (t: Trip) => (stopOf(t) ? 0 : found.country && [t.destination?.name, t.destination?.country].some((n) => low(n) === low(found.country)) ? 1 : 2);
  const trips = useTrips().sort((a, b) => score(a) - score(b));
  const save = (t: Trip) => {
    const already = (t.places || []).some((p) => low(p.name) === low(spot.name));
    // A trip still deciding where: the spot's city becomes one of the places in the running, if it is not already
    const addCity = !t.destination && !!found.city && !(t.vibe?.ideas || []).some((i) => low(i.place) === city);
    if (addCity) {
      updateTrip(t.id, (x) => ({ ...x, vibe: { ...(x.vibe || { regions: [], feelings: [] }), ideas: [...(x.vibe?.ideas || []), { place: found.city, country: found.country, kind: 'city', why: `${spot.name}: ${spot.why || spot.kind}`, tags: [] }] } }));
    }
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
    toast(already ? `${spot.name} is already in ${t.title}` : addCity ? `${found.city} added to ${t.title}'s places, with ${spot.name}` : t.destination ? `${spot.name} is on ${t.title}'s Vision board` : `${spot.name} saved on ${t.title}`);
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
