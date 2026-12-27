import { useState } from 'react';
import { Picture } from '../components/Picture';
import { IconBookmark, IconCheck, IconPlus, IconSpark } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { daysOfTrip } from '../lib/applyPlan';
import { longDate } from '../lib/dates';
import { dateOfDay } from '../lib/schedule';
import { hasPick, pickToDay, pickToPlaces } from '../lib/vision';
import { AiPick, Trip, updateTrip } from '../lib/trips';

// The Vision board and For you tabs' picture cards: a thing to do, why, and the two ways to keep it (on a day, or in the places).

/** Which day of the trip something goes on: the days in its own stop first */
export function DaySheet({ trip, title, place, onPick, onClose }: { trip: Trip; title: string; place?: string; onPick: (i: number) => void; onClose: () => void }) {
  const days = daysOfTrip(trip);
  const here = (stop: string) => !!place && stop.toLowerCase() === place.toLowerCase();
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="dpk">
        {days.map((d, i) => {
          const date = dateOfDay(trip, i);
          return (
            <button key={d.id} className={`dpk-day${here(d.stop) ? ' here' : ''}`} onClick={() => onPick(i)}>
              <span className="dpk-n">{i + 1}</span>
              <span className="dpk-txt"><b>{d.title}</b><small>{[date && longDate(date), d.stop, `${d.items.length} thing${d.items.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small></span>
              {here(d.stop) && <span className="dpk-here">In {d.stop}</span>}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

const PART_LABEL: Record<string, string> = { Morning: 'Morning', Afternoon: 'Afternoon', Night: 'Night' };

export function PickCard({ trip, pick, via, big = false }: { trip: Trip; pick: AiPick; via?: string; big?: boolean }) {
  const toast = useToast();
  const [choosing, setChoosing] = useState(false);
  const has = hasPick(trip, pick);
  return (
    <article className={`pk${big ? ' big' : ''}`}>
      <div className="pk-pic">
        <Picture name={pick.name} country={pick.place || trip.destination?.country} spot={!!pick.place} place={!!pick.place && pick.kind === 'food'} kind={pick.kind} wiki={pick.wiki} alt="" />
        <span className="pk-badge"><IconSpark size={11} />{pick.part ? PART_LABEL[pick.part] : pick.place}</span>
      </div>
      <div className="pk-body">
        <b>{pick.name}</b>
        <small className="pk-where">{pick.place}</small>
        {pick.why && <p>{pick.why}</p>}
        <div className="pk-acts">
          {has === 'day' ? <span className="pk-done"><IconCheck size={12} />On a day</span> : (
            <button className="pk-btn on" onClick={() => setChoosing(true)}><IconPlus size={12} />Add to a day</button>
          )}
          {has ? (has === 'places' && <span className="pk-done"><IconCheck size={12} />On the board</span>) : (
            <button className="pk-btn" onClick={() => { updateTrip(trip.id, (t) => pickToPlaces(t, pick, via)); toast(`${pick.name} is on the Vision board`); }}><IconBookmark size={12} />Save</button>
          )}
        </div>
      </div>
      {choosing && <DaySheet trip={trip} title={`Add ${pick.name} to…`} place={pick.place} onClose={() => setChoosing(false)}
        onPick={(i) => { updateTrip(trip.id, (t) => pickToDay(t, pick, i)); setChoosing(false); toast(`${pick.name} is on day ${i + 1}`); }} />}
    </article>
  );
}
