import { useEffect, useState } from 'react';
import { ApiError, flightLink, liveFlights, LiveOption } from '../lib/api';
import { rangeText } from '../lib/dates';
import { euros } from '../lib/roamState';
import { openLater } from './Sheet';
import { clock, length, logoOf } from '../lib/flights';

// The real flights on one route for set dates (Google Flights, through the server), cheapest first: times, airline, stops, how long,
// the price, and a Book button on each. Without live prices on the server it still offers to book on Google Flights.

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
  const [open, setOpen] = useState<number | null>(null);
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
        <FlightRow key={k} o={o} open={open === k} onToggle={() => setOpen(open === k ? null : k)} onBook={() => book(o.google_url || got.link)} />
      ))}
      {list.length > max && !all && <button className="fo-more" onClick={() => setAll(true)}>Show {Math.min(20, list.length) - max} more flights</button>}
      <button className="btn line fo-all" onClick={() => book(got.link)}>{list.length ? 'All flights on Google Flights' : 'Search on Google Flights'}</button>
    </div>
  );
}

/** One flight option: the times, airline, stops and price; tapped, each flight with its airline, times and airports, and how long each stop is */
export function FlightRow({ o, open, onToggle, onBook }: { o: LiveOption; open: boolean; onToggle: () => void; onBook: () => void }) {
  return (
    <div className={`fo-opt${open ? ' open' : ''}`}>
      <button className="fo-sum" aria-expanded={open} onClick={onToggle}>
        <span className="fo-logo">{o.segments?.[0] && logoOf(o.segments[0]) ? <img src={logoOf(o.segments[0])} alt="" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }} /> : null}</span>
        <span className="fo-times"><b>{clock(o.depart)} → {clock(o.arrive)}{o.arrive >= 1440 ? <sup>+{Math.floor(o.arrive / 1440)}</sup> : null}</b>
          <small className={o.stops ? 'fo-stops' : 'fo-stops direct'}>{stopsLine(o)} · {length(o.minutes)}</small>
          <small>{o.carrier}</small></span>
        <b className="fo-price">{euros(o.price)}</b>
      </button>
      {open && (
        <div className="fo-detail">
          {(o.segments || []).map((g, i) => (
            <div key={i}>
              <div className="fo-seg">
                <span className="fo-seg-t"><b>{clock(g.depart)}</b><i /><b>{clock(g.arrive)}{Math.floor(g.arrive / 1440) > Math.floor(g.depart / 1440) ? <sup>+1</sup> : null}</b></span>
                <span className="fo-seg-w"><b>{g.from_name || g.from} ({g.from})</b><small>{g.airline} · {g.number} · {length(g.length)}</small><b>{g.to_name || g.to} ({g.to})</b></span>
              </div>
              {i < (o.segments || []).length - 1 && <p className="fo-wait">{length(g.layover)} stop in {g.to_name || g.to}{g.layover >= 360 ? ' · long wait' : g.layover && g.layover < 60 ? ' · short connection' : ''}</p>}
            </div>
          ))}
          {(o.details || []).length > 0 && <p className="fo-extra">{o.details!.slice(0, 4).join(' · ')}{o.co2_kg ? ` · ${o.co2_kg} kg CO₂` : ''}</p>}
        </div>
      )}
      <button className="btn fo-book" onClick={onBook}>Book · {euros(o.price)}</button>
    </div>
  );
}

/** "Direct", or each stop with how long it is: "1 stop · 1h 35 in Lisbon" */
function stopsLine(o: LiveOption) {
  if (!o.stops) return 'Direct';
  const segs = o.segments || [];
  if (segs.length > 1) return `${o.stops} stop${o.stops > 1 ? 's' : ''} · ` + segs.slice(0, -1).map((g) => `${length(g.layover || 0)} in ${g.to_name || g.to}`).join(', ');
  return `${o.stops} stop${o.stops > 1 ? 's' : ''}${o.hubs?.length ? ` in ${o.hubs.join(', ')}` : ''}`;
}
