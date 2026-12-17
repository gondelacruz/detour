import { useEffect, useState } from 'react';
import { ApiError, flightLink, liveFlights, LiveOption } from '../lib/api';
import { rangeText } from '../lib/dates';
import { euros } from '../lib/roamState';
import { openLater } from './Sheet';

// The real flights on one route for set dates (Google Flights, through the server), cheapest first: times, airline, stops, how long,
// the price, and a Book button on each. Without live prices on the server it still offers to book on Google Flights.

const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const length = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`;
type Got = { options?: LiveOption[]; link?: string; problem?: string };
// Asked once a visit for each route and dates: live searches are counted
const kept = new Map<string, Got>();
const asking = new Map<string, Promise<Got>>();

export function FlightOptions({ from, to, depart, ret, adults = 1, auto = true, max = 6, evening }: {
  from: string; to: string; depart: string; ret?: string; adults?: number; auto?: boolean; max?: number; evening?: boolean;
}) {
  const key = [from, to, depart, ret || ''].join('|');
  const [got, setGot] = useState<Got | null>(() => kept.get(key) || null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(auto);
  const [all, setAll] = useState(false);
  useEffect(() => { setGot(kept.get(key) || null); setAsk(auto); }, [key, auto]);
  useEffect(() => {
    if (!ask || kept.has(key)) return;
    let alive = true;
    setBusy(true);
    let q = asking.get(key);
    if (!q) {
      q = liveFlights(from, to, depart, ret)
        .then((r) => { const g = { options: [...(r.options || [])].sort((a, b) => a.price - b.price), link: r.google_url }; kept.set(key, g); return g; })
        .catch((e) => ({ problem: e instanceof ApiError ? e.message : 'Live flights could not be checked just now.' }))
        .finally(() => asking.delete(key));
      asking.set(key, q);
    }
    q.then((g) => alive && setGot(g)).finally(() => alive && setBusy(false));
    return () => { alive = false; };
  }, [ask, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const book = (url?: string | null) => {
    if (url) { window.open(url, '_blank', 'noopener'); return; }
    openLater(async () => (await flightLink(from, to, depart, ret, adults)).url, () => {});
  };
  const when = ret ? rangeText(depart, ret) : depart;
  if (!ask) return <button className="fo-check" onClick={() => setAsk(true)}>See flights for {when}</button>;
  if (busy || !got) return <p className="fo-busy"><span className="de-spin" aria-hidden="true" />Looking for flights {from} → {to}, {when}…</p>;
  const list = (got.options || []).filter((o) => !evening || o.depart >= 18 * 60);
  return (
    <div className="fo">
      <small className="fo-head">{ret ? 'Round trips' : 'One way'} · {when} · per person</small>
      {got.problem && <p className="small muted">{got.problem}</p>}
      {!got.problem && !list.length && <p className="small muted">{evening ? 'No flight that day leaves after 6 pm.' : 'No flights found for those dates.'}</p>}
      {list.slice(0, all ? 20 : max).map((o, k) => (
        <div key={k} className="fo-opt">
          <span className="fo-times"><b>{clock(o.depart)} → {clock(o.arrive)}{o.arrive < o.depart ? <sup>+1</sup> : null}</b>
            <small>{o.carrier} · {o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''}${o.hubs?.length ? ` in ${o.hubs.join(', ')}` : ''}` : 'Direct'} · {length(o.minutes)}</small></span>
          <span className="fo-buy"><b>{euros(o.price)}</b><button className="btn" onClick={() => book(o.google_url || got.link)}>Book</button></span>
        </div>
      ))}
      {list.length > max && !all && <button className="fo-more" onClick={() => setAll(true)}>Show {Math.min(20, list.length) - max} more flights</button>}
      <button className="btn line fo-all" onClick={() => book(got.link)}>{list.length ? 'All flights on Google Flights' : 'Search on Google Flights'}</button>
    </div>
  );
}
