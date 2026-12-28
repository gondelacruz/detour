import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconClose, IconDown, IconPin, IconPlus, IconSearch, IconUp } from '../components/Icons';
import { MeButton } from '../components/MeButton';
import { PlaceSearch } from '../components/PlaceSearch';
import { Sheet } from '../components/Sheet';
import { useAccount } from '../lib/account';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, ApiError, flyInto, FlyInto } from '../lib/api';
import { FlyIntoPick } from '../components/FlyIntoPick';
import { daysBetween, longDate, rangeText, shortDate } from '../lib/dates';
import { PickDates } from './AddTrip';
import { useScreenAi } from '../components/AiBar';
import { isoDay, str } from '../lib/screenAi';

// Track: the first app's flight tracker. A search kept: who flies (each from their own city), where to and when (set dates, or a
// window with a number of nights and the days of the week you can leave and come back), and two filters. Review says in words what
// will be watched and lets you choose when to be told (the AI picks the moment, or under a price of your own). Each watch is a card:
// the price now, the best seen and the price to book at, a price line like a stock's, and below it the call (book now, wait or
// keep watching) with its reasons, the cheapest dates and where the prices come from. The server checks every few hours.

type Who = { name: string; from: string; also?: string[] };

/** Other cities someone would fly from as well (Dubai: Sharjah, Abu Dhabi), remembered by home city for the next watch */
const ALSO_KEY = 'detour.v2.track.also';
const MAX_ALSO = 3;
const keptAlso = (city?: string): string[] => { try { return (JSON.parse(localStorage.getItem(ALSO_KEY) || '{}')[city || ''] || []).slice(0, MAX_ALSO); } catch { return []; } };
const keepAlso = (city: string, also: string[]) => {
  try { const all = JSON.parse(localStorage.getItem(ALSO_KEY) || '{}'); all[city] = also; localStorage.setItem(ALSO_KEY, JSON.stringify(all)); } catch { /* fine */ }
};
const origins = (p: Who) => [p.from, ...(p.also || [])].filter(Boolean);
const either = (xs: string[]) => (xs.length < 2 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);
type Dates = { mode: 'set'; depart: string | null; return: string | null }
  | { mode: 'dynamic'; from: string | null; to: string | null; min_nights: number; max_nights?: number | null; out_days: boolean[]; back_days: boolean[];
      out_times?: boolean[]; back_times?: boolean[]; one_way: boolean };
interface Spec { passengers: Who[]; destination: string; dates: Dates; target_eur: number | null; filters: { direct: boolean; max_hours: number | null } }
interface Watch {
  id: number; spec: Spec; summary: string; target_eur: number | null; checked_at: string | null; people: number;
  points: { at: string; total_eur: number }[];
  now: { total_eur: number; per_person_eur: number; depart: string; return: string | null; legs: { from: string; count: number; out_eur: number; back_eur: number | null; link?: string; home?: string; options?: string[] }[]; source: string } | null;
  change_day_eur: number | null; notified_at: string | null;
  advice: { verdict: 'buy' | 'wait' | 'watch'; headline: string; why: string; factors?: { text: string; url?: string; site?: string }[]; by: string; at: string } | null;
  history: { source: string | null; points: { day: string; total_eur: number }[] } | null;
}
type Board = { limit: number; every_hours: number; ai: boolean; watches: Watch[] };

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ANY_HOURS = 25;
const SPANS: [string, number][] = [['1D', 1], ['1W', 7], ['1M', 30], ['History', -1]];
const VERDICT = { buy: 'Book now', wait: 'Wait', watch: 'Watching' };
const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;
const nightsBetween = (a: string, b: string) => daysBetween(a, b);
/** A fares link as a round trip for everyone on that leg (links kept before the server made them so are one way, for one) */
export function roundTrip(link: string, ret: string | null | undefined, count = 1): string {
  if (!ret) return link;
  const m = link.match(/^(.*\/search\/[A-Z]{3}\d{4}[A-Z]{3})(\d{4})?(\d)(\?.*)?$/);
  if (!m) return link;
  return `${m[1]}${ret.slice(8, 10)}${ret.slice(5, 7)}${Math.max(1, Math.min(9, count))}${m[4] || ''}`;
}
const allDays = () => [true, true, true, true, true, true, true];
// Times of day to leave or come back at, by the flight's local time (the server's TIMES)
const TIMES: [string, string][] = [['Morning', '5–12'], ['Afternoon', '12–18'], ['Evening', '18–24'], ['Night', '0–5']];
const allTimes = () => [true, true, true, true];
const listOf = (words: string[]) => (words.length <= 2 ? words.join(' or ') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`);
const daysText = (l: boolean[]) => (l.every(Boolean) ? 'any day' : l.map((on, i) => (on ? DAY_NAMES[i] : '')).filter(Boolean).join(', '));
const timesText = (l?: boolean[]) => (!l || l.every(Boolean) ? '' : ` (${listOf(TIMES.filter((_, i) => l[i]).map(([n]) => n.toLowerCase()))})`);
const stayText = (lo: number, hi?: number | null) => (hi === lo ? `${lo} night${lo === 1 ? '' : 's'}` : hi ? `${lo}–${hi} nights` : `${lo}+ nights`);

function ago(iso?: string | null) {
  if (!iso) return '';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

function datesText(d?: Dates) {
  if (!d) return 'Pick dates';
  if (d.mode === 'dynamic') {
    if (!d.from || !d.to) return 'Pick a window';
    return `${shortDate(d.from)} – ${shortDate(d.to)}${d.one_way ? ', one way' : `, ${stayText(d.min_nights, d.max_nights)}`} · leave ${daysText(d.out_days)}${timesText(d.out_times)}${d.one_way ? '' : `, back ${daysText(d.back_days)}${timesText(d.back_times)}`}`;
  }
  if (!d.depart) return 'Pick dates';
  return d.return ? rangeText(d.depart, d.return) : `${shortDate(d.depart)} · one way`;
}

export default function Track() {
  const account = useAccount();
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState('');
  const load = useCallback(() => {
    apiGet<Board>('watches', undefined, 20000).then((b) => { setBoard(b); setFailed(''); })
      .catch((e) => setFailed(e instanceof ApiError && e.status === 401 ? 'out' : 'Detour could not be reached. Try again in a moment.'));
  }, []);
  useEffect(() => { if (account.signedIn) load(); }, [account.signedIn, load]);

  const [people, setPeople] = useState<Who[] | null>(null);
  const who = people || [{ name: account.signedIn && account.name !== 'You' ? account.name : '', from: account.homeCity || '', also: keptAlso(account.homeCity) }];
  const [dest, setDest] = useState('');
  // A country: the airport to fly into is picked for these passengers (and can be changed)
  const [land, setLand] = useState<{ country: string; fly: FlyInto | null; failed?: string } | null>(null);
  const pickWhere = (name: string, kind: 'city' | 'country') => {
    if (kind === 'city') { setDest(name); setLand(null); setOpen('when'); return; }
    setLand({ country: name, fly: null }); setDest('');
    const month = dates.mode === 'set' ? dates.depart?.slice(0, 7) : dates.from?.slice(0, 7);
    flyInto(name, who.flatMap(origins), month || undefined)
      .then((f) => { setLand({ country: name, fly: f }); setDest(f.city); })
      .catch((e) => setLand({ country: name, fly: null, failed: e instanceof ApiError ? e.message : 'No airport could be picked just now.' }));
  };
  const [dates, setDates] = useState<Dates>({ mode: 'set', depart: null, return: null });
  const [direct, setDirect] = useState(false);
  const [hours, setHours] = useState(ANY_HOURS);
  const [open, setOpen] = useState<'' | 'where' | 'when' | 'who' | 'filters'>('');
  const [review, setReview] = useState<Spec | null>(null);
  const spec: Spec = { passengers: who, destination: dest, dates, target_eur: null, filters: { direct, max_hours: hours >= ANY_HOURS ? null : hours } };
  const filterCount = (direct ? 1 : 0) + (hours < ANY_HOURS ? 1 : 0);
  const whoText = who.length === 1 ? `${who[0].name || 'You'}${who[0].from ? ` from ${who[0].from}${who[0].also?.length ? ` +${who[0].also.length}` : ''}` : ', where from?'}` : `${who.length} passengers`;

  useScreenAi({
    screen: 'track', about: 'Track: flight prices the person watches (checked every few hours, with a call on when to book), and a bar to set up a new watch: where to, when, who flies from where, filters; then Review and track.',
    state: () => ({ signed_in: account.signedIn, new_watch: { to: dest || undefined, dates, who, direct, max_hours: hours >= ANY_HOURS ? null : hours },
      watching: (board?.watches || []).map((w) => ({ summary: w.summary, now_eur: w.now?.total_eur, best_eur: w.points.length ? Math.min(...w.points.map((p) => p.total_eur)) : undefined, call: w.advice?.verdict, why: w.advice?.headline })) }),
    actions: {
      set_watch_to: { does: 'Sets where the new watch flies to: a city, or a country (the best airport for the passengers is then picked).', args: '{city?: name, country?: name}',
        run: (a) => { const k = str(a.country, 60); if (k) { pickWhere(k, 'country'); return; } const c = str(a.city, 60); if (c) { setDest(c); setLand(null); } } },
      set_watch_dates: { does: 'Sets the dates of the new watch.', args: '{depart: "YYYY-MM-DD", return?: "YYYY-MM-DD"}', run: (a) => { const d = isoDay(a.depart); if (!d) return 'That date does not work.'; setDates({ mode: 'set', depart: d, return: isoDay(a.return) || null }); } },
      set_watch_window: { does: 'Sets flexible dates for the new watch: the window to look in, how long the stay is, and the days of the week and times of day to leave and come back (times: morning, afternoon, evening, night).',
        args: '{from: "YYYY-MM-DD", to: "YYYY-MM-DD", min_nights?: number, max_nights?: number or null, leave_days?: ["Mon".."Sun"], back_days?: [...], leave_times?: ["evening", ...], back_times?: [...], one_way?: boolean}',
        run: (a) => {
          const f = isoDay(a.from), t = isoDay(a.to);
          if (!f || !t || t < f) return 'Those dates do not work.';
          const days = (v: unknown) => (Array.isArray(v) && v.length ? DAY_NAMES.map((d) => v.some((x) => str(x).toLowerCase().startsWith(d.toLowerCase()))) : allDays());
          const times = (v: unknown) => (Array.isArray(v) && v.length ? TIMES.map(([n]) => v.some((x) => str(x).toLowerCase() === n.toLowerCase())) : allTimes());
          const lo = typeof a.min_nights === 'number' ? Math.max(1, Math.round(a.min_nights)) : 3;
          setDates({ mode: 'dynamic', from: f, to: t, min_nights: lo, max_nights: typeof a.max_nights === 'number' ? Math.max(lo, Math.round(a.max_nights)) : null,
            out_days: days(a.leave_days), back_days: days(a.back_days), out_times: times(a.leave_times), back_times: times(a.back_times), one_way: a.one_way === true });
        } },
      set_watch_from: { does: 'Sets where the person flies from for the new watch.', args: '{city}', run: (a) => { const c = str(a.city, 60); if (c) setPeople([{ ...who[0], from: c, also: keptAlso(c) }, ...who.slice(1)]); } },
      set_watch_also_from: { does: 'Sets other cities the person would also fly from (the cheapest is used), e.g. Sharjah and Abu Dhabi for someone in Dubai.', args: '{cities: [city, ...]}',
        run: (a) => { const cs = (Array.isArray(a.cities) ? a.cities : []).map((c) => str(c, 60)).filter(Boolean).slice(0, MAX_ALSO); setPeople([{ ...who[0], also: cs }, ...who.slice(1)]); } },
      set_watch_filters: { does: 'Direct flights only, and a longest flight time.', args: '{direct?: true or false, max_hours?: number}', run: (a) => { if (typeof a.direct === 'boolean') setDirect(a.direct); if (typeof a.max_hours === 'number') setHours(Math.max(1, Math.min(ANY_HOURS, a.max_hours))); } },
      review_watch: { does: 'Opens the review of the new watch, to confirm it.', args: '{}', run: () => { if (!dest) return 'Pick where to first.'; setReview({ ...spec }); } },
    },
  });

  return (
    <div className="screen scroll trk">
      <div className="screen-top">
        <div><h1>Track</h1><p className="one-line">Track prices, book at the right time</p></div>
        <MeButton />
      </div>
      <button className="roam-bar trk-pill" onClick={() => setOpen('where')} aria-label={`Search: ${dest || 'Where to?'}, ${datesText(dates)}, ${whoText}. Change`}>
        <IconSearch />
        <span><b>{land?.fly && dest ? `${land.country} (into ${dest})` : dest || 'Where to?'}</b><small>{datesText(dates)} · {whoText}{filterCount ? ` · ${filterCount} filter${filterCount > 1 ? 's' : ''}` : ''}</small></span>
      </button>
      {dest && <div className="pad trk-go"><button className="btn big" onClick={() => setReview({ ...spec })}>Review and track</button></div>}

      <div className="pad trk-board">
        <div className="between"><h2 className="serif">Watching</h2>{board && <span className="small muted">{board.watches.length} of {board.limit} · checked every {board.every_hours} hours</span>}</div>
        {!account.signedIn ? (
          <div className="card trk-empty"><small>Flight tracker</small><b>Log in to watch flights</b><p>We check every trip you watch a few times a day, draw its price line and tell you when to book.</p><Link to="/account" className="btn">Log in or register</Link></div>
        ) : failed && failed !== 'out' ? <p className="small muted">{failed} <button className="acc-link" onClick={load}>Try again</button></p>
          : !board ? <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Loading your watches…</p>
            : !board.watches.length ? <div className="card trk-empty"><small>Nothing watched yet</small><b>Start with the bar above</b><p>Pick who flies, where to and when, then press Review.</p></div>
              : board.watches.map((w) => <WatchCard key={w.id} w={w} every={board.every_hours} onChange={load} />)}
      </div>

      {open && (
        <div className="roam-panel-back" onClick={() => setOpen('')}>
          <div className="roam-panel" onClick={(e) => e.stopPropagation()}>
            <div className="roam-panel-top"><button className="back" aria-label="Close" onClick={() => setOpen('')}><IconClose /></button></div>
            <section className={`roam-sec${open === 'where' ? ' on' : ''}`}>
              {open !== 'where' ? <button className="roam-sec-head" onClick={() => setOpen('where')}><span>Where</span><b>{land?.fly && dest ? `${land.country} · ${dest}` : dest || 'Pick a place'}</b></button> : (
                <>
                  <h2>Where to?</h2>
                  <PlaceSearch id="trk-to" label="Destination" placeholder="Search a city or a country" autoFocus={!dest} onPick={(h) => pickWhere(h.name, h.kind)} />
                  {land ? (
                    <div className="card trk-land">
                      <b>{land.country}</b>
                      {land.fly ? <FlyIntoPick fly={land.fly} city={dest || land.fly.city} chosen={dest !== land.fly.city} onPick={setDest} />
                        : land.failed ? <p className="small muted">{land.failed}</p> : <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the best airport…</p>}
                      {land.fly && <button className="btn" style={{ marginTop: 6 }} onClick={() => setOpen('when')}>Next: when</button>}
                    </div>
                  ) : dest && <div className="roam-opts"><button aria-pressed="true"><IconPin />{dest}</button></div>}
                </>
              )}
            </section>
            <section className={`roam-sec${open === 'when' ? ' on' : ''}`}>
              {open !== 'when' ? <button className="roam-sec-head" onClick={() => setOpen('when')}><span>When</span><b>{datesText(dates)}</b></button> : (
                <><h2>When?</h2><DatesBody dates={dates} onDone={(d) => { setDates(d); setOpen('who'); }} /></>
              )}
            </section>
            <section className={`roam-sec${open === 'who' ? ' on' : ''}`}>
              {open !== 'who' ? <button className="roam-sec-head" onClick={() => setOpen('who')}><span>Who</span><b>{whoText}</b></button> : (
                <><h2>Who's flying?</h2><WhoBody people={who} onChange={setPeople} /></>
              )}
            </section>
            <section className={`roam-sec${open === 'filters' ? ' on' : ''}`}>
              {open !== 'filters' ? <button className="roam-sec-head" onClick={() => setOpen('filters')}><span>Filters</span><b>{filterCount ? `${filterCount} on` : 'None'}</b></button> : (
                <>
                  <h2>Filters</h2>
                  <button className="card between trk-switch" role="switch" aria-checked={direct} onClick={() => setDirect(!direct)}>
                    Direct flights only<span className="switch" style={{ background: direct ? 'var(--accent)' : '#d4d2ca', ['--knob' as string]: direct ? '21px' : '3px' }} />
                  </button>
                  <div className="card trk-range">
                    <div className="between"><span>Longest flight</span><b>{hours >= ANY_HOURS ? 'Any length' : `Up to ${hours} h`}</b></div>
                    <input type="range" min={1} max={ANY_HOURS} step={1} value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Longest flight, in hours" />
                    <div className="between small muted"><span>1 h</span><span>Any</span></div>
                  </div>
                </>
              )}
            </section>
            <div className="roam-panel-foot">
              <button className="btn ghost" onClick={() => { setDest(''); setLand(null); setDates({ mode: 'set', depart: null, return: null }); setPeople(null); setDirect(false); setHours(ANY_HOURS); }}>Clear all</button>
              <button className="btn" disabled={!dest} onClick={() => { setOpen(''); setReview({ ...spec }); }}><IconSearch />Review</button>
            </div>
          </div>
        </div>
      )}
      {review && <Review draft={review} signedIn={account.signedIn} every={board?.every_hours || 6} onClose={() => setReview(null)} onAdded={() => { setReview(null); load(); }} />}
    </div>
  );
}

function WhoBody({ people, onChange }: { people: Who[]; onChange: (p: Who[]) => void }) {
  const account = useAccount();
  const list = people;
  const setList = onChange;
  const saved = account.friends.filter((f) => !list.some((p) => p.name === f.name));
  return (
    <>
      <div className="trk-people">
        {list.map((p, i) => (
          <div key={i} className="trk-person">
            <span className="roam-initial">{(p.name[0] || String(i + 1)).toUpperCase()}</span>
            <div className="trk-person-body">
              <div className="row">
                <input className="field" placeholder={`Passenger ${i + 1}`} value={p.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                {list.length > 1 && <button className="back" aria-label="Remove" onClick={() => setList(list.filter((_, j) => j !== i))}><IconClose /></button>}
              </div>
              {p.from ? <span className="acc-chip big">From {p.from}<button type="button" aria-label="Change" onClick={() => setList(list.map((x, j) => (j === i ? { ...x, from: '', also: [] } : x)))}><IconClose size={12} /></button></span>
                : <PlaceSearch id={`trk-from-${i}`} label="Flies from" placeholder="Flies from: city" kind="city" onPick={(h) => setList(list.map((x, j) => (j === i ? { ...x, from: h.name, also: keptAlso(h.name) } : x)))} />}
              {p.from && <AlsoFrom id={`trk-also-${i}`} home={p.from} also={p.also || []} onChange={(also) => { keepAlso(p.from, also); setList(list.map((x, j) => (j === i ? { ...x, also } : x))); }} />}
            </div>
          </div>
        ))}
      </div>
      {saved.length > 0 && <div className="roam-opts">{saved.map((f) => <button key={f.name} onClick={() => setList([...list, { name: f.name, from: f.from || '' }])}><IconPlus />{f.name}</button>)}</div>}
      <button className="roam-add" style={{ marginTop: 12 }} onClick={() => setList([...list, { name: '', from: '' }])}><IconPlus />Add passenger</button>
    </>
  );
}

/** Other cities to fly from as well, the cheapest taken: the airports near home suggested, any other searched for */
function AlsoFrom({ id, home, also, onChange }: { id: string; home: string; also: string[]; onChange: (also: string[]) => void }) {
  const [near, setNear] = useState<{ name: string; km: number }[]>([]);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let live = true;
    apiGet<{ near: { name: string; km: number }[] }>('watches/near', { city: home }).then((r) => live && setNear(r.near)).catch(() => live && setNear([]));
    return () => { live = false; };
  }, [home]);
  const add = (c: string) => { if (c && c !== home && !also.includes(c) && also.length < MAX_ALSO) onChange([...also, c]); setTyping(false); };
  const offer = near.filter((n) => !also.includes(n.name));
  const full = also.length >= MAX_ALSO;
  return (
    <div className="trk-also">
      <small>{also.length ? 'Also flies from (the cheapest is used)' : 'Could also fly from'}</small>
      <div className="trk-also-chips">
        {also.map((c) => <span key={c} className="acc-chip">{c}<button type="button" aria-label={`Not from ${c}`} onClick={() => onChange(also.filter((x) => x !== c))}><IconClose size={12} /></button></span>)}
        {!full && offer.map((n) => <button key={n.name} type="button" className="trk-also-add" onClick={() => add(n.name)}><IconPlus size={12} />{n.name}<i>{n.km} km</i></button>)}
        {!full && !typing && <button type="button" className="trk-also-add other" onClick={() => setTyping(true)}><IconPlus size={12} />{offer.length ? 'Other' : 'Another city'}</button>}
      </div>
      {typing && !full && <PlaceSearch id={id} label="Also flies from" placeholder="Also from: city" kind="city" onPick={(h) => add(h.name)} />}
    </div>
  );
}

function DatesBody({ dates, onDone }: { dates: Dates; onDone: (d: Dates) => void }) {
  const [mode, setMode] = useState<Dates['mode']>(dates.mode);
  const set = dates.mode === 'set' ? dates : null;
  const [range, setRange] = useState({ start: set?.depart || '', end: set?.return || '' });
  const [flexible, setFlexible] = useState(false);
  const [oneWay, setOneWay] = useState(set ? !!set.depart && !set.return : false);
  return (
    <>
      <div className="seg" role="group" style={{ marginBottom: 14 }}>
        <button type="button" aria-pressed={mode === 'set'} onClick={() => setMode('set')}>Specific dates</button>
        <button type="button" aria-pressed={mode === 'dynamic'} onClick={() => setMode('dynamic')}>Flexible</button>
      </div>
      {mode === 'dynamic' ? <FlexDates dates={dates.mode === 'dynamic' ? dates : null} onDone={onDone} /> : (
        <>
          <PickDates bare range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} calendarOnly onNext={() => {}} />
          <button className="card between trk-switch" role="switch" aria-checked={oneWay} onClick={() => setOneWay(!oneWay)}>
            One way<span className="switch" style={{ background: oneWay ? 'var(--accent)' : '#d4d2ca', ['--knob' as string]: oneWay ? '21px' : '3px' }} />
          </button>
          <p className="small muted trk-dyn-say">{!range.start ? 'Tap the day you leave.' : oneWay ? `Leaving ${shortDate(range.start)}, one way.` : range.end ? `${rangeText(range.start, range.end)}.` : 'Now tap the day you come back.'}</p>
          <button className="btn big" disabled={!range.start || (!oneWay && !range.end)} onClick={() => onDone({ mode: 'set', depart: range.start, return: oneWay ? null : range.end })}>Use these dates</button>
        </>
      )}
    </>
  );
}

/** Flexible dates: the window to look in (tapped on the calendar, or a month at a time), how long the trip is (shortest and longest
    stay), the days of the week and the times of day to leave and to come back; the cheapest dates that fit are watched. */
function FlexDates({ dates, onDone }: { dates: Extract<Dates, { mode: 'dynamic' }> | null; onDone: (d: Dates) => void }) {
  const [range, setRange] = useState({ start: dates?.from || '', end: dates?.to || '' });
  const [lo, setLo] = useState(dates?.min_nights || 3);
  const [hi, setHi] = useState<number | null>(dates ? dates.max_nights ?? null : 5);
  const [out, setOut] = useState(dates?.out_days || allDays());
  const [back, setBack] = useState(dates?.back_days || allDays());
  const [outT, setOutT] = useState(dates?.out_times || allTimes());
  const [backT, setBackT] = useState(dates?.back_times || allTimes());
  const [oneWay, setOneWay] = useState(!!dates?.one_way);
  const [flex, setFlex] = useState(false);
  const flip = (l: boolean[], i: number) => { const n = l.map((x, j) => (j === i ? !x : x)); return n.some(Boolean) ? n : l; };
  // A month at a time: from its first day (or today) to its last
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 8 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
      return { label: d.toLocaleDateString('en-GB', { month: 'short' }), start: i ? iso(d) : iso(now), end: iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
    });
  }, []);
  const STAYS: [string, number, number | null][] = [['Weekend', 1, 2], ['Long weekend', 3, 4], ['A week', 6, 8], ['Two weeks', 13, 15]];
  const DAYSETS: [string, boolean[], boolean[]][] = [
    ['Any day', allDays(), allDays()],
    ['Weekends', [false, false, false, true, true, true, false], [true, false, false, false, false, false, true]],
    ['Weekdays', [true, true, true, true, true, false, false], [true, true, true, true, true, false, false]],
  ];
  const same = (a: boolean[], b: boolean[]) => a.every((x, i) => x === b[i]);
  const span = range.start && range.end ? Math.round((new Date(range.end).getTime() - new Date(range.start).getTime()) / 86400000) : 0;
  const problem = !range.start || !range.end ? 'Pick the window first: tap its first and last day, or a month.'
    : !oneWay && span < lo ? `The window is ${span} night${span === 1 ? '' : 's'} long: shorter than the shortest stay.` : '';
  const done = () => onDone({ mode: 'dynamic', from: range.start, to: range.end, min_nights: lo, max_nights: oneWay ? null : hi, out_days: out, back_days: back, out_times: outT, back_times: backT, one_way: oneWay });
  const Stepper = ({ value, set, min, label }: { value: number; set: (n: number) => void; min: number; label: string }) => (
    <span className="row trk-step"><button className="back" aria-label={`${label}: fewer`} disabled={value <= min} onClick={() => set(value - 1)}>−</button><b>{value}</b><button className="back" aria-label={`${label}: more`} onClick={() => set(Math.min(60, value + 1))}>+</button></span>
  );
  return (
    <>
      <div className="trk-flex-sec">
        <small>Look between</small>
        <div className="trk-chips">{months.map((m) => <button key={m.label} aria-pressed={range.start === m.start && range.end === m.end} onClick={() => setRange({ start: m.start, end: m.end })}>{m.label}</button>)}</div>
        <PickDates bare range={range} setRange={setRange} flexible={flex} setFlexible={setFlex} calendarOnly onNext={() => {}} />
        <p className="small muted trk-dyn-say">{range.start && range.end ? `${rangeText(range.start, range.end)}: the cheapest dates inside are watched.` : range.start ? 'Now tap the last day you could be back.' : 'Tap the first day you could leave and the last you could be back.'}</p>
      </div>
      <button className="card between trk-switch" role="switch" aria-checked={oneWay} onClick={() => setOneWay(!oneWay)}>
        One way<span className="switch" style={{ background: oneWay ? 'var(--accent)' : '#d4d2ca', ['--knob' as string]: oneWay ? '21px' : '3px' }} />
      </button>
      {!oneWay && (
        <div className="card trk-dyn">
          <small>How long</small>
          <div className="trk-chips">{STAYS.map(([l, a, b]) => <button key={l} aria-pressed={lo === a && hi === b} onClick={() => { setLo(a); setHi(b); }}>{l}</button>)}</div>
          <div className="between"><span>Shortest stay</span><span className="row" style={{ gap: 6 }}><Stepper value={lo} min={1} label="Shortest stay" set={(n) => { setLo(n); if (hi != null && hi < n) setHi(n); }} /><span className="small muted">nights</span></span></div>
          <div className="between"><span>Longest stay</span>
            {hi == null ? <button className="acc-link" onClick={() => setHi(lo + 2)}>Any length · set one</button>
              : <span className="row" style={{ gap: 6 }}><Stepper value={hi} min={lo} label="Longest stay" set={setHi} /><button className="acc-link" onClick={() => setHi(null)}>any</button></span>}
          </div>
        </div>
      )}
      <div className="card trk-dyn">
        <div className="between"><small>Leave on</small><span className="trk-sets">{DAYSETS.map(([l, o]) => <button key={l} aria-pressed={same(out, o)} onClick={() => setOut(o)}>{l}</button>)}</span></div>
        <div className="trk-days">{DAY_NAMES.map((d, i) => <button key={d} aria-pressed={out[i]} onClick={() => setOut(flip(out, i))}>{d}</button>)}</div>
        <small>Leaving at</small>
        <div className="trk-times">{TIMES.map(([n, h], i) => <button key={n} aria-pressed={outT[i]} onClick={() => setOutT(flip(outT, i))}><b>{n}</b><span>{h}</span></button>)}</div>
      </div>
      {!oneWay && (
        <div className="card trk-dyn">
          <div className="between"><small>Come back on</small><span className="trk-sets">{DAYSETS.map(([l, , b]) => <button key={l} aria-pressed={same(back, b)} onClick={() => setBack(b)}>{l}</button>)}</span></div>
          <div className="trk-days">{DAY_NAMES.map((d, i) => <button key={d} aria-pressed={back[i]} onClick={() => setBack(flip(back, i))}>{d}</button>)}</div>
          <small>Coming back at</small>
          <div className="trk-times">{TIMES.map(([n, h], i) => <button key={n} aria-pressed={backT[i]} onClick={() => setBackT(flip(backT, i))}><b>{n}</b><span>{h}</span></button>)}</div>
        </div>
      )}
      <p className="small muted trk-dyn-say">{problem || datesText({ mode: 'dynamic', from: range.start, to: range.end, min_nights: lo, max_nights: oneWay ? null : hi, out_days: out, back_days: back, out_times: outT, back_times: backT, one_way: oneWay })}</p>
      <button className="btn big" disabled={!!problem} onClick={done}>Use these dates</button>
    </>
  );
}

function Review({ draft, signedIn, every, onClose, onAdded }: { draft: Spec; signedIn: boolean; every: number; onClose: () => void; onAdded: () => void }) {
  const [check, setCheck] = useState<{ ok: boolean; problem: string | null; summary: string | null } | null>(null);
  const [own, setOwn] = useState(false);
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    apiPost<{ ok: boolean; problem: string | null; summary: string | null }>('watches/check', { spec: draft }, 20000).then(setCheck)
      .catch((e) => setCheck({ ok: false, problem: e instanceof ApiError ? e.message : 'That could not be checked.', summary: null }));
  }, [draft]);
  const add = async () => {
    if (own && !(Number(price) > 0)) { setProblem('Add your price, or let the AI decide.'); return; }
    setBusy(true);
    try { await apiPost('watches', { spec: { ...draft, target_eur: own ? Number(price) : null } }, 30000); onAdded(); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'That could not be tracked.'); setBusy(false); }
  };
  return (
    <Sheet title="Track these flights?" onClose={onClose}>
      <p className="trk-said">{check ? check.summary || '' : 'Checking…'}</p>
      <dl className="trk-review">
        <dt>Who</dt><dd>{draft.passengers.map((p, i) => <span key={i} className={p.from ? '' : 'missing'}><b>{p.name || `Passenger ${i + 1}`}</b> {p.from ? `from ${either(origins(p))}` : 'where from?'}</span>)}</dd>
        <dt>To</dt><dd>{draft.destination || 'where to?'}</dd>
        <dt>Dates</dt><dd>{datesText(draft.dates)}</dd>
        <dt>Filters</dt><dd>{!draft.filters.direct && !draft.filters.max_hours ? 'None' : [draft.filters.direct ? 'Direct flights only' : '', draft.filters.max_hours ? `Up to ${draft.filters.max_hours} h a flight` : ''].filter(Boolean).join(' · ')}</dd>
      </dl>
      <div className="trk-buy" role="radiogroup" aria-label="When to tell me">
        <button role="radio" aria-checked={!own} onClick={() => setOwn(false)}><b>Let the AI find the cheapest moment</b><span>It reads the price line and the news and tells you when to book.</span></button>
        <button role="radio" aria-checked={own} onClick={() => setOwn(true)}><b>Tell me when it drops under</b><span>For everyone, in total.</span>
          {own && <input className="field" type="number" min={1} step={10} placeholder="€" value={price} autoFocus onClick={(e) => e.stopPropagation()} onChange={(e) => setPrice(e.target.value)} aria-label="Your price for everyone" />}
        </button>
      </div>
      <p className="small muted">We check the price every {every} hours and tell you here{signedIn ? ' and by email' : ''} when it is time to book.</p>
      {(problem || (check && !check.ok)) && <p className="acc-error">{problem || check?.problem}</p>}
      <div className="acc-actions">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        {signedIn ? <button className="btn" disabled={!check?.ok || busy} onClick={add}>{busy ? 'Adding…' : 'OK, track it'}</button>
          : <Link className="btn" to="/account">Log in to track</Link>}
      </div>
    </Sheet>
  );
}

function WatchCard({ w, every, onChange }: { w: Watch; every: number; onChange: () => void }) {
  const hasHistory = !!w.history?.points.length;
  const [span, setSpan] = useState(hasHistory ? -1 : 30);
  const [more, setMore] = useState(false);
  const [goal, setGoal] = useState<string | null>(null);
  const [redate, setRedate] = useState(false);
  const [redateErr, setRedateErr] = useState('');
  const changeDates = async (dates: Dates) => {
    setRedateErr('');
    try { await apiPut(`watches/${w.id}`, { spec: { ...w.spec, dates } }); setRedate(false); onChange(); }
    catch (e) { setRedateErr(e instanceof ApiError ? e.message : 'Those dates could not be watched.'); }
  };
  const froms = [...new Set(w.spec.passengers.map((p) => (p.also?.length ? `${p.from} +${p.also.length}` : p.from)))];
  const names = w.spec.passengers.map((p) => p.name).filter(Boolean);
  const seen = w.points.map((p) => p.total_eur);
  const best = seen.length ? Math.min(...seen) : null;
  const bestAt = best == null ? null : w.points.find((p) => p.total_eur === best);
  const hit = w.target_eur != null && w.now && w.now.total_eur <= w.target_eur;
  const ch = w.change_day_eur;
  const saveGoal = async () => {
    const v = goal == null || goal.trim() === '' ? null : Math.max(1, Number(goal) || 0);
    setGoal(null);
    await apiPatch(`watches/${w.id}`, { target_eur: v }).catch(() => {});
    onChange();
  };
  return (
    <article className={`card trk-card${w.advice?.verdict === 'buy' ? ' buy' : ''}`}>
      <button className="trk-x" aria-label="Stop watching" onClick={async () => { await apiDelete(`watches/${w.id}`).catch(() => {}); onChange(); }}><IconClose /></button>
      <small className="trk-tag">{froms.join(' + ')} → {w.spec.destination}</small>
      <h3>{w.spec.destination}</h3>
      <p className="small muted">{names.length === w.people ? names.join(', ') : `${w.people} passenger${w.people === 1 ? '' : 's'}`} · {datesText(w.spec.dates)}
        {' '}<button className="acc-link" onClick={() => setRedate(true)}>Change dates</button></p>
      {redate && (
        <Sheet title="Change the dates" onClose={() => setRedate(false)}>
          <p className="small muted" style={{ marginTop: -6, marginBottom: 12 }}>The price line starts again from the new dates.</p>
          <DatesBody dates={w.spec.dates} onDone={changeDates} />
          {redateErr && <p className="acc-error" style={{ marginTop: 10 }}>{redateErr}</p>}
        </Sheet>
      )}
      <div className="trk-stats">
        <div><span>Now</span><b>{w.now ? euros(w.now.total_eur) : '—'}</b>
          {w.now && <small className={ch != null && ch < 0 ? 'down' : ch != null && ch > 0 ? 'up' : ''}>{ch == null ? 'new' : ch === 0 ? 'flat today' : `${ch < 0 ? '▼' : '▲'} ${euros(Math.abs(ch))} today`}</small>}</div>
        <div><span>Best seen</span><b>{best == null ? '—' : euros(best)}</b><small>{bestAt ? ago(bestAt.at) || 'since watching' : 'since watching'}</small></div>
        <div className={hit ? 'hit' : ''}><span>Book at</span>
          {goal != null ? <input className="trk-goal" type="number" min={1} step={10} placeholder="AI" autoFocus value={goal} onChange={(e) => setGoal(e.target.value)} onBlur={saveGoal} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            : <button className="trk-goal-btn" aria-label="Change the price to book at" onClick={() => setGoal(w.target_eur != null ? String(Math.round(w.target_eur)) : '')}>{w.target_eur != null ? euros(w.target_eur) : 'Set'}</button>}
          <small>{w.target_eur != null ? (hit ? 'reached' : w.now ? `${euros(w.now.total_eur - w.target_eur)} to go` : 'everyone') : 'empty: the AI decides'}</small></div>
      </div>
      {w.now && (
        <div className="trk-best">
          <span className="trk-best-k">Cheapest dates</span>
          <b>{longDate(w.now.depart)}{w.now.return ? ` → ${longDate(w.now.return)}` : ''}</b>
          <small>{w.now.return ? `Round trip, ${nightsBetween(w.now.depart, w.now.return)} nights` : 'One way'} · {euros(w.now.total_eur)}{w.people > 1 ? ` for all ${w.people}` : ''}</small>
        </div>
      )}
      <div className="seg trk-spans" role="group" aria-label="Time span">{SPANS.map(([l, d]) => <button key={l} aria-pressed={span === d} onClick={() => setSpan(d)}>{l}</button>)}</div>
      <Chart w={w} days={span} />
      <button className="trk-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More details'}{more ? <IconUp /> : <IconDown />}</button>
      {more && (
        <div className="trk-details">
          <div className={`trk-advice is-${w.advice?.verdict || 'watch'}`}>
            {!w.advice ? <><b>Watching</b><p>{w.now ? `The call on when to book comes after the next check, every ${every} hours.` : `The first check found no fare for these dates. We try again every ${every} hours.`}</p></> : (
              <>
                <div className="row"><span className="trk-badge">{VERDICT[w.advice.verdict] || 'Watching'}</span><b>{w.advice.headline}</b></div>
                <p>{w.advice.why}</p>
                {!!w.advice.factors?.length && <ul>{w.advice.factors.map((f, i) => <li key={i}>{f.text}{f.url && <> <a href={f.url} target="_blank" rel="noopener noreferrer">{f.site || 'source'}</a></>}</li>)}</ul>}
                <small>{w.advice.by === 'ai' ? 'AI call, with the news' : 'From the price line'} · {ago(w.advice.at)}</small>
              </>
            )}
          </div>
          {w.now && (
            <div className="trk-legs">
              <b>Cheapest dates: {shortDate(w.now.depart)}{w.now.return ? ` – ${shortDate(w.now.return)}` : ' · one way'}</b>
              {w.people > 1 && <p>{euros(w.now.per_person_eur)} each</p>}
              {w.now.legs.map((l, i) => (
                <p key={i}>{l.count > 1 ? `${l.count} × ` : ''}{l.from}: {euros(l.out_eur)} out{l.back_eur != null ? ` · ${euros(l.back_eur)} back` : ''}
                  {l.options && l.options.length > 1 && <small className="trk-from-best">{l.from === l.home ? `Cheapest of ${either(l.options)}` : `Cheaper than ${either(l.options.filter((o) => o !== l.from))}`}</small>}
                </p>
              ))}
            </div>
          )}
          {w.now && w.now.legs.filter((l) => l.link).map((l, i, all) => (
            <a key={i} className="btn" href={roundTrip(l.link!, w.now!.return, l.count)} target="_blank" rel="noopener noreferrer">
              See the {w.now!.return ? 'round-trip ' : ''}fares{all.length > 1 ? ` from ${l.from}` : ''}
            </a>
          ))}
          <p className="small muted">{w.now?.source === 'stored-fares' ? 'Prices stored by Detour' : 'Cheapest real fares'}, there and back added up, before bag fees. Checked {ago(w.checked_at) || 'soon'}; every {every} hours.</p>
        </div>
      )}
    </article>
  );
}

/** The price line, like a stock's: the area under it, your own price as a dashed line, and a reading under your finger. History
    adds what the price did before the watch began (dashed). */
function Chart({ w, days }: { w: Watch; days: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const { shown, past } = useMemo(() => {
    const before = days === -1 && w.history?.points.length
      ? w.history.points.map((p) => ({ at: `${p.day}T12:00:00Z`, total_eur: p.total_eur, past: true })).filter((p) => !w.points.length || p.at < w.points[0].at) : [];
    const cut = days > 0 ? Date.now() - days * 86400000 : -Infinity;
    let live = w.points.filter((p) => new Date(p.at).getTime() >= cut).map((p) => ({ ...p, past: false }));
    if (live.length < 2) live = w.points.slice(-2).map((p) => ({ ...p, past: false }));
    return { shown: [...before, ...live], past: before.length };
  }, [w, days]);
  if (shown.length < 2) {
    return <div className="trk-chart empty"><span>{w.points.length ? 'The line starts at the next check.' : 'No fare found yet.'}</span>{days === -1 && <small>No price history for these flights yet.</small>}</div>;
  }
  const W = 320, H = 120;
  const prices = shown.map((p) => p.total_eur);
  const target = w.target_eur;
  const lo0 = Math.min(...prices, target ?? Infinity), hi0 = Math.max(...prices, target ?? -Infinity);
  const pad = Math.max(1, (hi0 - lo0) * 0.12), lo = lo0 - pad, hi = hi0 + pad;
  const t0 = new Date(shown[0].at).getTime(), t1 = new Date(shown[shown.length - 1].at).getTime();
  const x = (p: { at: string }) => ((new Date(p.at).getTime() - t0) / Math.max(1, t1 - t0)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const path = (l: { at: string; total_eur: number }[]) => l.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.total_eur).toFixed(1)}`).join(' ');
  const up = prices[prices.length - 1] > prices[0];
  const liveL = shown.slice(past);
  const at = hover ?? shown.length - 1;
  const stamp = (p: { at: string; past: boolean }) => {
    const d = new Date(p.at);
    return p.past ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  };
  const move = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const pos = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    shown.forEach((p, i) => { if (Math.abs(x(p) - pos) < Math.abs(x(shown[best]) - pos)) best = i; });
    setHover(best);
  };
  return (
    <div className={`trk-chart${up ? ' up' : ''}`}>
      {hover != null && <div className="trk-tip" style={{ left: `${Math.min(Math.max((x(shown[hover]) / W) * 100, 14), 86)}%` }}>{euros(shown[hover].total_eur)} · {stamp(shown[hover])}{shown[hover].past ? ' · before' : ''}</div>}
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        <defs><linearGradient id={`tg${w.id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" className="top" /><stop offset="1" className="bottom" /></linearGradient></defs>
        <path d={`${path(shown)} L${W} ${H} L0 ${H} Z`} fill={`url(#tg${w.id})`} />
        {target != null && <line className="goal" x1="0" x2={W} y1={y(target)} y2={y(target)} />}
        {past > 0 && <path className="past" d={path(liveL.length ? [...shown.slice(0, past), liveL[0]] : shown.slice(0, past))} />}
        {past > 0 && liveL.length > 0 && <line className="start" x1={x(liveL[0])} x2={x(liveL[0])} y1="0" y2={H} />}
        {liveL.length > 1 && <path className="line" d={path(liveL)} />}
        {hover != null && <line className="cross" x1={x(shown[hover])} x2={x(shown[hover])} y1="0" y2={H} />}
        <circle className="dot" r="4" cx={x(shown[at])} cy={y(shown[at].total_eur)} />
      </svg>
      <div className="trk-scale"><span>{stamp(shown[0])}</span><span>Low {euros(Math.min(...prices))} · High {euros(Math.max(...prices))}</span><span>{stamp(shown[shown.length - 1])}</span></div>
      {days === -1 && <p className="trk-key">{past ? (w.history?.source === 'google' ? 'Before you started watching: Google Flights’ price history for these flights.' : 'Before you started watching: the cheapest fares Detour found on these routes each week.') : 'No price history for these flights yet. It fills in as Detour records fares on these routes.'}</p>}
    </div>
  );
}
