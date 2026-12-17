import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { IconClose, IconLink, IconMap, IconPlus } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ApiError, LinkPlaces, linkPlaces } from '../lib/api';
import { dateOfDay, mapsLink, Slot, SLOTS, sortItems } from '../lib/schedule';
import { longDate } from '../lib/dates';
import { SavedPlace, Trip, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

const SOURCE: Record<LinkPlaces['source'], { label: string; bg: string; ink: string }> = {
  tiktok: { label: 'TikTok', bg: '#000', ink: '#fff' }, instagram: { label: 'Instagram', bg: '#f3e0ef', ink: '#8a2c6f' },
  youtube: { label: 'YouTube', bg: '#fde3e1', ink: '#b3261e' }, maps: { label: 'Google Maps', bg: '#e3f1e9', ink: '#1f4f39' }, web: { label: 'Website', bg: '#eef0fb', ink: '#3a4790' },
};

/** The places the group wants to go to: pasted from a link, typed in, or picked from the city guide. */
export default function Places() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const stops = (trip.plan?.stops || []).map((s) => s.name);
  const places = trip.places || [];
  const [url, setUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState<LinkPlaces | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [stop, setStop] = useState(stops[0] || '');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('All');
  const [typed, setTyped] = useState('');
  const [toDay, setToDay] = useState<SavedPlace | null>(null);
  const setPlaces = (next: SavedPlace[]) => updateTrip(trip.id, (t) => ({ ...t, places: next }));

  async function read(link: string) {
    if (!link.trim()) return;
    setReading(true); setError(''); setFound(null);
    try {
      const got = await linkPlaces(link.trim(), stops);
      if (!got.places.length) setError(`Nothing to add from that ${SOURCE[got.source].label} link: no place is named in it. Type the place below instead.`);
      setFound(got);
      setPicked(new Set(got.places.map((_, i) => i)));
      const guess = stops.find((s) => got.places.some((p) => p.area.toLowerCase().includes(s.toLowerCase())) || `${got.title} ${got.text}`.toLowerCase().includes(s.toLowerCase()));
      if (guess) setStop(guess);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That link could not be read just now.');
    } finally {
      setReading(false);
    }
  }
  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { setUrl(text); read(text); return; }
    } catch { /* the browser said no: the box is there to paste into */ }
    document.getElementById('place-link')?.focus();
  }
  function addFound() {
    if (!found) return;
    const via = `${SOURCE[found.source].label}${found.author ? ` · ${found.author}` : ''}`;
    const now = new Date().toISOString();
    const known = new Set(places.map((p) => p.name.toLowerCase()));
    const fresh = found.places.filter((p, i) => picked.has(i) && !known.has(p.name.toLowerCase()))
      .map((p): SavedPlace => ({ id: uid(), name: p.name, area: p.area || undefined, note: p.note || undefined, stop: stop || undefined, source: 'link', link: found.url, via, addedAt: now }));
    setPlaces([...fresh, ...places]);
    toast(fresh.length ? `${fresh.length} place${fresh.length > 1 ? 's' : ''} added` : 'Those are already in your places');
    setFound(null); setUrl('');
  }
  const onDay = (p: SavedPlace) => {
    const i = trip.schedule?.days.findIndex((d) => d.items.some((it) => it.placeId === p.id || it.name.toLowerCase() === p.name.toLowerCase()));
    return i != null && i >= 0 ? i + 1 : 0;
  };
  const shown = places.filter((p) => filter === 'All' || (filter === 'From links' ? p.source === 'link' : p.stop === filter));
  const groups = stops.length > 1 && filter === 'All' ? [...stops, ''].map((s) => ({ stop: s, list: shown.filter((p) => (p.stop || '') === s) })).filter((g) => g.list.length) : [{ stop: filter === 'All' || filter === 'From links' ? '' : filter, list: shown }];
  const suggestions = guideIdeas(trip).filter((g) => !places.some((p) => p.name.toLowerCase() === g.name.toLowerCase())).slice(0, 8);

  return (
    <>
      <div className="paste-card">
        <b className="serif" style={{ display: 'block', fontSize: 21, lineHeight: 1.2 }}>Saw something you love?</b>
        <p style={{ margin: '6px 0 12px', fontSize: 13, lineHeight: 1.45, color: '#c9d2da' }}>Paste the link of a TikTok, an Instagram post, a Google Maps place or any website. We read it and add the places in it.</p>
        <form className="paste-row" onSubmit={(e) => { e.preventDefault(); read(url); }}>
          <label htmlFor="place-link" className="sr">Link</label>
          <input id="place-link" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" inputMode="url" />
          {url.trim() ? <button type="submit" disabled={reading}>{reading ? 'Reading…' : 'Read'}</button> : <button type="button" onClick={paste}><IconLink />Paste</button>}
        </form>
        {reading && <p className="small" style={{ color: '#c9d2da', marginTop: 10 }} aria-live="polite">Reading the link and finding the places…</p>}
      </div>
      {error && <p className="small" role="alert" style={{ color: 'var(--red)', margin: '10px 2px' }}>{error}</p>}
      {found && found.places.length > 0 && (
        <div className="card" style={{ padding: 14, marginTop: 12 }}>
          <span className="pill" style={{ background: SOURCE[found.source].bg, color: SOURCE[found.source].ink }}>{SOURCE[found.source].label}</span>
          {found.title && <p className="small muted" style={{ margin: '8px 0 4px' }}>"{found.title.slice(0, 140)}{found.title.length > 140 ? '…' : ''}"</p>}
          <span className="k" style={{ display: 'block', margin: '10px 0 8px', color: 'var(--accent)' }}>Found {found.places.length} place{found.places.length > 1 ? 's' : ''}</span>
          <div className="pick-list">
            {found.places.map((p, i) => (
              <button key={p.name} aria-pressed={picked.has(i)} onClick={() => { const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setPicked(n); }}>
                <Picture name={p.name} country={stop || trip.destination?.name} alt="" style={{ width: 52, height: 52, borderRadius: 12, flex: 'none' }} />
                <span><b>{p.name}</b><span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ') || ' '}</span></span>
                <span className={`tick${picked.has(i) ? ' on' : ''}`} aria-hidden="true">{picked.has(i) ? '✓' : ''}</span>
              </button>
            ))}
          </div>
          {stops.length > 1 && (
            <>
              <span className="small" style={{ display: 'block', fontWeight: 600, margin: '12px 0 6px' }}>In which place?</span>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{stops.map((s) => <button key={s} className={`chip${stop === s ? ' on' : ''}`} style={{ padding: '7px 12px', fontSize: 13 }} aria-pressed={stop === s} onClick={() => setStop(s)}>{s}</button>)}</div>
            </>
          )}
          <button className="btn big" style={{ marginTop: 14 }} disabled={!picked.size} onClick={addFound}>Add {picked.size} place{picked.size === 1 ? '' : 's'}</button>
        </div>
      )}
      <form className="row" style={{ marginTop: 14 }} onSubmit={(e) => {
        e.preventDefault();
        if (!typed.trim()) return;
        setPlaces([{ id: uid(), name: typed.trim(), stop: (filter !== 'All' && filter !== 'From links' ? filter : stops[0]) || undefined, source: 'typed', addedAt: new Date().toISOString() }, ...places]);
        setTyped('');
      }}>
        <label htmlFor="place-typed" className="sr">Add a place by name</label>
        <input id="place-typed" className="field" style={{ padding: '12px 14px', fontSize: 15 }} placeholder="+ Add a place by name" value={typed} onChange={(e) => setTyped(e.target.value)} />
        {typed.trim() && <button className="btn" type="submit">Add</button>}
      </form>
      {places.length > 0 && (
        <div className="filters scroll" role="group" aria-label="Show">
          {['All', ...(stops.length > 1 ? stops : []), 'From links'].map((f) => <button key={f} className={`chip${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}
        </div>
      )}
      {groups.map((g) => (
        <section key={g.stop || 'all'}>
          {g.stop && stops.length > 1 && <h2 className="serif" style={{ fontSize: 21, margin: '14px 2px 10px' }}>{g.stop}</h2>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: g.stop && stops.length > 1 ? 0 : 12 }}>
            {g.list.map((p) => (
              <div key={p.id} className="card place-card">
                <Picture name={p.name} country={p.stop || trip.destination?.name} alt="" style={{ width: 84, height: 76, borderRadius: 14, flex: 'none' }} />
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <b style={{ fontSize: 14.5 }}>{p.name}</b>
                  {(p.area || p.note) && <span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ')}</span>}
                  <span className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                    <span className="pill" style={{ padding: '3px 8px', fontSize: 10.5, background: '#f1efe8' }}>{p.via || (p.source === 'guide' ? 'City guide' : 'Added by hand')}</span>
                    {onDay(p) > 0 && <span className="pill" style={{ padding: '3px 8px', fontSize: 10.5, background: 'var(--accent-soft)', color: 'var(--accent-dark)' }}>Day {onDay(p)}</span>}
                  </span>
                  {trip.schedule && !onDay(p) && <button className="to-day" onClick={() => setToDay(p)}><IconPlus size={12} />Add to a day</button>}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <a className="icon-btn" href={p.link && p.source === 'link' && /google\.|goo\.gl/.test(p.link) ? p.link : mapsLink(p.name, p.area || p.stop || trip.destination?.name)} target="_blank" rel="noreferrer" aria-label={`${p.name} on the map`}><IconMap /></a>
                  <button className="icon-btn" aria-label={`Remove ${p.name}`} onClick={() => setPlaces(places.filter((x) => x.id !== p.id))}><IconClose /></button>
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {toDay && <ToDaySheet trip={trip} place={toDay} onClose={() => setToDay(null)} onDone={(n) => { setToDay(null); toast(`On day ${n}`); }} />}
      {!places.length && <p className="small muted" style={{ margin: '14px 2px' }}>No places yet. Paste a link, type one, or start with the ideas below.</p>}
      {suggestions.length > 0 && (
        <>
          <h2 className="serif" style={{ fontSize: 21, margin: '22px 2px 4px' }}>Ideas from the city guide</h2>
          <p className="small muted" style={{ margin: '0 2px 10px' }}>Tap to keep one in your places.</p>
          <div className="guide-grid">
            {suggestions.map((g) => (
              <button key={g.name} className="card guide-card" onClick={() => setPlaces([{ id: uid(), name: g.name, area: g.area, note: g.note, kind: g.kind, stop: g.stop, source: 'guide', addedAt: new Date().toISOString() }, ...places])}>
                <Picture name={g.name} country={g.stop} alt="" style={{ height: 96 }} />
                <span style={{ display: 'block', padding: '8px 10px 10px' }}><b style={{ display: 'block', fontSize: 13.5 }}>{g.name}</b><span className="small muted">{g.stop}</span></span>
                <span className="guide-add" aria-hidden="true"><IconPlus size={14} /></span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Places from the city guides: the schedule's pool once the days are planned, else the destination's highlights. */
function guideIdeas(t: Trip): { name: string; area?: string; note?: string; kind?: string; stop?: string }[] {
  if (t.schedule) {
    const inDays = new Set(t.schedule.days.flatMap((d) => sortItems(d.items).map((i) => i.name.toLowerCase())));
    return Object.entries(t.schedule.pool).flatMap(([stop, list]) => list.filter((p) => !inDays.has(p.name.toLowerCase())).map((p) => ({ ...p, stop })));
  }
  return (t.highlights || []).map((h) => ({ name: h, stop: t.plan?.stops[0]?.name || t.destination?.name }));
}

/** A saved place onto a day of the schedule: which day, then when in it. */
function ToDaySheet({ trip, place, onClose, onDone }: { trip: Trip; place: SavedPlace; onClose: () => void; onDone: (day: number) => void }) {
  const days = trip.schedule?.days || [];
  const first = Math.max(0, days.findIndex((d) => !place.stop || d.stop === place.stop));
  const [di, setDi] = useState(first);
  const [slot, setSlot] = useState<Slot>(place.kind === 'food' ? 'Lunch' : 'Afternoon');
  const add = () => {
    const day = days[di];
    if (!day) return;
    updateTrip(trip.id, (t) => ({ ...t, schedule: { ...t.schedule!, days: t.schedule!.days.map((d) => (d.id === day.id ? { ...d, items: [...d.items, { id: uid(), when: slot, kind: place.kind || 'sight', name: place.name, area: place.area, note: place.note, placeId: place.id }] } : d)) } }));
    onDone(di + 1);
  };
  return (
    <Sheet title={`Add ${place.name} to a day`} onClose={onClose}>
      <span className="k">Which day</span>
      <div className="day-strip scroll" style={{ margin: '8px 0 14px', padding: 0 }}>
        {days.map((d, i) => { const dd = dateOfDay(trip, i); return <button key={d.id} className={`day-chip${i === di ? ' on' : ''}`} aria-pressed={i === di} onClick={() => setDi(i)}><small>Day {i + 1}</small><b>{dd ? longDate(dd).split(' ').slice(0, 2).join(' ') : i + 1}</b><small>{d.stop}</small></button>; })}
      </div>
      <span className="k">When</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0 16px' }}>
        {SLOTS.map((x) => <button key={x} className={`chip${slot === x ? ' on' : ''}`} style={{ padding: '7px 12px', fontSize: 13 }} aria-pressed={slot === x} onClick={() => setSlot(x)}>{x}</button>)}
      </div>
      <button className="btn big" onClick={add}>Add to day {di + 1}</button>
    </Sheet>
  );
}
