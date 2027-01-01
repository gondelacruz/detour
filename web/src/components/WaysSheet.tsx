import { useEffect, useState } from 'react';
import { ApiError, ExploreTrip, exploreSearch } from '../lib/api';
import { Idea } from '../lib/trips';
import { TripRow, useFares } from './ExploreTrip';
import { Sheet } from './Sheet';

/** Other ways to do one idea, written by Explore's AI: a few trips there, each with its route, cost and days, to pick from. */
export function WaysSheet({ idea, nights, origins, friends, onPick, onClose, pickLabel = 'Go with this one' }: {
  idea: Idea; nights?: number; origins: string[]; friends?: { name: string; from?: string }[];
  onPick: (t: ExploreTrip) => void; onClose: () => void; pickLabel?: string;
}) {
  const [trips, setTrips] = useState<ExploreTrip[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const flightFor = useFares(origins[0]);
  useEffect(() => {
    let live = true;
    setBusy(true); setError('');
    const text = `${idea.place}${idea.kind === 'city' ? `, ${idea.country}` : ''}${nights ? `, ${nights} nights` : ''}${idea.why ? `. ${idea.why}` : ''}`;
    const ask = (messages?: { role: 'assistant' | 'user'; text: string }[]) => exploreSearch({ text, messages, origins, friends, exclude: trips.map((t) => t.title) });
    // A question back (what kind of trip?) is answered for them: they asked for ways, not questions
    ask().then((r) => (r.ask ? ask([{ role: 'assistant', text: r.ask.question }, { role: 'user', text: 'A mix: show me a few different kinds of trip there.' }]) : r))
      .then((r) => { if (!live) return; const got = r.trips || []; setTrips((now) => [...now, ...got.filter((g) => !now.some((x) => x.id === g.id))]); if (!got.length) setError('No other ways just now.'); })
      .catch((err) => live && setError(err instanceof ApiError ? err.message : 'Couldn’t find other ways just now.'))
      .finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [tries]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet title={`Ways to do ${idea.place}`} onClose={onClose}>
      <p className="small muted" style={{ margin: '0 0 12px' }}>Different routes and paces, each with its days. Open one to see it all.</p>
      <div className="ways">
        {trips.map((t) => <TripRow key={t.id} trip={t} home={origins[0]} flightFor={flightFor} onPlan={onPick} planLabel={pickLabel} />)}
      </div>
      {busy && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>{trips.length ? 'Finding more…' : `Writing a few trips in ${idea.place}…`}</p>}
      {!busy && error && <p className="small muted" role="status">{error}</p>}
      {!busy && <button className="btn line" style={{ width: '100%', marginTop: 10 }} onClick={() => setTries((n) => n + 1)}>{trips.length ? 'Show more ways' : 'Try again'}</button>}
    </Sheet>
  );
}
