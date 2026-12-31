import { MeButton } from '../components/MeButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DeckCard, NEXT_MONTH, TripCard, TripRow, TripSheet, useFares, useHidden, useLiked } from '../components/ExploreTrip';
import { useScreenAi } from '../components/AiBar';
import { str } from '../lib/screenAi';
import { IconClose, IconHeart, IconNext } from '../components/Icons';
import { Picture } from '../components/Picture';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { useAccount } from '../lib/account';
import { Link, useSearchParams } from 'react-router-dom';
import { setItinerariesFor, useItinerariesFor } from '../components/UseOnTrip';
import { ApiError, ExploreTrip, exploreSearch, exploreShelves, ExploreSpots, exploreSpots } from '../lib/api';
import { SpotResults } from '../components/ExploreSpots';
import { MONTHS } from '../lib/dates';
import { PullRing, usePullMore } from '../lib/pullMore';
import { useTrips } from '../lib/trips';

// Explore: trips to get going: shelves by kind of trip, from Detour's hand-written trips so they show at once, and
// one search bar that takes anything (a place, "safari in Africa", "a warm place in March 5 hours away"). A search the hand-written trips answer
// (a country, a kind of trip, a month) shows them; anything else is answered by Detour's AI. It answers with trips: a
// route, its nights, what it costs, and what you'd do each day once one is opened. When it needs to know more it asks at the bottom of the screen, and the bar takes the answer.
// Results show as a grid, big cards to swipe through or a list. A liked trip goes to the Board's Liked tab.

type View = 'grid' | 'cards' | 'list';
type Talk = { role: 'assistant' | 'user'; text: string };
const VIEW_KEY = 'detour.v2.explore.view';
/** Words of a search for places in a town (to eat, drink or see): if its places cannot be looked up, it says so rather than showing trips */
const FOOD_WORDS = /\b(restaurants?|restaurantes?|caf[eé]s?|coffee|cafeter[ií]as?|bars?|pubs?|tapas|pintxos|brunch|breakfast|lunch|dinner|food|eat|comer|cenar|pizza|sushi|ramen|seafood|marisquer[ií]as?|bakery|bakeries|cocktails?|ice cream|vegan|vegetarian|attractions?|things to do|what to do|what to see|places to visit|sights?|sightseeing|landmarks?|museums?|galleries|souks?|malls?|nightlife|theme parks?)\b/i;
const SHELVES: { key: string; title: string }[] = [
  { key: 'best', title: `At their best in ${MONTHS[NEXT_MONTH - 1]}` }, { key: 'beach', title: 'Beaches and islands' },
  { key: 'city', title: 'City breaks' }, { key: 'nature', title: 'Mountains and nature' },
  { key: 'food', title: 'For food lovers' }, { key: 'cheap', title: 'On a budget' },
];
let freshKept: ExploreTrip[] = [];
let shelvesKept: Record<string, ExploreTrip[]> | null = null;     // for this visit: back on Explore, the shelves are already there
// Each time Explore opens it shows different trips: the shelves are picked at random from more than they show, the trips not seen
// lately first, and the AI is asked for a different kind of trip each time, away from the ones already seen
const SEEN_KEY = 'detour.v2.explore.seen';
const seenBefore = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch { return []; } };
function remember(ids: string[]) {
  const all = [...seenBefore().filter((x) => !ids.includes(x)), ...ids].slice(-200);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(all)); } catch { /* fine */ }
}
function freshPicks(shelves: Record<string, ExploreTrip[]>): Record<string, ExploreTrip[]> {
  const seen = seenBefore();
  const used = new Set<string>();
  const out: Record<string, ExploreTrip[]> = {};
  for (const [k, list] of Object.entries(shelves)) {
    const shuffled = [...list].map((t) => ({ t, r: Math.random() + (seen.includes(t.id) ? 1 + seen.indexOf(t.id) / 1000 : 0) })).sort((a, b) => a.r - b.r).map((x) => x.t);
    // Different trips on each shelf where there are enough
    const pick = [...shuffled.filter((t) => !used.has(t.id)), ...shuffled.filter((t) => used.has(t.id))].slice(0, 8);
    pick.forEach((t) => used.add(t.id));
    out[k] = pick;
  }
  remember([...used]);
  return out;
}
const MOODS = ['islands and quiet beaches', 'food cities', 'mountains and hiking', 'road trips', 'off the beaten track places', 'cheap student cities',
  'old towns and history', 'nature and wildlife', 'nightlife and music', 'lakes and countryside', 'deserts and big landscapes', 'winter sun', 'long weekends by train'];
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
  const forTrip = useItinerariesFor();
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');          // what was searched
  const [talk, setTalk] = useState<Talk[]>([]);    // the questions asked about it, and the answers
  const [choices, setChoices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<ExploreTrip[] | null>(null);
  const [spots, setSpots] = useState<ExploreSpots | null>(null);    // places, when the search asks for them ("tapas in Madrid")
  const [spotsBusy, setSpotsBusy] = useState(false);
  const [spotsFailed, setSpotsFailed] = useState(false);   // a search for food whose places could not be looked up
  const [say, setSay] = useState('');
  const [open, setOpen] = useState<ExploreTrip | null>(null);
  const [shelves, setShelves] = useState<Record<string, ExploreTrip[] | null>>(() => shelvesKept || {});
  useEffect(() => {
    if (shelvesKept) return;
    exploreShelves(40).then((r) => { shelvesKept = freshPicks(r.shelves); setShelves(shelvesKept); })
      .catch(() => setShelves(Object.fromEntries(SHELVES.map((sh) => [sh.key, []]))));
  }, []);
  // A search handed over from elsewhere (Roam's "Find trips here")
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const q = params.get('q');
    if (!q) return;
    // From a trip's days: the itineraries found can be used on that trip
    setItinerariesFor(params.get('for') || '');
    setParams({}, { replace: true });
    setQuery(q.replace(/^Trips (in|around) /, '')); setFound(null); setTalk([]);
    search(q, []);
    if (!/^Trips (in|around) /.test(q)) findSpots(q);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const asking = talk.length > 0 && talk[talk.length - 1].role === 'assistant' ? talk[talk.length - 1].text : '';
  // The line introducing the trips goes after a few seconds, so it doesn't sit over them; questions and problems stay
  useEffect(() => {
    if (!say || !found?.length || busy) return;
    const t = setTimeout(() => setSay(''), 5000);
    return () => clearTimeout(t);
  }, [say, found, busy]);
  // More trips: pulled past the end of the list (or the last card)
  const [more, setMore] = useState<ExploreTrip[]>([]);       // found while browsing, after the shelves
  const [ahead, setAhead] = useState<ExploreTrip[]>([]);     // a fresh set, shown before the rest
  const { isHidden } = useHidden();
  const keep = (l: ExploreTrip[]) => l.filter((t) => !isHidden(t));
  const shelvesIn = Object.keys(shelves).length > 0;
  const shelfTrips = SHELVES.flatMap((sh) => shelves[sh.key] || []);
  const browsing = keep([...ahead, ...shelfTrips, ...more].filter((t, i, l) => l.findIndex((x) => x.id === t.id) === i));
  const foundKept = found ? keep(found) : null;
  const shown = query ? foundKept || [] : browsing;
  const deck = useRef<HTMLDivElement>(null);
  const fetchMore = async () => {
    try {
      const got = await exploreSearch({ text: query || 'Varied trip ideas around the world', origins: home ? [home] : [], friends, exclude: shown.map((t) => t.title).slice(-60) });
      return (got.trips || []).filter((t) => !shown.some((x) => x.id === t.id));
    } catch (err) {
      setSay(err instanceof ApiError ? err.message : 'Couldn’t find more just now. Try again in a moment.');
      return null;
    }
  };
  const loadMore = async () => {
    const got = await fetchMore();
    if (!got) return;
    if (!got.length) { setSay('No more trips for that just now.'); return; }
    if (query) setFound((f) => [...(f || []), ...got]); else setMore((m) => [...m, ...got]);
  };
  // Opening Explore: a fresh set written by the AI, besides the hand-written shelves (once a visit). First in line unless the cards
  // have already been swiped through
  const [fresh, setFresh] = useState<'' | 'asking' | 'done' | 'failed'>(freshKept.length > 0 ? 'done' : '');
  const [freshTry, setFreshTry] = useState(0);
  useEffect(() => {
    if (freshKept.length) { setAhead((a) => (a.length ? a : freshKept)); return; }
    if (fresh === 'asking' || fresh === 'done' || !shelvesIn) return;
    setFresh('asking');
    const moods = [...MOODS].sort(() => Math.random() - 0.5).slice(0, 2).join(' and ');
    const seenTitles = JSON.parse(localStorage.getItem('detour.v2.explore.seenTitles') || '[]') as string[];
    exploreSearch({ text: `Fresh trip ideas around the world for the next few months, mostly ${moods}, some well known and some less so`, origins: home ? [home] : [], friends, exclude: [...shelfTrips.map((t) => t.title), ...seenTitles].slice(-60) })
      .then((got) => {
        const list = (got.trips || []).filter((t) => !shelfTrips.some((x) => x.id === t.id));
        setFresh(list.length ? 'done' : 'failed');
        if (!list.length) return;
        try { localStorage.setItem('detour.v2.explore.seenTitles', JSON.stringify([...(JSON.parse(localStorage.getItem('detour.v2.explore.seenTitles') || '[]') as string[]), ...list.map((t) => t.title)].slice(-40))); } catch { /* fine */ }
        freshKept = list;
        if ((deck.current?.scrollLeft ?? 0) < 20) setAhead((a) => [...list, ...a]); else setMore((m) => [...m, ...list]);
      })
      .catch(() => setFresh('failed'));
  }, [shelvesIn, freshTry]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nothing on screen yet: a spinner while trips are on their way, and a way to try again if none came
  const waiting = !shelvesIn || fresh === 'asking' || fresh === '';
  const nothing = waiting
    ? <div className="ex-loading" role="status"><span className="spinner" aria-hidden="true" />Finding trips for you…</div>
    : <div className="ex-loading"><span>Couldn’t load trips just now.</span><button className="btn" onClick={() => setFreshTry((n) => n + 1)}>Try again</button></div>;
  const canPull = shown.length > 0 && !busy && !asking;
  const bottom = usePullMore('end-y', loadMore, { enabled: canPull && view !== 'cards' });
  const side = usePullMore('end-x', loadMore, { enabled: canPull && view === 'cards' });
  // Only past the last card asks for more: no pull-down on a card, so one ring, at the right
  const deckHandlers = side.handlers;
  // Past the last card the deck gives a little (and springs back when let go), with the ring filling at its edge
  const deckOf = (list: ExploreTrip[]) => (
    <div className="ex-deck-wrap">
      <div className="it-deck ex-deck" ref={deck} {...deckHandlers}
        style={{ transform: side.pull && !side.busy ? `translateX(${-Math.round(side.pull * 56)}px)` : undefined, transition: side.pull && !side.busy ? 'none' : 'transform .28s ease' }}>
        {list.map((t) => <DeckCard key={t.id} trip={t} {...detail} />)}
      </div>
      <div className={`ex-deck-side${side.pull || side.busy ? ' on' : ''}`}><PullRing pull={side.pull} busy={side.busy} /></div>
    </div>
  );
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
    findSpots(t);
  };
  // Places for a search that asks for them, alongside the trips; nothing shows for a search for trips
  function findSpots(q: string) {
    setSpots(null); setSpotsBusy(true); setSpotsFailed(false);
    exploreSpots(q).then((got) => setSpots(got.places ? got : null))
      .catch(() => { setSpots(null); setSpotsFailed(FOOD_WORDS.test(q)); })
      .finally(() => setSpotsBusy(false));
  }
  const clear = () => { setQuery(''); setTalk([]); setFound(null); setSay(''); setChoices([]); setSpots(null); setSpotsFailed(false); };
  const detail = { home, flightFor };
  const searching = !!query;

  const hidden = useHidden();
  const liked = useLiked();
  const onShow = (found || browsing).slice(0, 40);
  const byId = (v: unknown) => onShow.find((t) => t.id === v);
  useScreenAi({
    screen: 'explore', about: 'Explore: ready-made trip ideas to browse (shelves by theme, or what a search found); each can be opened, liked (it becomes an idea on the Board) or hidden.',
    state: () => ({ searched: query || undefined, said: say || undefined, trips: onShow.map((t) => ({ id: t.id, title: t.title, country: t.country, days: t.days, themes: t.themes.slice(0, 3), each_eur: t.total_each ?? undefined })) }),
    actions: {
      search_trips: { does: 'Searches for trip ideas with the person\'s words ("a cheap beach week in March", "cities for food lovers").', args: '{text}', run: (a) => { const t = str(a.text, 300); if (t) submit(t); } },
      clear_search: { does: 'Goes back from a search to the shelves.', args: '{}', run: () => clear() },
      open_idea: { does: 'Opens one of the trip ideas on show.', args: '{id}', run: (a) => { const t = byId(a.id); if (!t) return 'That trip is not on show.'; setOpen(t); } },
      like_idea: { does: 'Likes a trip idea: it is kept as an idea on the Board.', args: '{id}', run: (a) => { const t = byId(a.id); if (!t) return 'That trip is not on show.'; if (!liked.isLiked(t)) liked.toggle(t); } },
      hide_idea: { does: 'Takes a trip idea off Explore.', args: '{id}', run: (a) => { const t = byId(a.id); if (!t) return 'That trip is not on show.'; hidden.hide(t); } },
    },
  });

  const options: ViewOption<View>[] = [
    { id: 'grid', title: 'Grid', line: 'Two by two, pictures first', demo: <><span className="ex-demo-row"><Picture name="Santorini" alt="" /><Picture name="Kyoto" alt="" /></span><span className="ex-demo-row"><Picture name="Machu Picchu" alt="" /><Picture name="Zanzibar" alt="" /></span></> },
    { id: 'cards', title: 'Cards', line: 'One big card at a time, like choosing a destination', demo: <span className="ex-demo-card"><Picture name="Serengeti National Park" alt="" /><IconHeart /></span> },
    { id: 'list', title: 'List', line: 'Picture on the left, the trip on the right', demo: <>{['Petra', 'Bali', 'Lisbon'].map((n) => <span key={n} className="ex-demo-line"><Picture name={n} alt="" /><i /></span>)}</> },
  ];

  return (
    <div className={`screen scroll explore exv-${view}${searching ? ' searching' : ''}`} {...bottom.handlers}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Explore<ViewButton view={view} onClick={() => setPicking(true)} /></h1>
          <p>Find your next trip</p>
        </div>
        <MeButton />
      </div>

      <SearchBar text={text} setText={setText} onSubmit={submit} busy={busy} answering={!!asking} friend={friends[0]?.name?.split(' ')[0]} />

      {forTrip && (
        <div className="ex-for">
          <span>Itineraries for <b>{forTrip.title}</b><small>Open a trip, then use all its days or just one</small></span>
          <Link to={`/trip/${forTrip.id}/schedule`}>Back to trip</Link>
          <button aria-label="Stop using itineraries on this trip" onClick={() => setItinerariesFor('')}><IconClose /></button>
        </div>
      )}

      {searching ? (
        <>
          <div className="ex-query">
            <span>{busy || spotsBusy ? 'Looking for' : spots || spotsFailed ? 'Results for' : 'Trips for'} <b>“{query}”</b></span>
            <button onClick={clear}>Clear</button>
          </div>
          {/* A search for places ("coffee in Lisbon") shows only the places found, not trips as well */}
          {spots && <SpotResults found={spots} view={view} />}
          {spots ? null : spotsBusy ? (
            <div className="ex-loading" role="status"><span className="spinner" aria-hidden="true" />Looking…</div>
          ) : spotsFailed ? (
            <div className="ex-loading" role="status"><span>Couldn’t look up places for “{query}” just now.</span><button className="btn" onClick={() => findSpots(query)}>Try again</button></div>
          ) : foundKept && foundKept.length > 0 ? (
            view === 'cards' ? deckOf(foundKept)
              : view === 'list' ? <div className="ex-rows">{foundKept.map((t) => <TripRow key={t.id} trip={t} {...detail} />)}</div>
                : <div className="ex-grid">{foundKept.map((t) => <TripCard key={t.id} trip={t} onOpen={setOpen} flight={flightFor(t)} />)}</div>
          ) : busy ? (
            <div className="ex-loading" role="status"><span className="spinner" aria-hidden="true" />Finding trips…</div>
          ) : null}
        </>
      ) : !browsing.length ? nothing : view === 'grid' ? (
        <>
          {keep(ahead).length > 0 && <section className="ex-sec"><h2 className="ex-h">Fresh ideas</h2><div className="ex-grid">{keep(ahead).map((t) => <TripCard key={t.id} trip={t} onOpen={setOpen} flight={flightFor(t)} />)}</div></section>}
          {SHELVES.map((sh) => <Shelf key={sh.key} title={sh.title} list={shelves[sh.key] && keep(shelves[sh.key]!)} onOpen={setOpen} flightFor={flightFor} />)}
          {keep(more).length > 0 && <section className="ex-sec"><h2 className="ex-h">More trips</h2><div className="ex-grid">{keep(more).map((t) => <TripCard key={t.id} trip={t} onOpen={setOpen} flight={flightFor(t)} />)}</div></section>}
        </>
      ) : view === 'cards' ? deckOf(browsing)
        : <div className="ex-rows">{browsing.map((t) => <TripRow key={t.id} trip={t} {...detail} />)}</div>}
      {view !== 'cards' && canPull && <div className="ex-more-end"><PullRing pull={bottom.pull} busy={bottom.busy} /></div>}

      {!busy && (say || asking) && (
        <div className={`ex-ai${asking ? ' ask' : ''}`} role="status" aria-live="polite">
          <p>{asking || say}</p>
          {asking && choices.length > 0 && <div className="ex-ai-choices">{choices.map((c) => <button key={c} onClick={() => submit(c)}>{c}</button>)}</div>}
          <button className="ex-ai-x" aria-label="Close" onClick={() => { if (asking) clear(); else setSay(''); }}><IconClose /></button>
        </div>
      )}

      {open && <TripSheet trip={open} onClose={() => setOpen(null)} {...detail} />}
      {picking && <ViewPicker title="How should trips look?" view={view} options={options} onPick={pickView} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** A row of trips of one kind, written by the AI; grey cards while it writes them, nothing if it could not. */
function Shelf({ title, list, onOpen, flightFor }: { title: string; list: ExploreTrip[] | null | undefined; onOpen: (t: ExploreTrip) => void; flightFor: (t: ExploreTrip) => number | null }) {
  if (list && !list.length) return null;
  return (
    <section className="ex-sec">
      <h2 className="ex-h">{title}</h2>
      {list ? <div className="ex-rail">{list.map((t) => <TripCard key={t.id} trip={t} onOpen={onOpen} flight={flightFor(t)} />)}</div>
        : <div className="ex-skel" aria-hidden="true" style={{ paddingTop: 0 }}><i /><i /><i /></div>}
    </section>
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

