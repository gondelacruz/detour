import { useEffect, useMemo, useRef, useState } from 'react';
import { DeckCard, NEXT_MONTH, TripCard, TripRow, TripSheet, useFares } from '../components/ExploreTrip';
import { IconClose, IconHeart, IconNext, IconUser } from '../components/Icons';
import { Picture } from '../components/Picture';
import { TripMap } from '../components/TripMap';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { useAccount } from '../lib/account';
import { ApiError, ExploreTrip, exploreSearch } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { useTrips } from '../lib/trips';

// Explore: the world map under one search bar. Tap a country or a city on the map, or type anything (a place, "safari in Africa",
// "a warm place in March 5 hours away"), and Detour's AI answers with trips: a route, its nights, what it costs, and what you'd do
// each day once one is opened. When it needs to know more it asks at the bottom of the screen, and the bar takes the answer.
// Results show as a grid, big cards to swipe through or a list. A liked trip goes to the Board's Liked tab.

type View = 'grid' | 'cards' | 'list';
type Talk = { role: 'assistant' | 'user'; text: string };
const VIEW_KEY = 'detour.v2.explore.view';
const savedView = (): View => { const v = localStorage.getItem(VIEW_KEY); return v === 'cards' || v === 'list' ? v : 'grid'; };

export default function Explore() {
  const account = useAccount();
  const trips = useTrips();
  // Where they leave from: their account's city, or else where they said they leave from on a trip
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const friends = useMemo(() => {
    const all = [...account.friends, ...trips.flatMap((t) => (t.people || []).filter((p) => !p.me).map((p) => ({ name: p.name, from: p.from })))];
    return all.filter((f, i) => f.name && all.findIndex((x) => x.name === f.name) === i).slice(0, 20);
  }, [account.friends, trips]);
  const flightFor = useFares(home);

  const [view, setView] = useState<View>(savedView);
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');          // what was searched
  const [talk, setTalk] = useState<Talk[]>([]);    // the questions asked about it, and the answers
  const [choices, setChoices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<ExploreTrip[] | null>(null);
  const [say, setSay] = useState('');
  const [open, setOpen] = useState<ExploreTrip | null>(null);
  const asking = talk.length > 0 && talk[talk.length - 1].role === 'assistant' ? talk[talk.length - 1].text : '';
  // The line introducing the trips goes after a few seconds, so it doesn't sit over them; questions and problems stay
  useEffect(() => {
    if (!say || !found?.length || busy) return;
    const t = setTimeout(() => setSay(''), 5000);
    return () => clearTimeout(t);
  }, [say, found, busy]);
  const pickView = (v: View) => { setView(v); setPicking(false); try { localStorage.setItem(VIEW_KEY, v); } catch { /* fine */ } };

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
      setFound((f) => f ?? []);
      setSay(err instanceof ApiError ? err.message : 'Couldn’t look just now. Try again in a moment.');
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
    setQuery(t); setFound(null); setTalk([]);
    search(t, []);
  };
  const clear = () => { setQuery(''); setTalk([]); setFound(null); setSay(''); setChoices([]); };
  const detail = { home, flightFor };
  const searching = !!query;

  const options: ViewOption<View>[] = [
    { id: 'grid', title: 'Grid', line: 'Two by two, pictures first', demo: <><span className="ex-demo-row"><Picture name="Santorini" alt="" /><Picture name="Kyoto" alt="" /></span><span className="ex-demo-row"><Picture name="Machu Picchu" alt="" /><Picture name="Zanzibar" alt="" /></span></> },
    { id: 'cards', title: 'Cards', line: 'One big card at a time, like choosing a destination', demo: <span className="ex-demo-card"><Picture name="Serengeti National Park" alt="" /><IconHeart /></span> },
    { id: 'list', title: 'List', line: 'Picture on the left, the trip on the right', demo: <>{['Petra', 'Bali', 'Lisbon'].map((n) => <span key={n} className="ex-demo-line"><Picture name={n} alt="" /><i /></span>)}</> },
  ];

  return (
    <div className={`screen scroll explore exv-${view}${searching ? ' searching' : ' ex-home'}`}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Explore<ViewButton view={view} onClick={() => setPicking(true)} /></h1>
          <p>Search, or tap anywhere on the map</p>
        </div>
        <a className="me" href="/#account/profile" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
          {account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : <IconUser />}
        </a>
      </div>

      <SearchBar text={text} setText={setText} onSubmit={submit} busy={busy} answering={!!asking} friend={friends[0]?.name?.split(' ')[0]} />

      {searching ? (
        <>
          <div className="ex-query">
            <span>{busy ? 'Looking for' : 'Trips for'} <b>“{query}”</b></span>
            <button onClick={clear}>Back to the map</button>
          </div>
          {found && found.length > 0 ? (
            view === 'cards' ? <div className="it-deck ex-deck">{found.map((t) => <DeckCard key={t.id} trip={t} {...detail} />)}</div>
              : view === 'list' ? <div className="ex-rows">{found.map((t) => <TripRow key={t.id} trip={t} {...detail} />)}</div>
                : <div className="ex-grid">{found.map((t) => <TripCard key={t.id} trip={t} onOpen={setOpen} flight={flightFor(t)} />)}</div>
          ) : busy || asking ? (
            <div className={`ex-skel ${view}`} aria-hidden="true"><i /><i /><i /><i /></div>
          ) : null}
        </>
      ) : (
        <div className="ex-world">
          <TripMap center={{ lat: 28, lon: 12 }} pins={[]} height={400} maxZoom={1.25} gestures="full" labels={false} padBottom={70}
            onPick={(p) => { setText(''); setQuery(p.name); setFound(null); setTalk([]); search(p.kind === 'country' ? `Trips in ${p.name}` : `Trips around ${p.name}`, []); }} />
        </div>
      )}

      {(busy || say || asking) && (
        <div className={`ex-ai${asking ? ' ask' : ''}`} role="status" aria-live="polite">
          {busy ? (
            <p className="ex-ai-busy"><span className="dots" aria-hidden="true"><i /><i /><i /></span>{asking ? 'Thinking…' : 'Finding trips…'}</p>
          ) : (
            <>
              <p>{asking || say}</p>
              {asking && choices.length > 0 && <div className="ex-ai-choices">{choices.map((c) => <button key={c} onClick={() => submit(c)}>{c}</button>)}</div>}
              <button className="ex-ai-x" aria-label="Close" onClick={() => { if (asking) clear(); else setSay(''); }}><IconClose /></button>
            </>
          )}
        </div>
      )}

      {open && <TripSheet trip={open} onClose={() => setOpen(null)} {...detail} />}
      {picking && <ViewPicker title="How should trips look?" view={view} options={options} onPick={pickView} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** The one search bar. Its hint rolls through things to try; it grows to two lines for a longer message. */
function SearchBar({ text, setText, onSubmit, busy, answering, friend }: {
  text: string; setText: (t: string) => void; onSubmit: () => void; busy: boolean; answering: boolean; friend?: string;
}) {
  const hints = useMemo(() => [
    'Barcelona',
    `A warm place in ${MONTHS[(NEXT_MONTH + 1) % 12]} 5 hours away`,
    'Cheap mountain destination',
    `Place to meet ${friend || 'a friend'} in July`,
    'Safari in Africa',
    'Thailand',
    'Skiing in February',
  ], [friend]);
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
        {!text && (answering ? <span className="ex-hint static" aria-hidden="true">Type your answer…</span> : (
          <span className="ex-hints" aria-hidden="true">
            <span key={at} className="ex-hint in">{hints[at]}</span>
            <span key={`o${at}`} className="ex-hint out">{hints[(at - 1 + hints.length) % hints.length]}</span>
          </span>
        ))}
      </div>
      <button type="submit" aria-label={answering ? 'Send' : 'Search'} disabled={!text.trim() || busy}><IconNext /></button>
    </form>
  );
}

