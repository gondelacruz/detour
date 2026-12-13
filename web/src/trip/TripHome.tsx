import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { IconPencil } from '../components/Icons';
import { Block, Trip, uid, updateTrip } from '../lib/trips';
import { PickDates } from '../screens/AddTrip';
import { IdeaDestinations } from './IdeaTrip';
import { TripContext } from './TripLayout';
import { BoardEditor, VisionBoard } from './VisionBoard';

/** The trip's home: its vision board, and what it still lacks. */
export default function TripHome() {
  const { trip } = useOutletContext<TripContext>();
  const [editing, setEditing] = useState(false);
  const [pickingDates, setPickingDates] = useState(false);
  const layout = trip.board.layout || 'story';
  if (!trip.destination) return <IdeaDestinations />;
  return (
    <div className="tboard">
      <Missing trip={trip} onPickDates={() => setPickingDates(true)} />
      <div className="vb-head">
        <h2 className="h2">Vision board</h2>
        <button className="vb-edit" onClick={() => setEditing(true)}><IconPencil />Edit</button>
      </div>
      <VisionBoard trip={trip} blocks={trip.board.blocks} layout={layout} onEdit={() => setEditing(true)} />
      {editing && (
        <BoardEditor trip={trip} blocks={trip.board.blocks} layout={layout} onClose={() => setEditing(false)}
          onBlocks={(blocks) => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, blocks } }))}
          onLayout={(l) => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, layout: l } }))} />
      )}
      {pickingDates && <DatesSheet trip={trip} onClose={() => setPickingDates(false)} />}
    </div>
  );
}

/** What the trip still lacks besides a place (that has its own section): dates, and who is going. */
function Missing({ trip, onPickDates }: { trip: Trip; onPickDates: () => void }) {
  const lacks = [!trip.dates && 'dates', trip.peopleUnsure && 'who is going'].filter(Boolean) as string[];
  if (!lacks.length) return null;
  const limits = trip.dateLimits ? [...trip.dateLimits.limits.map((l) => (l === 'I can take some days off' && trip.dateLimits!.daysOff ? `${trip.dateLimits!.daysOff} days off` : l)), ...trip.dateLimits.months, trip.dateLimits.note].filter(Boolean) : [];
  return (
    <div className="card missing">
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: 'block', fontSize: 14 }}>Still to decide: {lacks.join(' and ')}</b>
        {limits.length > 0 && !trip.dates && <span className="small muted">{limits.join(' · ')}</span>}
      </span>
      {!trip.dates && <button className="btn" style={{ padding: '8px 14px' }} onClick={onPickDates}>Pick dates</button>}
    </div>
  );
}

function DatesSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [range, setRange] = useState({ start: '', end: '' });
  const [flexible, setFlexible] = useState(true);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet scroll" role="dialog" aria-label="Pick dates" onClick={(e) => e.stopPropagation()}>
        <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} onNext={() => {
          updateTrip(trip.id, (t) => {
            const next = { ...t, dates: { ...range, flexible }, dateLimits: undefined };
            const has = new Set(t.board.blocks.map((b) => b.type));
            const extra: Block[] = [];
            if (!has.has('countdown')) extra.push({ id: uid(), type: 'countdown', size: 'full', style: 'big' });
            if (!has.has('days')) extra.push({ id: uid(), type: 'days', size: 'full' });
            return { ...next, board: { ...t.board, blocks: [...t.board.blocks, ...extra] } };
          });
          onClose();
        }} />
      </div>
    </div>
  );
}

