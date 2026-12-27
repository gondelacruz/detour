import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { IconBack, IconCheck, IconMore, IconSpark } from '../components/Icons';
import { Picture } from '../components/Picture';
import { useToast } from '../components/Toast';
import { tripArrange } from '../lib/api';
import { daysOfTrip } from '../lib/applyPlan';
import { useLongPress } from '../lib/longPress';
import { CATEGORIES } from '../lib/placeKinds';
import { Trip, updateTrip } from '../lib/trips';
import { adviceRequest, bestDay, dayOfThing, Group, Thing, thingToDay } from '../lib/vision';
import { arrangeThing, Corner } from './BoardTab';

// Several things that came onto the board together (an Explore trip or one of its days, a liked idea, a search's places) as one
// card with their title; opened, all of them over the whole screen, each to open on its own or put on a day, or all at once.

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const cities = (g: Group) => [...new Set(g.things.map((x) => x.city).filter(Boolean))];

export function GroupCard({ trip, g, onOpen, onMenu }: { trip: Trip; g: Group; onOpen: () => void; onMenu: () => void }) {
  const press = useLongPress(onMenu);
  const placed = g.things.filter((x) => dayOfThing(trip, x) >= 0).length;
  const pics = g.things.slice(0, 3);
  return (
    <article className="vb3-card vb3-group tall" onClick={onOpen} {...press.handlers}>
      <div className="vb3-stack">
        {pics.map((x) => <Picture key={x.key} src={x.post?.image} name={x.name} country={x.city || trip.destination?.country} place={!!x.city} kind={x.kind} alt="" />)}
      </div>
      <span className="vb3-who"><i className="vb3-mark-explore">D</i><span>From Explore</span></span>
      <span className="vb3-count-badge">{g.things.length} places</span>
      <span className="vb3-txt">
        <b>{g.title}</b>
        <small>{[cities(g).join(', '), placed ? `${placed} on your days` : ''].filter(Boolean).join(' · ')}</small>
      </span>
    </article>
  );
}

export function GroupPage({ trip, g, onClose, onOpen, onPlus, onMenu }: {
  trip: Trip; g: Group; onClose: () => void; onOpen: (x: Thing) => void; onPlus: (x: Thing) => void; onMenu: () => void;
}) {
  const toast = useToast();
  const [fitting, setFitting] = useState(false);
  const waiting = g.things.filter((x) => dayOfThing(trip, x) < 0);
  const hasDays = daysOfTrip(trip).length > 0;
  useEffect(() => { const b = document.body; const was = b.style.overflow; b.style.overflow = 'hidden'; return () => { b.style.overflow = was; }; }, []);

  async function fitAll() {
    setFitting(true);
    try {
      const res = await tripArrange({ ...adviceRequest(trip, []), things: waiting.slice(0, 30).map(arrangeThing) });
      updateTrip(trip.id, (t) => res.placed.reduce((acc, p) => thingToDay(acc, waiting[p.n - 1], p.day - 1, p.when), t));
      toast(`${res.placed.length} of ${waiting.length} on your days${res.placed.length < waiting.length ? ' (the rest are not on your route)' : ''}`);
    } catch {
      updateTrip(trip.id, (t) => waiting.reduce((acc, x) => { const i = bestDay(acc, x); return i < 0 ? acc : thingToDay(acc, x, i); }, t));
      toast('The AI is busy: they went on the days in their city with the most room');
    } finally { setFitting(false); }
  }

  return createPortal(
    <div className="act tp" role="dialog" aria-modal="true" aria-label={g.title}>
      <div className="act-hero gp-hero">
        <div className="vb3-stack">{g.things.slice(0, 3).map((x) => <Picture key={x.key} src={x.post?.image} name={x.name} country={x.city || trip.destination?.country} place={!!x.city} kind={x.kind} alt="" />)}</div>
        <button className="round act-back" aria-label="Back to the board" onClick={onClose}><IconBack /></button>
        <button className="round gp-more" aria-label="More" onClick={onMenu}><IconMore /></button>
      </div>
      <div className="act-body">
        <small className="k" style={{ color: 'var(--accent)' }}>From Explore · {g.things.length} places{cities(g).length ? ` · ${cities(g).join(', ')}` : ''}</small>
        <h1 className="serif act-name">{g.title}</h1>
        {g.ideaId && <p className="tp-from"><Link to={`/trip/${g.ideaId}`}>See the whole trip</Link></p>}
        {waiting.length > 0 && hasDays && (
          <div className="tp-acts">
            <button className="btn" disabled={fitting} onClick={fitAll}><IconSpark />{fitting ? 'Fitting them in…' : waiting.length === g.things.length ? 'Put them all on my days' : `Put the other ${waiting.length} on my days`}</button>
          </div>
        )}
        <ul className="gp-list">
          {g.things.map((x) => {
            const day = dayOfThing(trip, x);
            return (
              <li key={x.key}>
                <button className="gp-row" onClick={() => onOpen(x)}>
                  <Picture src={x.post?.image} name={x.name} country={x.city || trip.destination?.country} place={!!x.city} kind={x.kind} alt="" className="gp-pic" />
                  <span className="gp-txt">
                    <b>{x.name}</b>
                    <small>{[x.city, CAT_ONE[x.cat], day >= 0 ? `Day ${day + 1}` : ''].filter(Boolean).join(' · ')}</small>
                    {x.note && x.note !== g.title && <span>{x.note}</span>}
                  </span>
                </button>
                {day >= 0 ? <span className="gp-on"><IconCheck size={12} />Day {day + 1}</span>
                  : <Corner trip={trip} x={x} onPlus={() => onPlus(x)} />}
              </li>
            );
          })}
        </ul>
        {!hasDays && <p className="small muted">Pick the trip's dates to put these on days.</p>}
      </div>
    </div>,
    document.body,
  );
}

