import { useEffect, useRef, useState } from 'react';
import { ApiError, tripAdvice, tripPicks } from '../lib/api';
import { useAccount } from '../lib/account';
import { adviceRequest } from '../lib/vision';
import { Trip, updateTrip } from '../lib/trips';

// What the AI writes for a trip (its picks from what was liked, its tips), kept on the trip so it is there next time, offline and
// for everyone the trip is shared with. Asked for once by itself when there is none; asked again only when the person says so.

type Kind = 'picks' | 'advice';
const asked = new Set<string>();     // trip|kind asked for already this visit (not again when the tab is opened again)

export function useTripAi(trip: Trip, kind: Kind, liked: Trip[], basis: string, ready = true) {
  const account = useAccount();
  const [state, setState] = useState<'' | 'asking' | 'failed'>('');
  const [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const stored = trip.ai?.[kind];

  async function ask() {
    setState('asking'); setError('');
    try {
      const body = adviceRequest(trip, liked, account.homeCity);
      const at = new Date().toISOString();
      if (kind === 'picks') {
        const got = await tripPicks(body);
        updateTrip(trip.id, (t) => ({ ...t, ai: { ...t.ai, picks: { at, basis, line: got.line, picks: got.picks } } }));
      } else {
        const got = await tripAdvice(body);
        updateTrip(trip.id, (t) => ({ ...t, ai: { ...t.ai, advice: { at, basis, tips: got.tips, picks: got.picks } } }));
      }
      if (live.current) setState('');
    } catch (err) {
      if (!live.current) return;
      setState('failed');
      setError(err instanceof ApiError ? err.message : 'Couldn’t ask the AI just now. Try again in a moment.');
    }
  }
  useEffect(() => {
    const key = `${trip.id}|${kind}`;
    if (stored || !ready || asked.has(key)) return;
    asked.add(key);
    ask();
  }, [trip.id, kind, ready, !!stored]); // eslint-disable-line react-hooks/exhaustive-deps
  return { stored, asking: state === 'asking', error: state === 'failed' ? error : '', ask, stale: !!stored && stored.basis !== basis };
}
