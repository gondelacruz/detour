import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useScreenAi } from '../components/AiBar';
import { IconBack, IconClock, IconMap, IconPencil, IconPlus, IconSpark, IconTrash } from '../components/Icons';
import { Picture } from '../components/Picture';
import { SpotsMap } from '../components/SpotsMap';
import { useToast } from '../components/Toast';
import { ActivityBrief, activityBrief, ApiError } from '../lib/api';
import { longDate } from '../lib/dates';
import { wikiAbout, WikiAbout } from '../lib/pictures';
import { dateOfDay, mapsLink, NOT_A_SPOT, slotOf, sortItems } from '../lib/schedule';
import { DayItem, Trip, uid, updateTrip } from '../lib/trips';
import { tripSpec } from './TripAi';

/* One thing to do on a trip, over the whole screen: its picture, what it is (Wikipedia, and a few lines by the AI), what not to miss,
   tips, how long and when to go, a rough cost, where it is on a map with a way there, what else is that day, and places close by to
   add. The AI bar is about it too ("is it worth it on a rainy day?", "swap it for something cheaper"). */

const KIND: Record<string, string> = { walk: 'Walk', sight: 'Sight', view: 'Viewpoint', market: 'Market', museum: 'Museum', food: 'Food & drink', trip: 'Day trip', travel: 'Getting there', free: 'Free time', stay: 'Hotel', relax: 'Slow time', note: 'Note', flight: 'Flight' };
const BRIEF_KEY = 'detour.v2.brief.';

/** The AI's page about a place (what it is, what not to miss, tips, cost), kept on this device */
export function useBrief(it: Pick<DayItem, 'name' | 'kind' | 'area' | 'note'>, city: string, country?: string) {
  const key = `${BRIEF_KEY}${it.name}|${city}`.toLowerCase();
  const [brief, setBrief] = useState<ActivityBrief | null>(() => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } });
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (brief || NOT_A_SPOT.has(it.kind)) return;
    let live = true;
    activityBrief({ name: it.name, city, country, kind: it.kind, area: it.area, note: it.note })
      .then((b) => { if (!live) return; setBrief(b); try { localStorage.setItem(key, JSON.stringify(b)); } catch { /* full */ } })
      .catch((e) => live && setProblem(e instanceof ApiError ? e.message : 'Couldn’t load more about it just now.'));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { brief, problem };
}

export function Activity({ trip, dayIndex, item, onClose, onOpen, onEdit }: {
  trip: Trip; dayIndex: number; item: DayItem; onClose: () => void; onOpen: (it: DayItem) => void; onEdit: (it: DayItem) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const day = trip.schedule!.days[dayIndex];
  const city = day.stop;
  const country = trip.destination?.kind === 'city' ? trip.destination.country : trip.destination?.name;
  const date = dateOfDay(trip, dayIndex);
  const { brief, problem } = useBrief(item, city, country);
  const [wiki, setWiki] = useState<WikiAbout | null>(null);
  useEffect(() => { let live = true; setWiki(null); if (!NOT_A_SPOT.has(item.kind)) wikiAbout(item.name, city).then((w) => live && setWiki(w)); return () => { live = false; }; }, [item.name, city, item.kind]);
  const others = sortItems(day.items).filter((x) => x.id !== item.id);
  const inTrip = new Set(trip.schedule!.days.flatMap((d) => d.items.map((x) => x.name.toLowerCase())));
  // The page scrolls on its own; the one under it stays put
  useEffect(() => { const b = document.body; const was = b.style.overflow; b.style.overflow = 'hidden'; return () => { b.style.overflow = was; }; }, []);
  useEffect(() => { document.querySelector('.act')?.scrollTo({ top: 0 }); }, [item.id]);

  const addNear = (name: string, why: string) => {
    updateTrip(trip.id, (t) => (t.schedule ? { ...t, schedule: { ...t.schedule, days: t.schedule.days.map((d, i) => (i === dayIndex ? { ...d, items: [...d.items, { id: uid(), when: item.when, kind: 'sight', name, area: item.area, note: why }] } : d)) } } : t));
    toast(`Added to day ${dayIndex + 1}`);
  };
  const remove = () => {
    if (!confirm(`Take ${item.name} out of day ${dayIndex + 1}?`)) return;
    updateTrip(trip.id, (t) => (t.schedule ? { ...t, schedule: { ...t.schedule, days: t.schedule.days.map((d) => ({ ...d, items: d.items.filter((x) => x.id !== item.id) })) } } : t));
    onClose();
  };
  useScreenAi(tripSpec(trip, 'schedule', navigate, { state: { activity: { id: item.id, name: item.name, day: dayIndex + 1, slot: slotOf(item), time: item.time, area: item.area, note: item.note, about: wiki?.extract?.slice(0, 600), brief } } }));

  const facts = [
    item.time || brief?.best_time ? { k: item.time ? 'Time' : 'Best time', v: item.time || brief!.best_time } : null,
    brief?.how_long || item.hours ? { k: 'How long', v: brief?.how_long || `${item.hours} h` } : null,
    brief?.cost ? { k: 'Cost', v: brief.cost } : null,
  ].filter(Boolean) as { k: string; v: string }[];

  return createPortal(
    <div className="act" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="act-hero">
        {wiki?.image ? <img src={wiki.image} alt="" className="act-pic" /> : <Picture name={item.name} country={city} alt="" className="act-pic" />}
        <button className="round act-back" aria-label="Back to the day" onClick={onClose}><IconBack /></button>
        <span className="act-kind">{KIND[item.kind] || 'Plan'}</span>
      </div>
      <div className="act-body">
        <small className="k" style={{ color: 'var(--accent)' }}>Day {dayIndex + 1}{date ? ` · ${longDate(date)}` : ''} · {slotOf(item)}{item.time ? ` · ${item.time}` : ''}</small>
        <h1 className="serif act-name">{item.name}</h1>
        {(item.area || city) && <p className="act-where"><IconMap />{[item.area, city].filter(Boolean).join(', ')}</p>}
        {item.note && <p className="act-note">{item.note}</p>}

        {facts.length > 0 && <div className="act-facts">{facts.map((f) => <span key={f.k}><small>{f.k}</small><b>{f.v}</b></span>)}</div>}
        {brief?.good_for?.length ? <div className="act-tags">{brief.good_for.map((g) => <span key={g}>{g}</span>)}</div> : null}

        {(wiki || brief?.about) && (
          <section className="act-sec">
            <h2>About</h2>
            {brief?.about && <p>{brief.about}</p>}
            {wiki && <p className="act-wiki">{wiki.extract.length > 420 ? `${wiki.extract.slice(0, 420).replace(/\s\S*$/, '')}…` : wiki.extract} {wiki.url && <a href={wiki.url} target="_blank" rel="noopener">Wikipedia</a>}</p>}
          </section>
        )}
        {!brief && !problem && !NOT_A_SPOT.has(item.kind) && <p className="act-loading"><IconSpark /><span>Finding the highlights and tips…</span></p>}
        {problem && !brief && <p className="small muted">{problem}</p>}

        {brief?.highlights?.length ? (
          <section className="act-sec"><h2>Don't miss</h2><ul className="act-list hi">{brief.highlights.map((h) => <li key={h}>{h}</li>)}</ul></section>
        ) : null}
        {brief?.tips?.length ? (
          <section className="act-sec"><h2>Tips</h2><ul className="act-list tip">{brief.tips.map((h) => <li key={h}>{h}</li>)}</ul></section>
        ) : null}

        <section className="act-sec">
          <h2>Where it is</h2>
          <SpotsMap trip={trip} spots={[{ name: item.name, stop: city, sub: item.area, ...(wiki?.lat != null ? { lat: wiki.lat, lon: wiki.lon } : item.lat != null ? { lat: item.lat, lon: item.lon } : {}) }]} height={200} line={false} labels />
          <div className="act-row">
            <a className="btn line" href={mapsLink(item.name, `${item.area || ''} ${city}`)} target="_blank" rel="noopener">Open in Maps</a>
            <a className="btn line" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${item.name} ${city}`)}`} target="_blank" rel="noopener">Directions</a>
          </div>
        </section>

        {brief?.nearby?.length ? (
          <section className="act-sec">
            <h2>Close by</h2>
            {brief.nearby.map((n) => (
              <div key={n.name} className="act-near">
                <Picture name={n.name} country={city} spot={!!city} alt="" className="act-near-pic" />
                <span><b>{n.name}</b><small>{n.why}</small></span>
                {inTrip.has(n.name.toLowerCase()) ? <small className="muted">In the trip</small>
                  : <button aria-label={`Add ${n.name} to day ${dayIndex + 1}`} onClick={() => addNear(n.name, n.why)}><IconPlus /></button>}
              </div>
            ))}
          </section>
        ) : null}

        {others.length > 0 && (
          <section className="act-sec">
            <h2>Also on day {dayIndex + 1}</h2>
            {others.map((o) => (
              <button key={o.id} className="act-other" onClick={() => onOpen(o)}>
                <span className="act-slot">{o.time || slotOf(o)}</span><b>{o.name}</b><IconClock />
              </button>
            ))}
          </section>
        )}

        <div className="act-row act-end">
          <button className="btn line" onClick={() => onEdit(item)}><IconPencil />Change</button>
          <button className="btn line act-del" onClick={remove}><IconTrash />Remove</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
