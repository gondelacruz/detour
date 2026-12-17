import { useEffect, useState } from 'react';
import { ApiError, flightLink, liveFlights, LiveOption, LiveSegment } from '../lib/api';
import { rangeText } from '../lib/dates';
import { euros } from '../lib/roamState';
import { openLater } from './Sheet';
import { clock, length, logoOf } from '../lib/flights';

// The real flights on one route for set dates (Google Flights, through the server), as the first app shows them: sorted Best,
// Cheapest, Fastest or Earliest, direct only if wanted, and one card per flight with its airline, times, each stop and its wait,
// the price and a Book button. Without live prices on the server it still offers to book on Google Flights.

export type Got = { options?: LiveOption[]; link?: string; problem?: string; status?: number };
// Asked once a visit for each route and dates: live searches are counted
const kept = new Map<string, Got>();
const asking = new Map<string, Promise<Got>>();

/** One route's live flights on set dates, cheapest first: asked once a visit (a live search is counted), shared by every list */
export function fetchFlights(from: string, to: string, depart: string, ret?: string): Promise<Got> {
  const key = [from, to, depart, ret || ''].join('|');
  const k = kept.get(key);
  if (k) return Promise.resolve(k);
  let q = asking.get(key);
  if (!q) {
    q = liveFlights(from, to, depart, ret)
      .then((r) => { const g = { options: [...(r.options || [])].sort((a, b) => a.price - b.price), link: r.google_url }; kept.set(key, g); return g; })
      .catch((e) => ({ problem: e instanceof ApiError ? e.message : 'Live flights could not be checked just now.', status: e instanceof ApiError ? e.status : 0 }))
      .finally(() => asking.delete(key));
    asking.set(key, q);
  }
  return q;
}
/** A problem no other date would fix: live prices off, too many searches, or the month's searches used up */
export const stopsAll = (g: Got) => !!g.problem && [503, 429, 402].includes(g.status || 0);

export function FlightOptions({ from, to, depart, ret, adults = 1, auto = true, max = 6, evening }: {
  from: string; to: string; depart: string; ret?: string; adults?: number; auto?: boolean; max?: number; evening?: boolean;
}) {
  const key = [from, to, depart, ret || ''].join('|');
  const [got, setGot] = useState<Got | null>(() => kept.get(key) || null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(auto);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [sort, setSort] = useState<FlightSort>('best');
  const [direct, setDirect] = useState(false);
  useEffect(() => setOpen(null), [sort, direct]);
  useEffect(() => { setGot(kept.get(key) || null); setAsk(auto); }, [key, auto]);
  useEffect(() => {
    if (!ask || kept.has(key)) return;
    let alive = true;
    setBusy(true);
    fetchFlights(from, to, depart, ret).then((g) => alive && setGot(g)).finally(() => alive && setBusy(false));
    return () => { alive = false; };
  }, [ask, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const book = (url?: string | null) => {
    if (url) { window.open(url, '_blank', 'noopener'); return; }
    openLater(async () => (await flightLink(from, to, depart, ret, adults)).url, () => {});
  };
  const when = ret ? rangeText(depart, ret) : depart;
  if (!ask) return <button className="fo-check" onClick={() => setAsk(true)}>See flights for {when}</button>;
  if (busy || !got) return <p className="fo-busy"><span className="de-spin" aria-hidden="true" />Looking for flights {from} → {to}, {when}…</p>;
  const base = (got.options || []).filter((o) => !evening || o.depart >= 18 * 60);
  const list = sortFlights(base.filter((o) => !direct || !o.stops), sort);
  const marks = flightMarks(base);
  const shown = list.slice(0, all ? 30 : max);
  return (
    <div className="fo">
      <small className="fo-head">{from} → {to} · {ret ? 'return' : 'one way'} · {when} · per person</small>
      {got.problem && <p className="small muted">{got.problem}</p>}
      {base.length > 0 && <SortTabs list={base} sort={sort} setSort={setSort} />}
      {base.some((o) => !o.stops) && base.some((o) => o.stops) && (
        <label className="fo-direct"><input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />Direct flights only</label>
      )}
      {!got.problem && !list.length && <p className="small muted">{evening ? 'No flight that day leaves after 6 pm.' : direct ? 'No direct flights that day.' : 'No flights found for those dates.'}</p>}
      {shown.map((o, k) => (
        <FlightRow key={`${o.depart}-${o.carrier}-${k}`} o={o} tags={marks(o)} open={open === k} onToggle={() => setOpen(open === k ? null : k)} onBook={() => book(o.google_url || got.link)} />
      ))}
      {list.length > shown.length && <button className="fo-more" onClick={() => setAll(true)}>Show {Math.min(30, list.length) - shown.length} more flights</button>}
      <button className="btn line fo-all" onClick={() => book(got.link)}>{list.length ? 'All flights on Google Flights' : 'Search on Google Flights'}</button>
    </div>
  );
}

export type FlightSort = 'best' | 'cheapest' | 'fastest' | 'earliest';
const cheapestOf = (l: LiveOption[]) => Math.min(...l.map((o) => o.price));
// Best weighs price and time as the first app does: an hour is worth about 6% of the cheapest fare
const scoreOf = (l: LiveOption[]) => { const c = l.length ? cheapestOf(l) : 0; return (o: LiveOption) => o.price + (o.minutes / 60) * c * 0.06 + o.stops * c * 0.04; };
export function sortFlights(l: LiveOption[], sort: FlightSort) {
  const score = scoreOf(l);
  const by: Record<FlightSort, (a: LiveOption, b: LiveOption) => number> = {
    best: (a, b) => score(a) - score(b), cheapest: (a, b) => a.price - b.price, fastest: (a, b) => a.minutes - b.minutes, earliest: (a, b) => a.depart - b.depart,
  };
  return [...l].sort(by[sort]);
}
/** The Best, Cheapest and Fastest marks of each flight in a list */
export function flightMarks(l: LiveOption[]) {
  if (!l.length) return () => [] as string[];
  const best = sortFlights(l, 'best')[0], cheap = cheapestOf(l), fast = Math.min(...l.map((o) => o.minutes));
  return (o: LiveOption) => [o === best ? 'Best' : '', o.price === cheap ? 'Cheapest' : '', o.minutes === fast ? 'Fastest' : ''].filter(Boolean);
}

/** Best · Cheapest · Fastest · Earliest, each with what its top flight costs and takes, as in the first app */
export function SortTabs({ list, sort, setSort }: { list: LiveOption[]; sort: FlightSort; setSort: (s: FlightSort) => void }) {
  const tabs: [FlightSort, string][] = [['best', 'Best'], ['cheapest', 'Cheapest'], ['fastest', 'Fastest'], ['earliest', 'Earliest']];
  return (
    <div className="fo-sort" role="tablist" aria-label="Sort the flights">
      {tabs.map(([k, label]) => { const top = sortFlights(list, k)[0]; return (
        <button key={k} role="tab" aria-selected={sort === k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
          <span>{label}</span><b>{euros(top.price)}</b><small>{k === 'earliest' ? clock(top.depart) : length(top.minutes)}</small>
        </button>
      ); })}
    </div>
  );
}

const code = (s?: LiveSegment, end: 'from' | 'to' = 'from') => (s ? s[end] : '');

/** One flight, as a card: the airline (logo, name, flight numbers), the way there as a line (leave, how long, each stop and its wait,
    land), the price with its marks, and a Book button. Tapped, each flight of it with its times, airports and the waits between. */
export function FlightRow({ o, open, onToggle, onBook, tags = [], onChoose, chosen }: { o: LiveOption; open: boolean; onToggle: () => void; onBook: () => void; tags?: string[]; onChoose?: () => void; chosen?: boolean }) {
  const segs = o.segments || [];
  const first = segs[0], last = segs[segs.length - 1];
  const numbers = segs.map((g) => g.number).filter(Boolean);
  const days = Math.floor(o.arrive / 1440) - Math.floor(o.depart / 1440);
  return (
    <article className={`fc${open ? ' open' : ''}${chosen ? ' chosen' : ''}`}>
      <button className="fc-main" aria-expanded={open} onClick={onToggle}>
        <div className="fc-top">
          <span className="fc-logo">{first && logoOf(first) ? <img src={logoOf(first)} alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} /> : null}<i>{(o.carrier || '?').slice(0, 2).toUpperCase()}</i></span>
          <span className="fc-air"><b>{o.carrier}</b><small>{numbers.join(' · ') || (o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''}` : 'Direct')}</small></span>
          <span className="fc-price"><b>{euros(o.price)}</b><small>per person</small></span>
        </div>
        {tags.length > 0 && <div className="fc-tags">{tags.map((t) => <span key={t} className={`t-${t.toLowerCase()}`}>{t}</span>)}</div>}
        <div className="fc-leg">
          <span className="fc-end"><b>{clock(o.depart)}</b><small>{code(first) || '—'}</small></span>
          <span className="fc-mid">
            <small>{length(o.minutes)}</small>
            <span className="fc-track">{segs.slice(0, -1).map((g, i) => <i key={i} title={g.to_name || g.to} />)}{!segs.length && o.hubs.map((h) => <i key={h} />)}</span>
            <small className={o.stops ? 'fc-stops' : 'fc-stops direct'}>{o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''} · ${(segs.length > 1 ? segs.slice(0, -1).map((g) => g.to) : o.hubs).join(', ')}` : 'Direct'}</small>
          </span>
          <span className="fc-end r"><b>{clock(o.arrive)}{days > 0 && <sup>+{days}</sup>}</b><small>{code(last, 'to') || '—'}</small></span>
        </div>
        {segs.length > 1 && (
          <div className="fc-waits">
            {segs.slice(0, -1).map((g, i) => <span key={i} className={g.layover >= 360 ? 'long' : g.layover && g.layover < 60 ? 'short' : ''}>{length(g.layover || 0)} in {g.to_name || g.to}{g.layover >= 360 ? ' · long wait' : g.layover && g.layover < 60 ? ' · tight' : ''}</span>)}
          </div>
        )}
      </button>
      {open && (
        <div className="fo-detail">
          {segs.map((g, i) => (
            <div key={i}>
              <div className="fo-seg">
                <span className="fo-seg-t"><b>{clock(g.depart)}</b><i /><b>{clock(g.arrive)}{Math.floor(g.arrive / 1440) > Math.floor(g.depart / 1440) ? <sup>+1</sup> : null}</b></span>
                <span className="fo-seg-w"><b>{g.from_name || g.from} ({g.from})</b><small>{g.airline} · {g.number} · {length(g.length)}</small><b>{g.to_name || g.to} ({g.to})</b></span>
              </div>
              {i < segs.length - 1 && <p className="fo-wait">{length(g.layover)} stop in {g.to_name || g.to}{g.layover >= 360 ? ' · long wait' : g.layover && g.layover < 60 ? ' · short connection' : ''}</p>}
            </div>
          ))}
          {(o.details || []).length > 0 && <p className="fo-extra">{o.details!.slice(0, 4).join(' · ')}{o.co2_kg ? ` · ${o.co2_kg} kg CO₂` : ''}</p>}
        </div>
      )}
      <div className="fc-foot">
        <button className="fc-more" onClick={onToggle}>{open ? 'Hide details' : 'Flight details'}</button>
        <span className="fc-acts">
          <button className={`btn ${onChoose ? 'line ' : ''}fc-book`} onClick={onBook}>Book</button>
          {onChoose && <button className={`btn fc-choose${chosen ? ' on' : ''}`} aria-pressed={!!chosen} onClick={onChoose}>{chosen ? 'Chosen ✓' : 'Choose'}</button>}
        </span>
      </div>
    </article>
  );
}
