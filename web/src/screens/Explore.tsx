import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flag } from '../components/Flag';
import { IconBookmark, IconCards, IconClose, IconDown, IconGrid, IconList, IconUp, IconUser } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import { ApiError, ExploreTrip, exploreSearch, exploreTrips, faresFrom } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { useTrips } from '../lib/trips';

// Explore: sample trips to get going. One search bar takes anything, a place ("Thailand") or a wish ("a warm place in March 5 hours
// away"), and answers with trips: a route, its nights, what it costs and what you'd do each day. When Detour needs to know more it
// asks at the bottom of the screen and the bar takes the answer. Three ways to look: shelves by kind of trip, cards to swipe through,
// or a list. Any trip can be saved, or planned: it becomes a trip on the Board with its route.

type View = 'shelves' | 'cards' | 'list';
type Talk = { role: 'assistant' | 'user'; text: string };

const VIEW_KEY = 'detour.v2.explore.view';
const SAVED_KEY = 'detour.v2.explore.saved';
const MONTH = (new Date().getMonth() + 1) % 12 + 1;     // next month, 1-12

const SHELVES: { title: string; pick: (t: ExploreTrip) => boolean }[] = [
  { title: `At their best in ${MONTHS[MONTH - 1]}`, pick: (t) => t.best.includes(MONTH) },
  { title: 'Beaches and islands', pick: (t) => t.themes.includes('beach') },
  { title: 'City breaks', pick: (t) => t.themes.includes('city') },
  { title: 'Mountains and nature', pick: (t) => t.themes.includes('nature') },
  { title: 'Snow', pick: (t) => t.themes.includes('ski') },
  { title: 'For food lovers', pick: (t) => t.themes.includes('food') },
  { title: 'On a budget', pick: (t) => t.themes.includes('cheap') },
  { title: 'Road trips', pick: (t) => t.themes.includes('roadtrip') },
];

const euros = (n: number | null | undefined) => (n == null ? '—' : `€${Math.round(n).toLocaleString('en-GB')}`);
const route = (t: ExploreTrip) => t.stops.map((s) => s.name).join(' → ');
/** The pictures of a trip: its most striking sight first, then its stops */
const picturesOf = (t: ExploreTrip) => [...new Set([t.picture || t.stops[0].name, ...t.stops.map((s) => s.name)])].slice(0, 5);
function monthsLine(best: number[]) {
  if (!best.length) return 'Most of the year';
  const short = best.map((m) => MONTHS[m - 1].slice(0, 3));
  // runs of months read better as a range: Nov–Feb
  const sorted = [...best].sort((a, b) => a - b);
  const wraps = sorted.includes(1) && sorted.includes(12) && sorted.length < 12;
  const order = wraps ? [...sorted.filter((m) => m > 6), ...sorted.filter((m) => m <= 6)] : sorted;
  const run = order.every((m, i) => i === 0 || m === (order[i - 1] % 12) + 1);
  return run && order.length > 2 ? `${MONTHS[order[0] - 1].slice(0, 3)}–${MONTHS[order[order.length - 1] - 1].slice(0, 3)}` : short.join(', ');
}

function useSaved() {
  const read = (): ExploreTrip[] => { try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); } catch { return []; } };
  const [saved, setSaved] = useState<ExploreTrip[]>(read);
  const toggle = (t: ExploreTrip) => setSaved((now) => {
    const next = now.some((x) => x.id === t.id) ? now.filter((x) => x.id !== t.id) : [t, ...now];
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(next)); } catch { /* full: kept for this visit */ }
    return next;
  });
  return { saved, isSaved: (t: ExploreTrip) => saved.some((x) => x.id === t.id), toggle };
}

export default function Explore() {
  const account = useAccount();
  const trips = useTrips();
  const navigate = useNavigate();
  // Where they leave from: their account's city, or else where they said they leave from on a trip
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const friends = useMemo(() => {
    const all = [...account.friends, ...trips.flatMap((t) => (t.people || []).filter((p) => !p.me).map((p) => ({ name: p.name, from: p.from })))];
    return all.filter((f, i) => f.name && all.findIndex((x) => x.name === f.name) === i).slice(0, 20);
  }, [account.friends, trips]);

  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || 'shelves');
  const [picking, setPicking] = useState(false);
  const [all, setAll] = useState<ExploreTrip[] | null>(null);
  const [fares, setFares] = useState<Record<string, number>>({});
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');          // what was searched
  const [talk, setTalk] = useState<Talk[]>([]);    // the questions asked about it, and the answers
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<ExploreTrip[] | null>(null);
  const [say, setSay] = useState('');
  const [open, setOpen] = useState<ExploreTrip | null>(null);
  const { saved, isSaved, toggle } = useSaved();

  useEffect(() => { exploreTrips().then((r) => setAll(r.trips)).catch(() => setAll([])); }, []);
  useEffect(() => {
    if (!home) return;
    faresFrom(home, 5).then((r) => setFares(Object.fromEntries(Object.entries(r.fares).filter(([, f]) => f.flight > 0).map(([k, f]) => [k, f.flight])))).catch(() => {});
  }, [home]);
  const pickView = (v: View) => { setView(v); setPicking(false); try { localStorage.setItem(VIEW_KEY, v); } catch { /* fine */ } };
  const asking = talk.length > 0 && talk[talk.length - 1].role === 'assistant' ? talk[talk.length - 1].text : '';
  const [choices, setChoices] = useState<string[]>([]);

  async function search(q: string, conversation: Talk[]) {
    setBusy(true); setSay(''); setChoices([]);
    try {
      const got = await exploreSearch({ text: q, messages: conversation, origins: home ? [home] : [], friends });
      if (got.ask) {
        setTalk([...conversation, { role: 'assistant', text: got.ask.question }]);
        setChoices(got.ask.choices);
      } else {
        setTalk(conversation);
        setFound(got.trips || []);
        setSay(got.say || '');
      }
    } catch (err) {
      setSay(err instanceof ApiError ? err.message : 'Could not look just now. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }
  const submit = (typed = text) => {
    const t = typed.trim();
    if (!t || busy) return;
    setText('');
    (document.activeElement as HTMLElement | null)?.blur();
    if (asking) { search(query, [...talk, { role: 'user', text: t }]); return; }
    setQuery(t); setFound(null);
    search(t, []);
  };
  const clear = () => { setQuery(''); setTalk([]); setFound(null); setSay(''); setChoices([]); };

  const shown = found ?? null;
  const plan = (t: ExploreTrip) => {
    try { sessionStorage.setItem('detour.v2.fromExplore', JSON.stringify(t)); } catch { /* the place alone, then */ }
    navigate(`/add?explore=${encodeURIComponent(t.id)}&place=${encodeURIComponent(t.stops.length === 1 ? t.stops[0].name : t.country)}`);
  };
  const flightFor = (t: ExploreTrip) => t.stops.map((s) => fares[s.name]).find((f) => f != null) ?? null;
  const detail = { home, flightFor, isSaved, toggle, plan };

  const ViewIcon = view === 'cards' ? IconCards : view === 'list' ? IconList : IconGrid;
  return (
    <div className={`screen scroll explore ex-${view}`}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Explore
            <button className="ex-view" aria-label="Change how trips are shown" onClick={() => setPicking(true)}><ViewIcon /></button>
          </h1>
          <p>Find your next trip</p>
        </div>
        <a className="me" href="/#account/profile" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
          {account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : <IconUser />}
        </a>
      </div>

      <SearchBar text={text} setText={setText} onSubmit={submit} busy={busy} answering={!!asking}
        friend={friends[0]?.name?.split(' ')[0]} home={home} />

      {query && !asking && (
        <div className="ex-query">
          <span>{busy ? 'Looking for' : 'Trips for'} <b>“{query}”</b></span>
          <button onClick={clear}>Clear</button>
        </div>
      )}

      {shown ? (
        shown.length ? <Trips view={view} list={shown} onOpen={setOpen} {...detail} /> : <p className="ex-empty">Nothing found. Try a country, a city or a kind of trip.</p>
      ) : busy ? (
        <div className="ex-skel" aria-hidden="true"><i /><i /><i /></div>
      ) : !all ? (
        <div className="ex-skel" aria-hidden="true"><i /><i /><i /></div>
      ) : view === 'shelves' ? (
        <>
          {saved.length > 0 && <Shelf title="Saved" list={saved} onOpen={setOpen} flightFor={flightFor} />}
          {SHELVES.map((s) => <Shelf key={s.title} title={s.title} list={all.filter(s.pick)} onOpen={setOpen} flightFor={flightFor} />)}
        </>
      ) : (
        <Trips view={view} list={[...saved, ...all.filter((t) => !isSaved(t)).sort((a, b) => Number(b.best.includes(MONTH)) - Number(a.best.includes(MONTH)))]} onOpen={setOpen} {...detail} />
      )}

      {(busy || say || asking) && (
        <div className={`ex-ai${asking ? ' ask' : ''}`} role="status" aria-live="polite">
          {busy ? (
            <p className="ex-ai-busy"><span className="dots" aria-hidden="true"><i /><i /><i /></span>{asking ? 'Thinking…' : 'Finding trips…'}</p>
          ) : (
            <>
              <p>{asking || say}</p>
              {asking && choices.length > 0 && (
                <div className="ex-ai-choices">{choices.map((c) => <button key={c} onClick={() => submit(c)}>{c}</button>)}</div>
              )}
              <button className="ex-ai-x" aria-label="Close" onClick={() => { if (asking) clear(); else setSay(''); }}><IconClose /></button>
            </>
          )}
        </div>
      )}

      {open && (
        <Sheet title={open.title} onClose={() => setOpen(null)}>
          <div className="ex-pics">{picturesOf(open).map((n) => <Picture key={n} name={n} country={open.country} alt="" />)}</div>
          <TripDetail trip={open} {...detail} />
        </Sheet>
      )}
      {picking && <ViewPicker view={view} sample={all || []} onPick={pickView} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** The one search bar. Its hint rolls through things to try; it grows to two lines for a longer message. */
function SearchBar({ text, setText, onSubmit, busy, answering, friend, home }: {
  text: string; setText: (t: string) => void; onSubmit: () => void; busy: boolean; answering: boolean; friend?: string; home?: string;
}) {
  const hints = useMemo(() => [
    'Barcelona',
    `A warm place in ${MONTHS[(MONTH + 1) % 12]} ${home ? '5 hours away' : 'with a short flight'}`,
    'Cheap mountain destination',
    `Place to meet ${friend || 'a friend'} in July`,
    'Thailand',
    'Skiing in February',
    'A long weekend of food',
  ], [friend, home]);
  const [at, setAt] = useState(0);
  const [focus, setFocus] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus || text || answering) return;
    const t = setInterval(() => setAt((n) => (n + 1) % hints.length), 2800);
    return () => clearInterval(t);
  }, [focus, text, answering, hints.length]);
  useEffect(() => {      // two lines at most, then it scrolls
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 52)}px`;
  }, [text]);
  return (
    <form className={`ex-bar${answering ? ' answering' : ''}`} role="search" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label htmlFor="ex-q" className="sr">{answering ? 'Your answer' : 'Search for a trip'}</label>
      <div className="ex-bar-in">
        <textarea id="ex-q" ref={box} rows={1} value={text} enterKeyHint={answering ? 'send' : 'search'} autoComplete="off"
          onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit(); } }} />
        {!text && (
          answering ? <span className="ex-hint static" aria-hidden="true">Type your answer…</span> : (
            <span className="ex-hints" aria-hidden="true">
              <span key={at} className="ex-hint in">{hints[at]}</span>
              <span key={`o${at}`} className="ex-hint out">{hints[(at - 1 + hints.length) % hints.length]}</span>
            </span>
          )
        )}
      </div>
      <button type="submit" aria-label={answering ? 'Send' : 'Search'} disabled={!text.trim() || busy}><IconUp /></button>
    </form>
  );
}

type Detail = { home?: string; flightFor: (t: ExploreTrip) => number | null; isSaved: (t: ExploreTrip) => boolean; toggle: (t: ExploreTrip) => void; plan: (t: ExploreTrip) => void };

/** Trips in the chosen view: a grid of cards (from the shelves view), cards to swipe through, or a list. */
function Trips({ view, list, onOpen, ...detail }: { view: View; list: ExploreTrip[]; onOpen: (t: ExploreTrip) => void } & Detail) {
  if (view === 'cards') return <div className="it-deck ex-deck">{list.map((t) => <DeckCard key={t.id} trip={t} {...detail} />)}</div>;
  if (view === 'list') return <div className="ex-rows">{list.map((t) => <Row key={t.id} trip={t} {...detail} />)}</div>;
  return <div className="ex-grid">{list.map((t) => <Card key={t.id} trip={t} onOpen={onOpen} flight={detail.flightFor(t)} />)}</div>;
}

function Shelf({ title, list, onOpen, flightFor }: { title: string; list: ExploreTrip[]; onOpen: (t: ExploreTrip) => void; flightFor: (t: ExploreTrip) => number | null }) {
  if (!list.length) return null;
  return (
    <section className="ex-sec">
      <h2 className="ex-h">{title}</h2>
      <div className="ex-rail">{list.map((t) => <Card key={t.id} trip={t} onOpen={onOpen} flight={flightFor(t)} />)}</div>
    </section>
  );
}

function Card({ trip, onOpen, flight }: { trip: ExploreTrip; onOpen: (t: ExploreTrip) => void; flight: number | null }) {
  return (
    <button className="ex-card" onClick={() => onOpen(trip)}>
      <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
      {flight != null && <span className="ex-price">✈ {euros(flight)}</span>}
      <span className="ex-card-txt">
        <small>{trip.country} · {trip.days} days</small>
        <b>{trip.title}</b>
      </span>
    </button>
  );
}

/** A trip as a full card to swipe through, like an idea trip's destinations: the picture first, then scroll for everything else. */
function DeckCard({ trip, ...detail }: { trip: ExploreTrip } & Detail) {
  const scroller = useRef<HTMLDivElement>(null);
  const names = picturesOf(trip);
  const [shown, setShown] = useState(0);
  return (
    <article className="it-card" aria-label={trip.title}>
      <Picture key={names[shown]} name={names[shown]} also={[trip.country]} country={trip.country} alt="" className="it-bg" />
      <div className="it-scroll" ref={scroller}>
        <div className="it-cover" onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          const r = e.currentTarget.getBoundingClientRect();
          setShown((n) => (e.clientX < r.left + r.width / 3 ? (n - 1 + names.length) % names.length : (n + 1) % names.length));
        }}>
          {names.length > 1 && <span className="hero-dots it-dots" aria-hidden="true">{names.map((d, i) => <i key={d} className={i === shown ? 'on' : ''} />)}</span>}
          <button className={`ex-save${detail.isSaved(trip) ? ' on' : ''}`} aria-pressed={detail.isSaved(trip)} aria-label={detail.isSaved(trip) ? 'Saved' : 'Save'} onClick={() => detail.toggle(trip)}>
            <IconBookmark size={19} on={detail.isSaved(trip)} />
          </button>
          <span className="it-cover-txt">
            <span className="idea-country"><Flag country={trip.country} size={18} />{trip.country} · {trip.days} days</span>
            <b className="ex-deck-title">{trip.title}</b>
            <span className="ex-deck-route">{route(trip)}</span>
          </span>
          <button className="it-more" aria-label={`More about ${trip.title}`} onClick={() => scroller.current?.scrollTo({ top: scroller.current.clientHeight - 60, behavior: 'smooth' })}>
            <IconDown />
          </button>
        </div>
        <div className="it-content">
          <span className="handle" aria-hidden="true" />
          <TripDetail trip={trip} {...detail} />
        </div>
      </div>
    </article>
  );
}

/** A trip in the list: its picture on the left and the words on the right; it opens in place. */
function Row({ trip, ...detail }: { trip: ExploreTrip } & Detail) {
  const [open, setOpen] = useState(false);
  return (
    <article className={`ex-row${open ? ' open' : ''}`}>
      <button className="ex-row-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Picture name={picturesOf(trip)[0]} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />
        <span className="ex-row-txt">
          <small>{trip.country} · {trip.days} days · about {euros(trip.total_each)}</small>
          <b>{trip.title}</b>
          <span>{trip.summary}</span>
        </span>
        <span className="ex-row-chev" aria-hidden="true"><IconDown /></span>
      </button>
      {open && <div className="ex-row-body"><TripDetail trip={trip} {...detail} /></div>}
    </article>
  );
}

/** Everything about a trip: the numbers, the route on a map, what you'd do each day, and what to do next. */
function TripDetail({ trip, home, flightFor, isSaved, toggle, plan }: { trip: ExploreTrip } & Detail) {
  const flight = flightFor(trip);
  const pins: MapPin[] = trip.stops.filter((s) => s.lat != null && s.lon != null).map((s, i) => ({ key: `${s.name}-${i}`, lat: s.lat!, lon: s.lon!, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: trip.country }));
  return (
    <div className="ex-detail">
      <p className="ex-sum">{trip.summary}</p>
      <div className="kpi-grid">
        <div><small>How long</small><b>{trip.days} days</b><small>{trip.stops.length === 1 ? trip.stops[0].name : `${trip.stops.length} stops`}</small></div>
        <div><small>There, each</small><b>about {euros(trip.total_each)}</b><small>{trip.day_each ? `${euros(trip.day_each)} a day, without flights` : 'without flights'}</small></div>
        <div><small>Best time</small><b>{monthsLine(trip.best)}</b><small>{trip.best.includes(MONTH) ? `Good in ${MONTHS[MONTH - 1]}` : 'Usually'}</small></div>
        <div><small>Flights</small><b>{flight != null ? `from ${euros(flight)}` : '—'}</b><small>{home ? `Return from ${home}` : 'Add your city to see prices'}</small></div>
      </div>
      {pins.length > 0 && (
        <div className="ex-map"><TripMap center={pins[0]} pins={pins} line={pins.length > 1} numbers={pins.length > 1} labels={false} height={190} maxZoom={pins.length > 1 ? 9 : 6} gestures="cooperative" /></div>
      )}
      <h3 className="ex-sub">What you’d do</h3>
      <ol className="ex-plan">
        {trip.plan.map((p, i) => (
          <li key={i}>
            <span className="ex-days">{p.days.includes('–') ? 'Days' : 'Day'} {p.days}</span>
            <div><b>{p.place}</b><p>{p.text}</p></div>
          </li>
        ))}
      </ol>
      <div className="ex-actions">
        <button className="btn big" onClick={() => plan(trip)}>Plan this trip</button>
        <button className={`btn ghost big ex-save-btn${isSaved(trip) ? ' on' : ''}`} onClick={() => toggle(trip)}><IconBookmark size={18} on={isSaved(trip)} />{isSaved(trip) ? 'Saved' : 'Save for later'}</button>
      </div>
    </div>
  );
}

/** How to look at the trips, shown the way the vision board's layouts are. */
function ViewPicker({ view, sample, onPick, onClose }: { view: View; sample: ExploreTrip[]; onPick: (v: View) => void; onClose: () => void }) {
  const n = (i: number) => { const t = sample[i % Math.max(1, sample.length)]; return t ? picturesOf(t)[0] : 'Lisbon'; };
  const pic = (i: number) => <Picture name={n(i)} alt="" />;
  const opt = (v: View, title: string, line: string, demo: React.ReactNode) => (
    <button className={`lp ${view === v ? 'on' : ''}`} aria-pressed={view === v} onClick={() => onPick(v)}>
      <span className={`lp-demo ex-demo ${v}`} aria-hidden="true">{demo}</span>
      <b>{title}</b>
      <small>{line}</small>
    </button>
  );
  return (
    <Sheet title="How should trips look?" onClose={onClose}>
      <div className="lp-grid ex-lp">
        {opt('shelves', 'Shelves', 'Rows by kind of trip: beaches, cities, snow…', <>
          <span className="ex-demo-row">{pic(0)}{pic(1)}{pic(2)}</span><span className="ex-demo-row">{pic(3)}{pic(4)}{pic(5)}</span>
        </>)}
        {opt('cards', 'Cards', 'One big card at a time, like choosing a destination', <>
          <span className="ex-demo-card">{pic(6)}<IconBookmark size={10} /></span>
        </>)}
        {opt('list', 'List', 'Picture on the left, the trip on the right', <>
          {[7, 8, 9].map((i) => <span key={i} className="ex-demo-line">{pic(i)}<i /></span>)}
        </>)}
      </div>
    </Sheet>
  );
}
