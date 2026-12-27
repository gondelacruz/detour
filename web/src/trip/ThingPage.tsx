import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { IconBack, IconCheck, IconClock, IconMap, IconPlus, IconSpark, IconSun, IconTicket } from '../components/Icons';
import { Picture } from '../components/Picture';
import { SpotsMap } from '../components/SpotsMap';
import { embedOf, embedShape } from '../lib/embed';
import { CATEGORIES } from '../lib/placeKinds';
import { placePointOf } from '../lib/pictures';
import { mapsLink } from '../lib/schedule';
import { Trip } from '../lib/trips';
import { dayOfThing, Thing } from '../lib/vision';
import { useBrief } from './Activity';

/* A thing saved on the Vision board, over the whole screen: the post itself playing at the top (TikTok, Instagram, YouTube) or the
   place's own photo, then what it is and why it is worth it, what to order or not to miss, tips, a rough cost and the best time,
   where it is, and what is close by. Written by the AI from the place (and what the post said about it), kept on this device. */

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const FOOD = new Set(['restaurant', 'cafe', 'bar']);

export function ThingPage({ trip, x, onClose, onPlus, onHide }: { trip: Trip; x: Thing; onClose: () => void; onPlus: () => void; onHide: () => void }) {
  const country = trip.destination?.kind === 'city' ? trip.destination.country : trip.destination?.name;
  const city = x.city;
  const about = [x.note, x.source === 'shared' ? x.post?.caption : ''].filter(Boolean).join(' · ').slice(0, 240);
  const { brief, problem } = useBrief({ name: x.name, kind: x.kind, area: '', note: about }, city || country || '', country);
  const play = x.source === 'shared' ? embedOf(x.link, x.post?.embed) : '';
  const day = dayOfThing(trip, x);
  const author = x.post?.author || (x.via?.split(' · ')[1] || '').trim();
  const who = author ? (x.from === 'TikTok' || x.from === 'Instagram' ? `@${author.replace(/^@/, '')}` : author) : '';
  // Where it really is: its own point, its Google Maps listing or its Wikipedia page near the city; no map rather than a wrong one
  const [at, setAt] = useState<{ lat: number; lon: number } | null | undefined>(x.lat != null && x.lon != null ? { lat: x.lat, lon: x.lon } : undefined);
  useEffect(() => {
    if (at || !city) { if (!city) setAt(null); return; }
    let live = true;
    placePointOf(x.name, city, x.kind).then((p) => live && setAt(p)).catch(() => live && setAt(null));
    return () => { live = false; };
  }, [x.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const b = document.body; const was = b.style.overflow; b.style.overflow = 'hidden'; return () => { b.style.overflow = was; }; }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);

  const facts = [
    brief?.best_time ? { k: 'Best time', v: brief.best_time, icon: <IconSun /> } : null,
    brief?.how_long ? { k: 'How long', v: brief.how_long, icon: <IconClock /> } : null,
    brief?.cost ? { k: 'Cost', v: brief.cost, icon: <IconTicket /> } : null,
  ].filter(Boolean) as { k: string; v: string; icon: JSX.Element }[];

  return createPortal(
    <div className="act tp" role="dialog" aria-modal="true" aria-label={x.name}>
      {play ? (
        <div className={`tp-play tp-${embedShape(play)}`}>
          {/* Just the video: the player is clipped to it and does not scroll (Instagram's page around it is cut off) */}
          <div className="tp-frame">
            <iframe src={play} title={`${x.name} on ${x.from}`} scrolling="no" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin" />
          </div>
          <button className="round act-back" aria-label="Back to the board" onClick={onClose}><IconBack /></button>
        </div>
      ) : (
        <div className="act-hero">
          <Picture src={x.post?.image} name={x.name} country={city || country} place={!!city} kind={x.kind} alt="" className="act-pic" />
          <button className="round act-back" aria-label="Back to the board" onClick={onClose}><IconBack /></button>
          <span className="act-kind">{CAT_ONE[x.cat] || 'Place'}</span>
        </div>
      )}
      <div className="act-body">
        <small className="k" style={{ color: 'var(--accent)' }}>{[city, CAT_ONE[x.cat], day >= 0 ? `On day ${day + 1}` : ''].filter(Boolean).join(' · ')}</small>
        <h1 className="serif act-name">{x.name}</h1>
        <p className="tp-from">
          {x.source === 'shared' ? (
            <>Saved from {x.link ? <a href={x.link} target="_blank" rel="noopener noreferrer">{who ? `${who} on ${x.from}` : x.from}</a> : who ? `${who} on ${x.from}` : x.from}</>
          ) : x.ideaId ? <>From <Link to={`/trip/${x.ideaId}`}>“{x.from}”</Link> on Explore</> : <>From “{x.from}” on Explore</>}
        </p>

        <div className="tp-acts">
          <button className={`btn${day >= 0 ? ' line' : ''}`} onClick={onPlus}>{day >= 0 ? <><IconCheck />Day {day + 1} · Move</> : <><IconPlus />Add to a day</>}</button>
          <a className="btn line" href={mapsLink(x.name, city)} target="_blank" rel="noopener noreferrer"><IconMap />Maps</a>
        </div>

        {facts.length > 0 && <div className="tp-facts">{facts.map((f) => <span key={f.k}><i aria-hidden="true">{f.icon}</i><span><small>{f.k}</small><b>{f.v}</b></span></span>)}</div>}
        {brief?.good_for?.length ? <div className="act-tags">{brief.good_for.map((g) => <span key={g}>{g}</span>)}</div> : null}

        {!brief && !problem && <p className="act-loading"><IconSpark /><span>Finding out what it is and what's good there…</span></p>}
        {problem && !brief && <p className="small muted">{problem}</p>}
        {brief?.about && <section className="act-sec"><h2>What it is</h2><p>{brief.about}</p></section>}
        {brief?.highlights?.length ? (
          <section className="act-sec"><h2>{FOOD.has(x.cat) ? 'What to order' : "Don't miss"}</h2><ul className="act-list hi">{brief.highlights.map((h) => <li key={h}>{h}</li>)}</ul></section>
        ) : null}
        {brief?.tips?.length ? (
          <section className="act-sec"><h2>Tips</h2><ul className="act-list tip">{brief.tips.map((h) => <li key={h}>{h}</li>)}</ul></section>
        ) : null}

        {city && (
          <section className="act-sec">
            <h2>Where it is</h2>
            {at && <SpotsMap trip={{ ...trip, destination: trip.destination ? { ...trip.destination, lat: at.lat, lon: at.lon } : trip.destination }} spots={[{ name: x.name, stop: city, lat: at.lat, lon: at.lon }]} height={190} line={false} labels />}
            {at === undefined && <div className="tp-map-wait" aria-hidden="true" />}
            <div className="act-row">
              <a className="btn line" href={mapsLink(x.name, city)} target="_blank" rel="noopener noreferrer">Open in Maps</a>
              <a className="btn line" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${x.name} ${city}`)}`} target="_blank" rel="noopener noreferrer">Directions</a>
            </div>
          </section>
        )}

        {brief?.nearby?.length ? (
          <section className="act-sec">
            <h2>Close by</h2>
            {brief.nearby.map((n) => (
              <div key={n.name} className="act-near">
                <Picture name={n.name} country={city} place={!!city} alt="" className="act-near-pic" />
                <span><b>{n.name}</b><small>{n.why}</small></span>
              </div>
            ))}
          </section>
        ) : null}

        {brief && <p className="small muted">Written by the AI. Check opening times and prices before you go.</p>}
        <button className="link-btn tp-hide" onClick={onHide}>Take it off the board</button>
      </div>
    </div>,
    document.body,
  );
}
