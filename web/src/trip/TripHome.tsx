import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Block, BOARD_V, Trip, uid, updateTrip, withNewBlocks } from '../lib/trips';
import { PickDates } from '../screens/AddTrip';
import { IdeaBoard } from './IdeaTrip';
import { TripContext } from './TripLayout';
import { Overview } from './Overview';
import { Today } from './Today';

/** The trip's home: its vision board, and what it still lacks. */
export default function TripHome() {
  const { trip } = useOutletContext<TripContext>();
  const [pickingDates, setPickingDates] = useState(false);
  // Older boards get the picture cards once
  useEffect(() => { if (trip.destination && (trip.board.v || 0) < BOARD_V) updateTrip(trip.id, withNewBlocks); }, [trip.id, !!trip.destination]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!trip.destination) return <IdeaBoard />;
  return (
    <div className="tboard">
      <Today trip={trip} />
      <Overview trip={trip} onPickDates={() => setPickingDates(true)} />
      {pickingDates && <DatesSheet trip={trip} onClose={() => setPickingDates(false)} />}
    </div>
  );
}

function DatesSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [range, setRange] = useState({ start: '', end: '' });
  const [flexible, setFlexible] = useState(false);
  return createPortal(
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
    </div>,
    document.body,
  );
}

