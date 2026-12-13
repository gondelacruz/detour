import { useState } from 'react';
import { Trip, updateTrip } from '../lib/trips';
import { Sheet } from './Sheet';

/** A new name for the trip. */
export function RenameSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [name, setName] = useState(trip.title);
  return (
    <Sheet title="Rename the trip" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { updateTrip(trip.id, (t) => ({ ...t, title: name.trim().slice(0, 80) })); onClose(); } }}>
        <label className="sr" htmlFor="trip-name">The trip's name</label>
        <input id="trip-name" className="field" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} style={{ fontFamily: 'var(--serif)', fontSize: 20 }} />
        <button className="btn" style={{ width: '100%', marginTop: 14 }} disabled={!name.trim()}>Save</button>
      </form>
    </Sheet>
  );
}
