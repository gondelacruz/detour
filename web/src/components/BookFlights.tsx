import { sameCity } from '../lib/trips';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LiveOption } from '../lib/api';
import { apartText, arrivalOf, GROUP_WINDOW_HOURS, GroupPick, groupLists, groupPlan, Pair, pickPairs, samplePairs, datePairs } from '../lib/bookDates';
import { shortDate } from '../lib/dates';
import { clock } from '../lib/flights';
import { euros, useRoam, useRoamGroup, whenText } from '../lib/roamState';
import { fetchFlights, FlightOptions, FlightRow, Got, stopsAll } from './FlightOptions';
import { Picture } from './Picture';
import { Sheet } from './Sheet';
import { WhenPicker } from './WhenPicker';

// Book flights, as the first app had it: a city searched for. The city on top (tap for its page), the dates, then:
// - one place everyone flies from, set dates: the flights, one card each, sortable;
// - one place, flexible dates: a few pairs of dates spread over what was asked checked live, the cheapest and the best pair as two
//   cards, every pair in a table with its price, and "See flights" for a pair's flights; more dates on request;
// - several places flown from: everyone's flights on the same dates, landing within a day of each other: the best and the cheapest
//   for the group as two cards (tap for everyone's flights), then a tab per person to choose their flight, the ones that land near
//   a flight already chosen first. With flexible dates, the pairs of dates first, priced for the whole group.

const SINGLE_BATCH = 6;     // pairs of dates checked at a time for one person
const GROUP_BATCH = 3;      // for a group: each pair is one live search per person
type Who = { id: string; name: string; from: string };
const pairLine = (p: Pair) => `${shortDate(p.depart)} → ${shortDate(p.ret)}`;
const days = (o: LiveOption) => (Math.floor(o.arrive / 1440) > Math.floor(o.depart / 1440) ? `+${Math.floor(o.arrive / 1440) - Math.floor(o.depart / 1440)}` : '');

/** A city searched for in Roam: everything about flying there */
export function CityBook({ city, country, onOpen }: { city: string; country?: string; onOpen: () => void }) {
  const [s, set] = useRoam();
  const { people, flying, apart, holidays } = useRoamGroup();
  const [changing, setChanging] = useState(false);
  const pairs = useMemo(() => datePairs(s.when, holidays), [JSON.stringify(s.when), holidays]); // eslint-disable-line react-hooks/exhaustive-deps
  const exact = s.when.kind === 'dates' ? s.when : null;
  // Someone who lives in the city searched needs no flight there
  const who: Who[] = flying.filter((p) => !sameCity(p.from, city)).map((p) => ({ id: p.id, name: p.name, from: p.from! }));
  const min = pairs.length ? Math.min(...pairs.map((p) => p.nights)) : 1;
  return (
    <div className="pad roam-cityres scroll">
      <button className="roam-cityhead" onClick={onOpen}>
        <Picture name={city} country={country} alt="" />
        <span><b>{city}</b><small>{[country, 'see everything about it'].filter(Boolean).join(' · ')}</small></span>
        <i className="acc-chev" aria-hidden="true">›</i>
      </button>
      <div className="bk-head">
        <div>
          <h2>{apart ? `${who.length} cities → ${city}` : `${who[0]?.from || 'From?'} → ${city}`}</h2>
          <p>{people.length} {people.length === 1 ? 'traveller' : 'travellers'} · prices per person</p>
        </div>
        <button className="cf-dates bk-dates" onClick={() => setChanging(true)}><span><small>Dates</small><b>{whenText(s.when)}</b></span><span className="cf-change">Change</span></button>
      </div>
      {!who.length ? <p className="small muted">Add the city you fly from (in the search bar, under Who) to see flights.</p>
        : apart ? (exact ? <GroupFlights who={who} to={city} depart={exact.start} ret={exact.end} /> : <GroupDates key={`${city}|${pairs.length}|${whenText(s.when)}`} who={who} to={city} pairs={pairs} min={min} />)
          : exact ? <FlightOptions from={who[0].from} to={city} depart={exact.start} ret={exact.end} max={12} />
            : <DatePrices key={`${city}|${who[0].from}|${pairs.length}|${whenText(s.when)}`} from={who[0].from} to={city} pairs={pairs} min={min} evening={s.when.kind === 'nights'} />}
      {changing && (
        <Sheet title="When?" onClose={() => setChanging(false)}>
          <WhenPicker when={s.when} holidays={holidays} onWhen={(when) => set({ when })} onDone={() => setChanging(false)} />
        </Sheet>
      )}
    </div>
  );
}

/** Pairs of dates checked a few at a time, each as soon as its prices are in. A check answering with words stops (live prices
    off, too many searches): no other date would fare better. */
function useChecks<R extends { price: number | null }>(pairs: Pair[], size: number, check: (p: Pair) => Promise<R | string>) {
  const [results, setResults] = useState<(Pair & R)[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const run = useRef(0);
  const done = useRef<Pair[]>([]);
  const go = async () => {
    const token = run.current;
    const batch = samplePairs(pairs, size, done.current);
    if (!batch.length) { setStatus('Every pair of dates that fits has been checked.'); return; }
    setBusy(true);
    for (let i = 0; i < batch.length; i += 1) {
      setStatus(`Checking dates ${i + 1} of ${batch.length}: ${pairLine(batch[i])}`);
      const r = await check(batch[i]);
      if (token !== run.current) return;
      if (typeof r === 'string') { setStatus(r); setStopped(true); setBusy(false); return; }
      done.current.push(batch[i]);
      setResults((x) => [...x, { ...batch[i], ...r }]);
    }
    setStatus(`${done.current.length} of ${pairs.length} pairs of dates checked.`);
    setBusy(false);
  };
  useEffect(() => {
    run.current += 1; done.current = []; setResults([]); setStopped(false);
    if (pairs.length) go();
    return () => { run.current += 1; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const left = pairs.length - done.current.length;
  return { results, status, busy, more: !busy && !stopped && left > 0 ? go : undefined, left };
}

function PairCard({ title, hint, pair, lines = [], on, onOpen }: { title: string; hint: string; pair: (Pair & { price: number | null }) | null; lines?: string[]; on?: boolean; onOpen?: () => void }) {
  if (!pair) return <div className="bk-card"><span>{title}</span><strong>—</strong><small>{hint}</small></div>;
  return (
    <button className={`bk-card${on ? ' on' : ''}`} onClick={onOpen}>
      <span>{title}</span><strong>{euros(pair.price!)}</strong>
      <p>{pairLine(pair)} · {pair.nights} night{pair.nights === 1 ? '' : 's'}</p>
      {lines.map((l) => <small key={l}>{l}</small>)}
      <small>{hint}</small>
      <small className="bk-card-open">See flights ›</small>
    </button>
  );
}

type Single = { price: number | null; option?: LiveOption; note?: string };
/** One place flown from, flexible dates (v1's dynamic dates) */
export function DatePrices({ from, to, pairs, min, evening }: { from: string; to: string; pairs: Pair[]; min: number; evening?: boolean }) {
  const { results, status, busy, more, left } = useChecks<Single>(pairs, SINGLE_BATCH, async (p) => {
    const g = await fetchFlights(from, to, p.depart, p.ret);
    if (stopsAll(g)) return g.problem!;
    if (g.problem) return { price: null, note: 'Could not check' };
    const fits = (g.options || []).filter((o) => !evening || o.depart >= 18 * 60);
    const c = fits[0];
    return { price: c ? c.price : null, option: c, note: g.options?.length ? (c ? '' : 'No flight leaves in your hours') : 'No flights' };
  });
  const [pick, setPick] = useState<Pair | null>(null);
  const flights = useRef<HTMLDivElement>(null);
  const see = (p: Pair) => { setPick(p); setTimeout(() => flights.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); };
  const { cheapest, best } = pickPairs(results, min);
  const sorted = [...results].sort((a, b) => (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || (a.price ?? 0) - (b.price ?? 0));
  if (!pairs.length) return <p className="small muted">No pair of dates fits. Pick other months or another length of stay.</p>;
  return (
    <div className="bk">
      <p className="bk-note">{pairs.length} pairs of dates fit. Each one checked is a live search, so a few are checked at a time.</p>
      {status && <p className={`bk-status${busy ? ' busy' : ''}`}>{busy && <span className="de-spin" aria-hidden="true" />}{status}</p>}
      <div className="bk-cards">
        <PairCard title="Cheapest" hint="Lowest price found" pair={cheapest} on={!!pick && pick === cheapest} onOpen={() => cheapest && see(cheapest)} />
        <PairCard title="Best" hint={`Cheapest for ${min}–${min + 2} nights`} pair={best} on={!!pick && pick === best} onOpen={() => best && see(best)} />
      </div>
      {sorted.length > 0 && (
        <div className="bk-table">
          {sorted.map((r) => (
            <div key={`${r.depart}|${r.ret}`} className={`bk-row${pick && pick.depart === r.depart && pick.ret === r.ret ? ' on' : ''}`}>
              <span className="bk-row-d"><b>{pairLine(r)}</b><small>{r.nights} night{r.nights === 1 ? '' : 's'}{r.option ? ` · ${r.option.carrier}${r.option.stops ? `, ${r.option.stops} stop${r.option.stops > 1 ? 's' : ''}` : ', direct'}` : r.note ? ` · ${r.note}` : ''}</small></span>
              <strong>{r.price === null ? '—' : euros(r.price)}</strong>
              {r.price !== null && <button className="bk-pill" onClick={() => see(r)}>See flights</button>}
            </div>
          ))}
        </div>
      )}
      {more && <button className="bk-more" onClick={more}>Check {Math.min(SINGLE_BATCH, left)} more dates</button>}
      <div ref={flights}>
        {pick && (
          <section className="bk-pick">
            <div className="between"><h3>Flights · {pairLine(pick)}</h3><button className="acc-link" onClick={() => setPick(null)}>Close</button></div>
            <FlightOptions key={`${pick.depart}|${pick.ret}`} from={from} to={to} depart={pick.depart} ret={pick.ret} max={12} evening={evening} />
          </section>
        )}
      </div>
    </div>
  );
}

type GroupResult = { price: number | null; plan?: { cheapest: GroupPick | null; best: GroupPick | null }; options?: LiveOption[][]; note?: string };
/** Several places flown from, flexible dates: pairs of dates priced for the whole group */
function GroupDates({ who, to, pairs, min }: { who: Who[]; to: string; pairs: Pair[]; min: number }) {
  const { results, status, busy, more, left } = useChecks<GroupResult>(pairs, GROUP_BATCH, async (p) => {
    const got: Got[] = await Promise.all(who.map((w) => fetchFlights(w.from, to, p.depart, p.ret)));
    const stop = got.find(stopsAll);
    if (stop) return stop.problem!;
    if (got.some((g) => g.problem)) return { price: null, note: 'Could not check' };
    const options = got.map((g) => g.options || []);
    const plan = groupPlan(groupLists(options, p.depart));
    return { price: plan.cheapest ? plan.cheapest.total : null, plan, options, note: plan.cheapest ? '' : 'Nobody lands together' };
  });
  const [pick, setPick] = useState<Pair | null>(null);
  const flights = useRef<HTMLDivElement>(null);
  const see = (p: Pair) => { setPick(p); setTimeout(() => flights.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); };
  const { cheapest, best } = pickPairs(results, min);
  const lines = (r: typeof cheapest) => (r?.plan?.cheapest && r.options ? r.plan.cheapest.picks.map((at, i) => `${who[i].name}: ${euros(r.options![i][at].price)}`) : []);
  const sorted = [...results].sort((a, b) => (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || (a.price ?? 0) - (b.price ?? 0));
  if (!pairs.length) return <p className="small muted">No pair of dates fits. Pick other months or another length of stay.</p>;
  return (
    <div className="bk">
      <p className="bk-note">{pairs.length} pairs of dates fit. Each pair checked is {who.length} live searches, one per person. Everyone flies on the same dates and lands within a day of each other.</p>
      {status && <p className={`bk-status${busy ? ' busy' : ''}`}>{busy && <span className="de-spin" aria-hidden="true" />}{status}</p>}
      <div className="bk-cards">
        <PairCard title="Cheapest" hint="Lowest total for the group" pair={cheapest} lines={lines(cheapest)} on={!!pick && pick === cheapest} onOpen={() => cheapest && see(cheapest)} />
        <PairCard title="Best" hint={`Cheapest for ${min}–${min + 2} nights`} pair={best} lines={lines(best)} on={!!pick && pick === best} onOpen={() => best && see(best)} />
      </div>
      {sorted.length > 0 && (
        <div className="bk-table">
          {sorted.map((r) => (
            <div key={`${r.depart}|${r.ret}`} className={`bk-row${pick && pick.depart === r.depart && pick.ret === r.ret ? ' on' : ''}`}>
              <span className="bk-row-d"><b>{pairLine(r)}</b><small>{r.nights} night{r.nights === 1 ? '' : 's'} · {r.note || `${who.length} people, in all`}</small></span>
              <strong>{r.price === null ? '—' : euros(r.price)}</strong>
              {r.price !== null && <button className="bk-pill" onClick={() => see(r)}>See flights</button>}
            </div>
          ))}
        </div>
      )}
      {more && <button className="bk-more" onClick={more}>Check {Math.min(GROUP_BATCH, left)} more dates</button>}
      <div ref={flights}>
        {pick && (
          <section className="bk-pick">
            <div className="between"><h3>Everyone's flights · {pairLine(pick)}</h3><button className="acc-link" onClick={() => setPick(null)}>Close</button></div>
            <GroupFlights key={`${pick.depart}|${pick.ret}`} who={who} to={to} depart={pick.depart} ret={pick.ret} />
          </section>
        )}
      </div>
    </div>
  );
}

/** Several places flown from, set dates: the best and the cheapest for the group, then each person's flight to choose */
export function GroupFlights({ who, to, depart, ret }: { who: Who[]; to: string; depart: string; ret?: string }) {
  const [got, setGot] = useState<Got[] | null>(null);
  useEffect(() => {
    let live = true;
    setGot(null);
    Promise.all(who.map((w) => fetchFlights(w.from, to, depart, ret))).then((g) => live && setGot(g));
    return () => { live = false; };
  }, [who.map((w) => w.from).join('|'), to, depart, ret]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => (got || []).map((g) => g.options || []), [got]);
  const plan = useMemo(() => groupPlan(groupLists(options, depart)), [options, depart]);
  const [chosen, setChosen] = useState<(number | null)[]>(() => who.map(() => null));
  const [tab, setTab] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [showing, setShowing] = useState<{ title: string; pick: GroupPick } | null>(null);
  useEffect(() => { setChosen(who.map(() => null)); setTab(0); }, [got]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setOpen(null), [tab]);

  if (!got) return <p className="fo-busy"><span className="de-spin" aria-hidden="true" />Looking up live prices for everyone…</p>;
  const bad = got.find((g) => g.problem);
  if (bad) return <p className="small muted">{bad.problem}</p>;
  const arrival = (i: number, at: number) => arrivalOf(depart, options[i][at].arrive);
  const first = chosen.findIndex((c) => c !== null);
  const anchor = first >= 0 ? arrival(first, chosen[first]!) : null;
  const near = (i: number, at: number) => anchor !== null && chosen[i] === null && Math.abs(arrival(i, at) - anchor) <= GROUP_WINDOW_HOURS * 60;
  const book = (url?: string | null, g?: Got) => { const u = url || g?.link; if (u) window.open(u, '_blank', 'noopener'); };
  const pickLines = (p: GroupPick) => p.picks.map((at, i) => { const o = options[i][at]; return `${who[i].name}: ${euros(o.price)} · lands ${clock(o.arrive)}${days(o)}`; });
  const groupCard = (title: string, hint: string, p: GroupPick | null) => (p ? (
    <button className="bk-card" onClick={() => setShowing({ title, pick: p })}>
      <span>{title}</span><strong>{euros(p.total)}</strong><p>Landing {apartText(p.spreadHours)}</p>
      {pickLines(p).map((l) => <small key={l}>{l}</small>)}<small>{hint}</small><small className="bk-card-open">See everyone's flights ›</small>
    </button>
  ) : <div className="bk-card"><span>{title}</span><strong>—</strong><small>Nobody lands within a day of each other</small></div>);

  const picked = chosen.map((c, i) => ({ c, i })).filter((x) => x.c !== null) as { c: number; i: number }[];
  const list = options[tab].map((o, at) => ({ o, at })).sort((a, b) => Number(near(tab, b.at)) - Number(near(tab, a.at)) || a.o.price - b.o.price);
  return (
    <div className="bk">
      <div className="bk-cards">
        {groupCard('Best', 'Balances price and landing close together', plan.best)}
        {groupCard('Cheapest', 'Lowest total, everyone within a day', plan.cheapest)}
      </div>
      <p className="bk-note">Same dates for everyone: {ret ? pairLine({ depart, ret, nights: 0 }) : shortDate(depart)}. Choose each person's flight below.</p>
      {picked.length > 0 && (
        <div className="bk-chosen">
          {picked.map(({ c, i }) => { const o = options[i][c]; return (
            <div key={i} className="bk-chip"><b>{who[i].name}</b><span>{o.carrier} · {euros(o.price)} · lands {clock(o.arrive)}{days(o)}</span>
              <button aria-label={`Change ${who[i].name}'s flight`} onClick={() => { setChosen(chosen.map((x, k) => (k === i ? null : x))); setTab(i); }}>×</button></div>
          ); })}
          {picked.length === who.length && (() => {
            const times = picked.map(({ c, i }) => arrival(i, c));
            return <p className="bk-done">Everyone has a flight: {euros(picked.reduce((s, { c, i }) => s + options[i][c].price, 0))} in all, landing {apartText((Math.max(...times) - Math.min(...times)) / 60)}. Book each one from its card.</p>;
          })()}
        </div>
      )}
      <div className="bk-tabs" role="tablist">
        {who.map((w, i) => <button key={w.id} role="tab" aria-selected={tab === i} className={`${tab === i ? 'on' : ''}${chosen[i] !== null ? ' done' : ''}`} onClick={() => setTab(i)}>{w.name}<small>{w.from}</small></button>)}
      </div>
      <div className="fo">
        {!list.length && <p className="small muted">No flights from {who[tab].from} for these dates.</p>}
        {list.map(({ o, at }) => {
          const tags = [plan.best?.picks[tab] === at ? 'Best' : '', plan.cheapest?.picks[tab] === at ? 'Cheapest' : '', near(tab, at) ? 'Fits' : ''].filter(Boolean);
          return (
            <FlightRow key={at} o={o} tags={tags} open={open === at} onToggle={() => setOpen(open === at ? null : at)} onBook={() => book(o.google_url, got[tab])}
              chosen={chosen[tab] === at}
              onChoose={() => {
                const next = chosen.map((x, k) => (k === tab ? at : x));
                setChosen(next);
                const left = next.findIndex((x) => x === null);
                if (left >= 0) setTab(left);
              }} />
          );
        })}
      </div>
      {showing && (
        <Sheet title={showing.title} onClose={() => setShowing(null)}>
          <p className="bk-note" style={{ marginTop: 0 }}>{euros(showing.pick.total)} in all · landing {apartText(showing.pick.spreadHours)}</p>
          {showing.pick.picks.map((at, i) => (
            <div key={i} className="bk-person">
              <h4>{who[i].name} · from {who[i].from}</h4>
              <FlightRow o={options[i][at]} open={false} onToggle={() => {}} onBook={() => book(options[i][at].google_url, got[i])} />
            </div>
          ))}
          <button className="btn big" style={{ width: '100%', marginTop: 12 }} onClick={() => { setChosen(showing.pick.picks); setShowing(null); }}>Choose these flights</button>
        </Sheet>
      )}
    </div>
  );
}
