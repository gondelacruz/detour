import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { IconCheck, IconPlus, IconSpark } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { useAccount } from '../lib/account';
import { tripArrange } from '../lib/api';
import { daysOfTrip } from '../lib/applyPlan';
import { Trip, updateTrip, useTrips } from '../lib/trips';
import { adviceRequest, bestDay, boardThings, dayOfThing, hideThing, onRoute, Thing, thingToDay } from '../lib/vision';
import { DaySheet } from './Picks';
import { TripContext } from './TripLayout';

// The trip's Vision board: everything saved for it, from Explore (ideas liked, days held down and added) and from links shared
// into the app (a TikTok, a post, a pin), as picture cards. Each goes onto a day: picked by hand, or the AI picks the day and the
// time. Three ways to look at them: a gallery, a list, or one big card at a time.

type View = 'gallery' | 'list' | 'cards';
type Filter = 'all' | 'waiting' | 'explore' | 'shared';
const VIEW_KEY = 'detour.v2.visionView';
const savedView = (): View => { const v = localStorage.getItem(VIEW_KEY); return v === 'list' || v === 'cards' ? v : 'gallery'; };
const KIND_LABEL: Record<string, string> = { food: 'Food', sight: 'Sight', museum: 'Museum', walk: 'Walk', view: 'View', market: 'Market', trip: 'Day trip', relax: 'Relax', night: 'Night out' };

export default function BoardTab() {
  const { trip } = useOutletContext<TripContext>();
  const all = useTrips();
  const toast = useToast();
  const account = useAccount();
  const [view, setView] = useState<View>(savedView);
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [openKey, setOpenKey] = useState('');
  const [dayFor, setDayFor] = useState<Thing | null>(null);
  const [asking, setAsking] = useState('');      // the key being placed by the AI ('*' for all of them)
  const things = boardThings(trip, all);
  const open = things.find((x) => x.key === openKey) || null;
  const days = daysOfTrip(trip);
  const placed = (x: Thing) => dayOfThing(trip, x) >= 0;
  const waiting = things.filter((x) => !placed(x));
  const shown = things.filter((x) => filter === 'all' || (filter === 'waiting' ? !placed(x) : x.source === filter));
  const where = trip.destination?.name || trip.title;
  const chooseView = (v: View) => { setView(v); setPicking(false); localStorage.setItem(VIEW_KEY, v); };
  const noDays = () => toast('Pick the trip\'s dates first, so it has days');
  const pickDay = (x: Thing) => (days.length ? setDayFor(x) : noDays());

  /** The AI picks the day and the time; without it, the day in its city with the most room */
  async function withAi(list: Thing[]) {
    if (!list.length) return;
    if (!days.length) { noDays(); return; }
    setAsking(list.length > 1 ? '*' : list[0].key);
    try {
      const res = await tripArrange({ ...adviceRequest(trip, [], account.homeCity), things: list.slice(0, 30).map((x) => ({ name: x.name.slice(0, 120), place: x.city.slice(0, 80), kind: x.kind.slice(0, 20), note: x.note.slice(0, 300) })) });
      updateTrip(trip.id, (t) => res.placed.reduce((acc, p) => thingToDay(acc, list[p.n - 1], p.day - 1, p.when), t));
      const one = list.length === 1 ? res.placed[0] : null;
      toast(one ? `${list[0].name} is on day ${one.day}${one.why ? `: ${one.why}` : ''}`
        : `${res.placed.length} of ${list.length} on your days${res.placed.length < list.length ? ' (the rest are not on your route)' : ''}`);
    } catch {
      updateTrip(trip.id, (t) => list.reduce((acc, x) => { const i = bestDay(acc, x); return i < 0 ? acc : thingToDay(acc, x, i); }, t));
      toast(list.length > 1 ? 'The AI is busy: they went on the days in their city with the most room' : `The AI is busy: ${list[0].name} went on the day with the most room`);
    } finally { setAsking(''); }
  }

  const options: ViewOption<View>[] = [
    { id: 'gallery', title: 'Gallery', line: 'Pictures two by two', demo: <span className="ex-demo-row"><Picture name="Alhambra" alt="" /><Picture name="Park Güell" alt="" /></span> },
    { id: 'cards', title: 'Cards', line: 'One big card at a time, like your trips', demo: <span className="ex-demo-card"><Picture name="Mercado de San Miguel" alt="" /></span> },
    { id: 'list', title: 'List', line: 'Picture on the left, what it is on the right', demo: <>{['Prado Museum', 'Retiro Park', 'Plaza Mayor, Madrid'].map((n) => <span key={n} className="ex-demo-line"><Picture name={n} alt="" /><i /></span>)}</> },
  ];
  const props = { trip, placed, asking, onOpen: (x: Thing) => setOpenKey(x.key), onDay: pickDay, onAi: (x: Thing) => withAi([x]) };

  return (
    <div className={`vb2 vb2-as-${view}`}>
      <div className="vb2-head">
        <div>
          <h2 className="serif">Vision board<ViewButton view={view} onClick={() => setPicking(true)} /></h2>
          <p className="small muted">{things.length ? `${things.length} saved · ${things.length - waiting.length} on your days` : `What you save for ${where} lands here`}</p>
        </div>
        {waiting.length > 1 && (
          <button className="vb2-ai" disabled={!!asking} onClick={() => withAi(waiting)}>
            <IconSpark size={14} />{asking === '*' ? 'Fitting them in…' : `Fit all ${waiting.length} in`}
          </button>
        )}
      </div>

      {things.length > 0 && (
        <div className="vb2-filters" role="group" aria-label="Show">
          {([['all', 'All'], ['waiting', 'Not on a day'], ['explore', 'From Explore'], ['shared', 'Shared']] as [Filter, string][]).map(([k, l]) => {
            const n = k === 'all' ? things.length : k === 'waiting' ? waiting.length : things.filter((x) => x.source === k).length;
            return <button key={k} aria-pressed={filter === k} disabled={!n && k !== 'all'} onClick={() => setFilter(k)}>{l}<small>{n}</small></button>;
          })}
        </div>
      )}

      {!things.length ? <Empty trip={trip} /> : !shown.length ? <p className="small muted vb2-none">Nothing here: everything is on a day.</p> : (
        view === 'list' ? <div className="vb2-list">{shown.map((x) => <Row key={x.key} x={x} {...props} />)}</div>
          : view === 'cards' ? <div className="vb2-deck">{shown.map((x) => <BigCard key={x.key} x={x} {...props} />)}</div>
            : <div className="vb2-grid">{shown.map((x, i) => <Tile key={x.key} x={x} tall={i % 3 === 0} {...props} />)}</div>
      )}

      {open && <ThingSheet x={open} {...props} onClose={() => setOpenKey('')}
        onHide={() => { updateTrip(trip.id, (t) => hideThing(t, open)); setOpenKey(''); toast(`${open.name} is off the board`); }} />}
      {dayFor && <DaySheet trip={trip} title={`${dayFor.name}: which day?`} place={dayFor.city} onClose={() => setDayFor(null)}
        onPick={(i) => { updateTrip(trip.id, (t) => thingToDay(t, dayFor, i)); toast(`${dayFor.name} is on day ${i + 1}`); setDayFor(null); }} />}
      {picking && <ViewPicker title="How should the board look?" view={view} options={options} onPick={chooseView} onClose={() => setPicking(false)} />}
    </div>
  );
}

interface CardProps { trip: Trip; x: Thing; placed: (x: Thing) => boolean; asking: string; onOpen: (x: Thing) => void; onDay: (x: Thing) => void; onAi: (x: Thing) => void }

function Status({ trip, x }: { trip: Trip; x: Thing }) {
  const i = dayOfThing(trip, x);
  if (i >= 0) return <span className="vb2-on"><IconCheck size={11} />Day {i + 1}</span>;
  if (!onRoute(trip, x)) return <span className="vb2-off">Not on your route</span>;
  return null;
}

const Source = ({ x }: { x: Thing }) => <span className={`vb2-src ${x.source}`}>{x.source === 'shared' ? x.from : 'Explore'}</span>;

function Actions({ trip, x, placed, asking, onDay, onAi, big }: CardProps & { big?: boolean }) {
  if (placed(x)) return <div className="vb2-acts"><Status trip={trip} x={x} /></div>;
  const busy = asking === x.key || asking === '*';
  return (
    <div className={`vb2-acts${big ? ' big' : ''}`} onClick={(e) => e.stopPropagation()}>
      <button className="vb2-btn on" onClick={() => onDay(x)}><IconPlus size={12} />{big ? 'Add to a day' : 'Day'}</button>
      <button className="vb2-btn ai" disabled={!!asking} onClick={() => onAi(x)} aria-label={`Let the AI pick a day for ${x.name}`}><IconSpark size={12} />{busy ? 'Picking…' : big ? 'Let the AI pick' : 'AI'}</button>
    </div>
  );
}

const Pic = ({ trip, x }: { trip: Trip; x: Thing }) => <Picture name={x.name} country={x.city || trip.destination?.country} spot={!!x.city} alt="" />;
const lineOf = (x: Thing) => [x.city, KIND_LABEL[x.kind]].filter(Boolean).join(' · ');

function Tile(p: CardProps & { tall: boolean }) {
  const { trip, x, onOpen, tall } = p;
  return (
    <article className={`vb2-tile${tall ? ' tall' : ''}`} onClick={() => onOpen(x)}>
      <div className="vb2-pic"><Pic trip={trip} x={x} /><Source x={x} /></div>
      <div className="vb2-body">
        <b>{x.name}</b>
        <small>{lineOf(x)}</small>
        <Actions {...p} />
      </div>
    </article>
  );
}

function Row(p: CardProps) {
  const { trip, x, onOpen } = p;
  return (
    <article className="vb2-row" onClick={() => onOpen(x)}>
      <div className="vb2-thumb"><Pic trip={trip} x={x} /></div>
      <div className="vb2-row-txt">
        <b>{x.name}</b>
        <small>{[lineOf(x), x.source === 'shared' ? `from ${x.from}` : `from “${x.from}”`].filter(Boolean).join(' · ')}</small>
      </div>
      <Actions {...p} />
    </article>
  );
}

function BigCard(p: CardProps) {
  const { trip, x, onOpen } = p;
  return (
    <article className="vb2-card" onClick={() => onOpen(x)}>
      <Pic trip={trip} x={x} />
      <span className="vb2-card-top"><Source x={x} /><Status trip={trip} x={x} /></span>
      <span className="vb2-card-txt">
        <small>{lineOf(x)}</small>
        <b>{x.name}</b>
        {x.note && <span className="vb2-card-note">{x.note}</span>}
        {!p.placed(x) && <Actions {...p} big />}
      </span>
    </article>
  );
}

function ThingSheet(p: CardProps & { onClose: () => void; onHide: () => void }) {
  const { trip, x, onClose, onHide } = p;
  return (
    <Sheet title={x.name} onClose={onClose}>
      <div className="vb2-sheet">
        <div className="vb2-sheet-pic"><Pic trip={trip} x={x} /></div>
        <p className="small muted">{lineOf(x)}</p>
        {x.note && <p className="vb2-sheet-note">{x.note}</p>}
        <p className="small">
          {x.source === 'shared' ? <>Shared from {x.link ? <a href={x.link} target="_blank" rel="noopener noreferrer">{x.from}</a> : x.from}</>
            : x.ideaId ? <>From <Link to={`/trip/${x.ideaId}`}>“{x.from}”</Link> on Explore</> : <>From “{x.from}” on Explore</>}
        </p>
        <Actions {...p} big />
        <button className="link-btn vb2-hide" onClick={onHide}>Take it off the board</button>
      </div>
    </Sheet>
  );
}

function Empty({ trip }: { trip: Trip }) {
  const where = trip.destination?.name || trip.title;
  return (
    <div className="vb2-empty">
      <b className="serif">Save things for {where}</b>
      <p>Like trips on Explore, or share a TikTok, a post or a place on Maps to Detour: what's in them lands here, ready to put on your days.</p>
      <Link className="btn" to={`/explore?q=${encodeURIComponent(`Trips in ${where}`)}&for=${trip.id}`}>Explore {where}</Link>
    </div>
  );
}
