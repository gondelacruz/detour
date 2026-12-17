import { useEffect, useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { IconSpark } from './Icons';
import { bestTime, BestTime } from '../lib/api';
import { daysOfTrip } from '../lib/applyPlan';
import { longDate, shortDate } from '../lib/dates';
import { categoryOf, itemKindOf } from '../lib/placeKinds';
import { dateOfDay, Slot, SLOTS } from '../lib/schedule';
import { SavedPlace, Trip, uid, updateTrip } from '../lib/trips';

type Place = Pick<SavedPlace, 'name' | 'kind' | 'area' | 'stop' | 'note'> & { id?: string };
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Puts a place on a day of the trip: the place, then the day and the part of the day, at its end. */
export function putOnDay(t: Trip, place: Place, dayIndex: number, slot: Slot): Trip {
  const days = daysOfTrip(t).map((d, i) => (i !== dayIndex ? d : {
    ...d, items: [...d.items, { id: uid(), when: slot, kind: itemKindOf(categoryOf(place.kind, place.name)), name: place.name, area: place.area || place.stop, note: place.note, placeId: place.id }],
  }));
  const schedule = t.schedule || { days: [], pool: {}, stay: [], tips: [], ai: [], made: new Date().toISOString() };
  return { ...t, schedule: { ...schedule, days } };
}

/** "Add to the itinerary": the AI finds the best time (a day and part of it, with why), or the person chooses. */
export function FindTime({ trip, place, start, onClose, onDone }: { trip: Trip; place: Place; start?: 'ai' | 'pick'; onClose: () => void; onDone: (day: number) => void }) {
  const days = daysOfTrip(trip);
  const [mode, setMode] = useState<'' | 'ai' | 'pick'>(start || '');
  const [ai, setAi] = useState<BestTime | null>(null);
  const [failed, setFailed] = useState('');
  const first = Math.max(0, days.findIndex((d) => !place.stop || d.stop === place.stop));
  const [di, setDi] = useState(first);
  const cat = categoryOf(place.kind, place.name);
  const [slot, setSlot] = useState<Slot>(cat === 'restaurant' ? 'Dinner' : cat === 'cafe' ? 'Breakfast' : cat === 'bar' ? 'Night' : 'Morning');
  const dayLabel = (i: number) => { const d = dateOfDay(trip, i); return `Day ${i + 1}${d ? ` · ${WEEKDAY[new Date(d + 'T12:00').getDay()]} ${shortDate(d)}` : ''}${days[i]?.stop ? ` · ${days[i].stop}` : ''}`; };
  const askAi = () => {
    setMode('ai'); setAi(null); setFailed('');
    const list = days.map((d, i) => { const date = dateOfDay(trip, i); return { stop: d.stop, date, weekday: date ? WEEKDAY[new Date(date + 'T12:00').getDay()] : undefined, items: d.items.map((it) => ({ when: it.when, name: it.name })) }; });
    bestTime(list, { name: place.name, kind: cat, area: place.area, stop: place.stop, note: place.note })
      .then((r) => setAi(r)).catch(() => setFailed('The best time could not be found just now. Choose it yourself, or try again.'));
  };
  const asked = useRef(false);
  useEffect(() => { if (start === 'ai' && !asked.current) { asked.current = true; askAi(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (i: number, s: Slot) => { updateTrip(trip.id, (t) => putOnDay(t, place, i, s)); onDone(i + 1); };
  return (
    <Sheet title={`When to visit ${place.name}?`} onClose={onClose}>
      {!mode && (
        <div className="ft-choose">
          <button className="ft-opt" onClick={askAi}><IconSpark /><b>Let the AI find the best time</b><span>It reads your days, when it's open and what's near, and picks a day and time.</span></button>
          <button className="ft-opt" onClick={() => setMode('pick')}><b>Choose when myself</b><span>Pick the day and the part of the day.</span></button>
        </div>
      )}
      {mode === 'ai' && (
        <div className="ft-ai">
          {!ai && !failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the best time…</p>}
          {failed && <p className="small muted">{failed}</p>}
          {ai && (
            <div className="card ft-pick">
              <small>{ai.by === 'ai' ? 'The AI suggests' : 'Best fit'}</small>
              <b className="serif">{dayLabel(ai.day - 1)}</b>
              <span className="ft-when">{ai.when}</span>
              <p>{ai.why}</p>
            </div>
          )}
          <div className="ex-actions two" style={{ marginTop: 14 }}>
            <button className="btn big ghost" onClick={() => { if (ai) { setDi(ai.day - 1); setSlot(ai.when); } setMode('pick'); }}>Choose myself</button>
            {ai ? <button className="btn big" onClick={() => add(ai.day - 1, ai.when)}>Add it</button> : failed ? <button className="btn big" onClick={askAi}>Try again</button> : <span />}
          </div>
        </div>
      )}
      {mode === 'pick' && (
        <>
          <span className="k">Which day</span>
          <div className="day-strip scroll" style={{ margin: '8px 0 14px', padding: 0 }}>
            {days.map((d, i) => { const dd = dateOfDay(trip, i); return <button key={d.id} className={`day-chip${i === di ? ' on' : ''}`} aria-pressed={i === di} onClick={() => setDi(i)}><small>Day {i + 1}</small><b>{dd ? longDate(dd).split(' ').slice(0, 2).join(' ') : i + 1}</b><small>{d.stop}</small></button>; })}
          </div>
          <span className="k">When</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0 16px' }}>
            {SLOTS.map((x) => <button key={x} className={`chip${slot === x ? ' on' : ''}`} style={{ padding: '7px 12px', fontSize: 13 }} aria-pressed={slot === x} onClick={() => setSlot(x)}>{x}</button>)}
          </div>
          <button className="btn big" onClick={() => add(di, slot)}>Add to day {di + 1}</button>
        </>
      )}
    </Sheet>
  );
}
