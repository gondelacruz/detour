import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useOutletContext } from 'react-router-dom';
import { Flag } from '../components/Flag';
import { IconBack, IconHeart, IconMore, IconPlus, IconSend, IconSpark } from '../components/Icons';
import { IdeaStop, previewOf } from '../components/IdeaCard';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useAccount } from '../lib/account';
import { ApiError, cityInfo, PlaceHit, searchPlaces, trackedRoutes, trackRoute, TrackedRoute, tripIdeas } from '../lib/api';
import { withDestination } from '../lib/destination';
import { MONTHS_SHORT, rangeText } from '../lib/dates';
import { Facts, monthName, originsOf, tripMonth, useFacts } from '../lib/ideaFacts';
import { Block, BoardLayout, defaultBlocks, deleteTrip, Idea, Person, PlacePick, Trip, uid, updateTrip } from '../lib/trips';
import { Options, PickDates, TypePlace } from '../screens/AddTrip';
import { TripContext } from './TripLayout';
import { AVATARS, BoardEditor, newBlock, PeopleSheet, VisionBoard } from './VisionBoard';

// A trip with no place yet. The group weighs up a few places side by side, like profiles: each with its flights, weather, cost and
// visas, a rough plan, and a vision board of its own. The tabs: the places, flight trackers, the dates, and who is in (with budgets).

export const IDEA_TABS = [{ to: '', label: 'Destinations' }, { to: 'trackers', label: 'Trackers' }, { to: 'dates', label: 'Dates' }, { to: 'who', label: "Who's in" }];

const meOf = (t: Trip) => t.people.find((p) => p.me)?.id || 'me';
const pickOf = (t: Trip, place: string): PlacePick => t.picks?.[place] || { likes: [], comments: [] };
const setPick = (t: Trip, place: string, change: (p: PlacePick) => PlacePick): Trip => ({ ...t, picks: { ...(t.picks || {}), [place]: change(pickOf(t, place)) } });
const nameOf = (t: Trip, id: string) => { const p = t.people.find((x) => x.id === id); return !p ? 'Someone' : p.me ? 'You' : p.name; };
const listNames = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '');
const euros = (n?: number) => (n == null ? '—' : `€${Math.round(n).toLocaleString('en-GB')}`);
/** The places in the running: the ideas found when the trip was made, and any added since. */
const ideasOf = (t: Trip) => t.vibe?.ideas || [];
/** The smallest budget anyone has set, for flights and for the whole trip */
const budgetsOf = (t: Trip) => {
  const f = t.people.map((p) => p.budgetFlight).filter((n): n is number => !!n);
  const w = t.people.map((p) => p.budgetTrip).filter((n): n is number => !!n);
  return { flight: f.length ? Math.min(...f) : undefined, trip: w.length ? Math.min(...w) : undefined };
};
/** Who a place is over budget for: anyone whose flight or whole-trip budget it passes */
const overFor = (t: Trip, f?: Facts) => !f ? [] : t.people.filter((p) => {
  const fare = f.fares.find((x) => x.person.id === p.id)?.fare?.flight;
  const each = f.each != null && f.flightMax != null && fare != null ? f.each - f.flightMax + fare : f.each;
  return (p.budgetFlight && fare != null && fare > p.budgetFlight) || (p.budgetTrip && each != null && each > p.budgetTrip);
});

/** The top of an idea trip: its name and what is known (month, people, budget), then its four tabs. */
export function IdeaHeader({ trip }: { trip: Trip }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const b = budgetsOf(trip);
  const when = trip.dates ? rangeText(trip.dates.start, trip.dates.end) : monthName(trip) || 'No dates yet';
  const line = [when, trip.people.length === 1 ? 'just you' : `${trip.people.length} of you`, b.trip && `under ${euros(b.trip)} each`].filter(Boolean).join(' · ');
  return (
    <div className="it-top">
      <div className="idea-bar">
        <Link to="/board" className="round" aria-label="Back to your trips"><IconBack /></Link>
        <span className="idea-name"><h1>{trip.title}</h1><small>{line}</small></span>
        <button className="round" aria-label="Trip options" aria-expanded={menu} onClick={() => setMenu(!menu)}><IconMore /></button>
      </div>
      {menu && (
        <div className="card trip-menu" role="menu">
          <button role="menuitem" className="btn ghost" style={{ color: 'var(--red)' }} onClick={() => {
            if (!confirm(`Delete "${trip.title}"? This removes it from every device.`)) return;
            deleteTrip(trip.id); toast('Trip deleted'); navigate('/board');
          }}>Delete trip</button>
        </div>
      )}
      <nav className="idea-tabs" aria-label="Trip">
        {IDEA_TABS.map((t) => <NavLink key={t.label} end to={t.to ? `/trip/${trip.id}/${t.to}` : `/trip/${trip.id}`} className={({ isActive }) => (isActive ? 'active' : '')}>{t.label}</NavLink>)}
      </nav>
    </div>
  );
}

// ---- Destinations ----

export function IdeaDestinations() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const ideas = ideasOf(trip);
  const facts = useFacts(trip, ideas);
  const [at, setAt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const deck = useRef<HTMLDivElement>(null);
  const onScroll = () => {
    const el = deck.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>('.it-card');
    if (!card) return;
    setAt(Math.max(0, Math.min(ideas.length - 1, Math.round(el.scrollLeft / (card.offsetWidth + 12)))));
  };
  const addIdea = (idea: Idea) => {
    if (ideas.some((i) => i.place === idea.place)) { toast(`${idea.place} is already here`); return; }
    updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...ideasOf(t), idea] } }));
  };
  async function suggest() {
    setSuggesting(true);
    try {
      const vibe = trip.vibe;
      const said = vibe?.chat?.filter((m) => m.role === 'user').map((m) => ({ role: 'user' as const, text: m.text })) || [];
      const messages = said.length ? said : [{ role: 'user' as const, text: [trip.title, ...(vibe?.feelings || []), ...(vibe?.regions || [])].join('. ') }];
      const got = await tripIdeas({
        messages, ideas_now: true, start: trip.dates?.start, end: trip.dates?.end, people: trip.people.length,
        months: tripMonth(trip) ? [tripMonth(trip)!] : undefined, origins: originsOf(trip).map((o) => o.origin),
      });
      const known = new Set(ideas.map((i) => i.place));
      const fresh = (got.ideas || []).filter((i) => !known.has(i.place)).slice(0, 4);
      if (!fresh.length) { toast('No new places just now'); return; }
      updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...ideasOf(t), ...fresh] } }));
      toast(`${fresh.length} places added`);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not get ideas just now');
    } finally {
      setSuggesting(false);
    }
  }
  const current = ideas[Math.min(at, ideas.length - 1)];
  return (
    <div className="idea-page">
      {ideas.length ? (
        <div className="deck idea-deck" ref={deck} onScroll={onScroll}>
          {ideas.map((idea, i) => (
            <IdeaDeckCard key={idea.place} trip={trip} idea={idea} facts={facts[idea.place]} onOpen={() => {
              deck.current?.querySelectorAll('.it-card')[i]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
              setAt(i);
              setTimeout(() => document.getElementById('idea-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250);
            }} />
          ))}
          <div className="it-card idea-add">
            <button onClick={() => setAdding(true)}><IconPlus size={22} /><b>Add a place</b><small>One you have in mind</small></button>
            <button onClick={suggest} disabled={suggesting}><IconSpark /><b>{suggesting ? 'Finding some…' : 'Suggest places'}</b><small>From what you said you want</small></button>
          </div>
        </div>
      ) : (
        <div className="idea-empty">
          <b className="serif">Which places are you thinking of?</b>
          <p className="small muted">Add the ones in the running. Each gets its flights, weather, cost and a board, so you can pick together.</p>
          <div className="row" style={{ gap: 8, marginTop: 12, justifyContent: 'center' }}>
            <button className="btn" onClick={() => setAdding(true)}><IconPlus />Add a place</button>
            <button className="btn line" onClick={suggest} disabled={suggesting}><IconSpark />{suggesting ? 'Finding some…' : 'Suggest places'}</button>
          </div>
        </div>
      )}
      {ideas.length > 1 && <div className="idea-dots" aria-hidden="true">{ideas.map((i, n) => <i key={i.place} className={n === at ? 'on' : ''} />)}</div>}
      {current && <IdeaDetail key={current.place} trip={trip} idea={current} facts={facts[current.place]} />}
      {adding && (
        <Sheet title="Add a place" onClose={() => setAdding(false)}>
          <TypePlace onPick={(h) => { addIdea({ place: h.name, country: h.country, kind: h.kind, why: '', tags: [] }); setAdding(false); toast(`${h.name} added`); }} />
        </Sheet>
      )}
    </div>
  );
}

function LikedBy({ trip, place }: { trip: Trip; place: string }) {
  const likes = pickOf(trip, place).likes.filter((id) => id === 'me' || trip.people.some((p) => p.id === id));
  if (!likes.length) return <span className="idea-likes none">No likes yet</span>;
  const names = likes.map((id) => nameOf(trip, id));
  return (
    <span className="idea-likes">
      <span className="stack">{likes.slice(0, 3).map((id) => { const i = trip.people.findIndex((p) => p.id === id); return <span key={id} className="avatar" style={{ background: AVATARS[Math.max(0, i) % AVATARS.length] }}>{nameOf(trip, id)[0]}</span>; })}</span>
      {listNames(names)} like{names.length === 1 && names[0] !== 'You' ? 's' : ''} it
    </span>
  );
}

function IdeaDeckCard({ trip, idea, facts, onOpen }: { trip: Trip; idea: Idea; facts?: Facts; onOpen: () => void }) {
  const month = monthName(trip);
  return (
    <button className="trip-card it-card" onClick={onOpen} aria-label={`${idea.place}: see more`}>
      <Picture name={idea.place} country={idea.kind === 'city' ? idea.country : undefined} alt="" className="trip-card-pic" />
      <span className="idea-card-top"><LikedBy trip={trip} place={idea.place} /></span>
      <span className="trip-card-txt">
        <span className="idea-country"><Flag country={facts?.country || idea.country} size={18} />{idea.kind === 'city' ? facts?.country || idea.country : 'All around'}</span>
        <b>{idea.place}</b>
        <span className="idea-kpis">
          <span><small>Flights from</small><b>{facts ? euros(facts.flightFrom) : '…'}</b></span>
          <span><small>{month || 'Weather'}</small><b>{facts ? (facts.high != null ? `${facts.high}°` : '—') : '…'}</b></span>
          <span><small>Each</small><b>{facts ? (facts.each ? `~${euros(facts.each)}` : '—') : '…'}</b></span>
        </span>
      </span>
    </button>
  );
}

/** Below the cards: the place in the middle, in full. */
function IdeaDetail({ trip, idea, facts }: { trip: Trip; idea: Idea; facts?: Facts }) {
  const toast = useToast();
  const me = meOf(trip);
  const pick = pickOf(trip, idea.place);
  const liked = pick.likes.includes(me);
  const [stops, setStops] = useState<IdeaStop[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [talking, setTalking] = useState(false);
  const [going, setGoing] = useState('');
  const [country, setCountry] = useState<PlaceHit | null>(null);
  useEffect(() => { let live = true; previewOf(idea, trip.dates).then((s) => live && setStops(s)); return () => { live = false; }; }, [idea, trip.dates]);
  const highlights = (stops || []).flatMap((s) => s.highlights);
  // Its own board: the AI's first go (why it fits, what to do, pictures, cost, who) until anyone changes it
  const board = useMemo<Trip>(() => ({
    ...trip, destination: { name: idea.kind === 'city' ? idea.place : stops?.[0]?.name || idea.place, kind: idea.kind, country: facts?.country || idea.country },
    highlights, costs: facts?.costs, places: [], plan: stops && stops.length > 1 ? { option: 'B', label: '', stops: stops.map((s) => ({ name: s.name, nights: s.to - s.from + 1 })) } : undefined, schedule: undefined,
  }), [trip, idea, facts, stops]); // eslint-disable-line react-hooks/exhaustive-deps
  const aiBlocks: Block[] = useMemo(() => [
    ...(idea.why ? [{ ...newBlock('note'), id: 'ai-note', text: idea.why }] : []),
    { ...newBlock('highlights'), id: 'ai-hl', items: highlights.slice(0, 4) },
    { ...newBlock('photos'), id: 'ai-ph', style: 'rail' },
    ...(stops && stops.length > 1 ? [{ ...newBlock('route'), id: 'ai-rt', style: 'line' }] : []),
    { ...newBlock('budget'), id: 'ai-bd' }, { ...newBlock('people'), id: 'ai-pp' },
  ], [idea.why, stops]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocks = pick.blocks || aiBlocks;
  const layout = pick.layout || 'story';
  const save = (change: (p: PlacePick) => PlacePick) => updateTrip(trip.id, (t) => setPick(t, idea.place, change));
  const days = stops?.length ? stops[stops.length - 1].to : 0;
  // Like, comment and go: shown once the page is scrolled down to this place, not over its card
  const section = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = section.current, box = el?.closest('.trip-scroll');
    if (!el || !box) return;
    const check = () => setInView(el.getBoundingClientRect().top < box.getBoundingClientRect().top + box.clientHeight * 0.45);
    check();
    box.addEventListener('scroll', check, { passive: true });
    return () => box.removeEventListener('scroll', check);
  }, []);
  const likeCount = pick.likes.length;
  const over = overFor(trip, facts);

  async function goWith() {
    setGoing(idea.place);
    const hits = await searchPlaces(idea.place).catch(() => []);
    const hit = hits.find((h) => h.kind === idea.kind && h.country === idea.country) || hits.find((h) => h.name === idea.place);
    if (!hit) { setGoing(''); toast(`Couldn't find ${idea.place} just now`); return; }
    if (hit.kind === 'country') { setGoing(''); setCountry(hit); return; }
    const info = await cityInfo(hit.name).catch(() => null);
    setGoing('');
    updateTrip(trip.id, (t) => keepBoard(withDestination(t, hit, { city: info }), pickOf(t, idea.place)));
    toast(`${hit.name} it is`);
  }

  return (
    <section id="idea-detail" ref={section} className="idea-detail" aria-label={idea.place}>
      <div className="idea-detail-head">
        <h2>{idea.place}</h2>
        <span className="small muted">{likeCount ? `${likeCount} of ${trip.people.length} like it` : 'Nobody has liked it yet'}</span>
      </div>
      <div className="kpi-grid">
        <div><small>Flights from</small><b>{facts ? euros(facts.flightFrom) : '…'}</b><small>{facts?.fares.length ? facts.fares.map((f) => f.origin).join(', ') : 'Add where everyone flies from'}</small></div>
        <div><small>{facts?.month || 'Weather'}</small><b>{facts?.high != null ? `${facts.high}° · ${facts.weather}` : facts ? '—' : '…'}</b><small>{facts?.month ? 'a usual day' : 'Pick a month to see it'}</small></div>
        <div><small>A night, each</small><b>{facts?.nightEach != null ? `~${euros(facts.nightEach)}` : facts ? '—' : '…'}</b><small>{over.length ? `Over ${listNames(over.map((p) => (p.me ? 'your' : `${p.name}'s`)))} budget` : budgetsOf(trip).trip ? `Fits ${trip.people.length > 1 ? `all ${trip.people.length} budgets` : 'your budget'}` : facts?.each ? `~${euros(facts.each)} for the trip` : ''}</small></div>
        <div><small>Visa</small><b>{facts?.visa?.label || (facts ? '—' : '…')}</b><small>{facts?.visa?.who || 'Add passports in Who\'s in'}</small></div>
      </div>
      {idea.tags.length > 0 && <div className="it-tags">{idea.tags.map((t) => <span key={t}>{t}</span>)}</div>}

      {stops && stops.length > 0 && (
        <>
          <h3 className="idea-h">{days ? `${days} days, roughly` : 'Roughly'}</h3>
          <div className="idea-days">
            {stops.map((s) => (
              <div key={s.name}><b>{s.from === s.to ? `Day ${s.from}` : `Days ${s.from}–${s.to}`}</b><span>{stops.length > 1 ? `${s.name}: ` : ''}{s.highlights.slice(0, 3).join(', ') || 'Time to wander'}</span></div>
            ))}
          </div>
        </>
      )}

      <div className="vb-head" style={{ marginTop: 26 }}>
        <h3 className="idea-h" style={{ margin: 0 }}>Its vision board</h3>
        <span className="small muted">{pick.blocks ? 'Made by the group' : 'Made by AI'} · <button className="vb-link" style={{ margin: 0, color: 'var(--ink)' }} onClick={() => setEditing(true)}>Edit</button></span>
      </div>
      <VisionBoard trip={board} blocks={blocks} layout={layout} onEdit={() => setEditing(true)} />

      <button className="idea-remove" onClick={() => {
        if (!confirm(`Take ${idea.place} off the list?`)) return;
        updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: ideasOf(t).filter((i) => i.place !== idea.place) } }));
      }}>Take {idea.place} off the list</button>

      <div className={`idea-actions${inView ? ' show' : ''}`}>
        <button className={liked ? 'on' : ''} aria-pressed={liked} onClick={() => save((p) => ({ ...p, likes: liked ? p.likes.filter((x) => x !== me) : [...p.likes, me] }))}><IconHeart on={liked} />{liked ? 'Liked' : 'Like'}</button>
        <button onClick={() => setTalking(true)}>Comment{pick.comments.length ? ` · ${pick.comments.length}` : ''}</button>
        <button className="go" onClick={goWith} disabled={!!going}>{going ? 'One moment…' : `Go with ${idea.place}`}</button>
      </div>

      {editing && (
        <BoardEditor trip={board} blocks={blocks} layout={layout} onClose={() => setEditing(false)}
          onBlocks={(next) => save((p) => ({ ...p, blocks: next }))} onLayout={(l: BoardLayout) => save((p) => ({ ...p, blocks: p.blocks || blocks, layout: l }))} />
      )}
      {talking && <Comments trip={trip} place={idea.place} onClose={() => setTalking(false)} />}
      {country && (
        <div className="sheet-back" onClick={() => setCountry(null)}>
          <div className="sheet scroll" role="dialog" aria-label={`A ${country.name} trip`} onClick={(e) => e.stopPropagation()}>
            <Options hit={country} dates={trip.dates} onBuild={(option, info) => {
              updateTrip(trip.id, (t) => keepBoard(withDestination(t, country, { option, info }), pickOf(t, idea.place)));
              setCountry(null);
              toast(`${country.name} it is`);
            }} />
          </div>
        </div>
      )}
    </section>
  );
}

/** Going with a place: the board the group made for it becomes the trip's board, with the blocks a trip with a place has. */
function keepBoard(t: Trip, pick: PlacePick): Trip {
  if (!pick.blocks) return t;
  const has = new Set(pick.blocks.map((b) => b.type));
  const more = defaultBlocks(t).filter((b) => !has.has(b.type));
  return { ...t, board: { ...t.board, layout: pick.layout || t.board.layout, blocks: [...pick.blocks.map((b) => ({ ...b, id: uid() })), ...more] } };
}

function Comments({ trip, place, onClose }: { trip: Trip; place: string; onClose: () => void }) {
  const [text, setText] = useState('');
  const pick = pickOf(trip, place);
  const me = meOf(trip);
  return (
    <Sheet title={`About ${place}`} onClose={onClose}>
      {pick.comments.length ? (
        <ul className="idea-comments">
          {pick.comments.map((c) => <li key={c.id}><b>{nameOf(trip, c.who)}</b><span>{c.text}</span></li>)}
        </ul>
      ) : <p className="small muted" style={{ marginBottom: 12 }}>Nothing said yet. What do you think?</p>}
      <form className="ask-bar" onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        updateTrip(trip.id, (t) => setPick(t, place, (p) => ({ ...p, comments: [...p.comments, { id: uid(), who: me, text: text.trim(), at: new Date().toISOString() }] })));
        setText('');
      }}>
        <label className="sr" htmlFor="idea-comment">Your comment</label>
        <input id="idea-comment" placeholder="Say something" value={text} onChange={(e) => setText(e.target.value)} />
        <button aria-label="Send" disabled={!text.trim()}><IconSend /></button>
      </form>
    </Sheet>
  );
}

// ---- Trackers ----

export function IdeaTrackers() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const account = useAccount();
  const ideas = ideasOf(trip);
  const facts = useFacts(trip, ideas);
  const [tracked, setTracked] = useState<TrackedRoute[] | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState('');
  const load = () => trackedRoutes().then((r) => setTracked(r.routes)).catch((err) => { if (err instanceof ApiError && err.status === 401) setSignedOut(true); setTracked([]); });
  useEffect(() => { load(); }, []);
  const origins = originsOf(trip, account.homeCity);
  const m = tripMonth(trip);
  const monthKey = (() => {
    if (trip.dates) return trip.dates.start.slice(0, 7);
    if (!m) return '';
    const now = new Date();
    const year = m >= now.getMonth() + 1 ? now.getFullYear() : now.getFullYear() + 1;
    return `${year}-${String(m).padStart(2, '0')}`;
  })();
  const routeOf = (origin: string, dest?: string) => tracked?.find((r) => r.origin === origin && r.destination === dest && r.month === monthKey);
  const sorted = [...ideas].sort((a, b) => pickOf(trip, b.place).likes.length - pickOf(trip, a.place).likes.length);
  const cheapest = ideas.reduce<{ place: string; n: number } | null>((best, i) => { const n = facts[i.place]?.flightMax; return n != null && (!best || n < best.n) ? { place: i.place, n } : best; }, null);

  async function track(idea: Idea) {
    const f = facts[idea.place];
    if (!f?.city || !monthKey) return;
    setBusy(idea.place);
    try {
      for (const o of origins) {
        if (routeOf(o.origin, f.city)) continue;
        await trackRoute({ origin: o.origin, destination: f.city, month: monthKey, target_eur: o.person.budgetFlight });
      }
      toast(`Tracking flights to ${f.city}`);
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not start tracking just now');
    } finally {
      setBusy('');
    }
  }

  if (!ideas.length) return <div className="empty-board">Add places on Destinations, then follow their flight prices here.</div>;
  if (!origins.length) return <div className="empty-board"><b className="serif" style={{ fontSize: 18 }}>Where does everyone fly from?</b><p className="small muted" style={{ marginTop: 4 }}>Add home cities in <Link to={`/trip/${trip.id}/who`} style={{ color: 'var(--accent)', fontWeight: 600 }}>Who's in</Link> to see the flights.</p></div>;
  return (
    <div className="idea-page">
      <p className="small muted" style={{ marginBottom: 14 }}>
        Return flights {trip.dates ? `for ${rangeText(trip.dates.start, trip.dates.end)}` : m ? `in ${MONTHS_SHORT[m - 1]}` : ''} from each of your homes{signedOut ? '.' : ', checked every day once you track them.'}
        {signedOut && <> <a href="/#account" style={{ color: 'var(--accent)', fontWeight: 600 }}>Sign in</a> to track prices and get alerts.</>}
      </p>
      <div className="trk-list">
        {sorted.map((idea) => {
          const f = facts[idea.place];
          const target = budgetsOf(trip).flight;
          const any = f && origins.some((o) => routeOf(o.origin, f.city));
          return (
            <div key={idea.place} className="trk-card">
              <div className="trk-head">
                <Picture name={idea.place} country={idea.kind === 'city' ? idea.country : undefined} alt="" className="trk-pic" />
                <span className="trk-name"><b>{idea.place}</b><small>{f?.country || idea.country}{cheapest?.place === idea.place && ideas.length > 1 ? ' · cheapest for the group' : ''}{idea.kind === 'country' && f?.city ? ` · to ${f.city}` : ''}</small></span>
                {any ? <span className="trk-alert">{target ? `Alert under ${euros(target)}` : 'Tracking'}</span>
                  : <button className="trk-btn" disabled={signedOut || !f?.city || !monthKey || busy === idea.place} onClick={() => track(idea)}>{busy === idea.place ? '…' : 'Track'}</button>}
              </div>
              {(f?.fares || origins.map((o) => ({ ...o, fare: undefined }))).map(({ person, origin, fare }) => {
                const r = routeOf(origin, f?.city);
                const price = r?.latest?.price_eur ?? fare?.flight;
                const change = r?.change_week_eur;
                const i = trip.people.findIndex((p) => p.id === person.id);
                return (
                  <div key={person.id} className="trk-row">
                    <span className="avatar" style={{ background: AVATARS[Math.max(0, i) % AVATARS.length], width: 30, height: 30, fontSize: 12 }}>{person.name[0]?.toUpperCase()}</span>
                    <span className="trk-route"><b>{origin} → {f?.city || idea.place}</b><small>{person.me ? 'You' : person.name}</small></span>
                    <span className="trk-price"><b>{f ? euros(price) : '…'}</b>{change != null && change !== 0 && <small className={change < 0 ? 'down' : 'up'}>{change < 0 ? '−' : '+'}€{Math.abs(change)}</small>}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- Dates ----

export function IdeaDates() {
  const { trip } = useOutletContext<TripContext>();
  const [changing, setChanging] = useState(!trip.dates);
  const [range, setRange] = useState({ start: trip.dates?.start || '', end: trip.dates?.end || '' });
  const [flexible, setFlexible] = useState(trip.dates?.flexible ?? true);
  const limits = trip.dateLimits ? [...trip.dateLimits.limits, ...trip.dateLimits.months, trip.dateLimits.note].filter(Boolean) : [];
  return (
    <div className="idea-page">
      {trip.dates && !changing && (
        <div className="card" style={{ padding: 18 }}>
          <span className="small muted">The dates</span>
          <b className="serif" style={{ display: 'block', fontSize: 26, margin: '2px 0 6px' }}>{rangeText(trip.dates.start, trip.dates.end)}</b>
          <span className="small muted">{trip.dates.flexible ? 'A few days either way is fine' : 'Fixed'}</span>
          <div><button className="btn line" style={{ marginTop: 14 }} onClick={() => setChanging(true)}>Change the dates</button></div>
        </div>
      )}
      {limits.length > 0 && !trip.dates && <p className="small muted" style={{ marginBottom: 12 }}>So far: {limits.join(' · ')}</p>}
      {changing && (
        <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} onNext={() => {
          updateTrip(trip.id, (t) => ({ ...t, dates: { ...range, flexible }, dateLimits: undefined }));
          setChanging(false);
        }} />
      )}
    </div>
  );
}

// ---- Who's in ----

export function IdeaWho() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const ideas = ideasOf(trip);
  const facts = useFacts(trip, ideas);
  const [budgetOf, setBudgetOf] = useState<Person | null>(null);
  const [people, setPeople] = useState(false);
  const b = budgetsOf(trip);
  const known = ideas.filter((i) => facts[i.place]);
  const overs = known.map((i) => ({ place: i.place, who: overFor(trip, facts[i.place]) })).filter((x) => x.who.length);
  const fits = known.length - overs.length;
  async function remind(p: Person) {
    const text = `What's your budget for ${trip.title}? Flights, and the whole trip. Tell me and I'll add it to Detour.`;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast(`Message copied. Send it to ${p.name}.`); }
    } catch { /* closed the share sheet */ }
  }
  return (
    <div className="idea-page">
      <div className="who-sum">
        <small>What fits everyone so far</small>
        <b>{b.flight || b.trip ? [b.flight && `Flights to ${euros(b.flight)}`, b.trip && `trip to ${euros(b.trip)}`].filter(Boolean).join(' · ') : 'No budgets yet'}</b>
        {known.length > 0 && (b.flight || b.trip) ? (
          <span>{fits} of {known.length} place{known.length === 1 ? '' : 's'} fit{fits === 1 && known.length !== 1 ? 's' : ''}.{overs.slice(0, 2).map((o) => ` ${o.place} is over ${listNames(o.who.map((p) => (p.me ? 'your' : `${p.name}'s`)))} budget.`).join('')}</span>
        ) : <span>Each person sets what they can spend. Places over anyone's budget are flagged.</span>}
      </div>
      <div className="who-list">
        {trip.people.map((p, i) => (
          <div key={p.id} className="who-card">
            <div className="who-head">
              <span className="avatar" style={{ background: AVATARS[i % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{p.me && p.name !== 'You' ? `${p.name} (you)` : p.name}</b><small>{p.from || 'Home city to add'}</small></span>
            </div>
            {p.budgetFlight || p.budgetTrip || p.me ? (
              <div className="who-budgets">
                <button onClick={() => setBudgetOf(p)}><small>Flights up to</small><b>{p.budgetFlight ? euros(p.budgetFlight) : 'Set'}</b></button>
                <button onClick={() => setBudgetOf(p)}><small>Whole trip up to</small><b>{p.budgetTrip ? euros(p.budgetTrip) : 'Set'}</b></button>
              </div>
            ) : (
              <div className="who-none">
                <span className="small muted">No budget yet</span>
                <span className="row" style={{ gap: 6 }}>
                  <button className="chip" onClick={() => setBudgetOf(p)}>Add it</button>
                  <button className="chip on" onClick={() => remind(p)}>Remind {p.name}</button>
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
      <button className="vbe-add" onClick={() => setPeople(true)}><IconPlus />Add someone, or edit homes and passports</button>
      {people && <PeopleSheet trip={trip} onClose={() => setPeople(false)} />}
      {budgetOf && <BudgetSheet trip={trip} person={budgetOf} onClose={() => setBudgetOf(null)} />}
    </div>
  );
}

function BudgetSheet({ trip, person, onClose }: { trip: Trip; person: Person; onClose: () => void }) {
  const [flight, setFlight] = useState(person.budgetFlight ? String(person.budgetFlight) : '');
  const [whole, setWhole] = useState(person.budgetTrip ? String(person.budgetTrip) : '');
  const num = (s: string) => { const n = Math.round(Number(s.replace(/[^0-9.]/g, ''))); return n > 0 ? n : undefined; };
  return (
    <Sheet title={person.me ? 'Your budget' : `${person.name}'s budget`} onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        updateTrip(trip.id, (t) => ({ ...t, people: t.people.map((p) => (p.id === person.id ? { ...p, budgetFlight: num(flight), budgetTrip: num(whole) } : p)) }));
        onClose();
      }}>
        <label className="k" htmlFor="bf">Flights, return, up to (€)</label>
        <input id="bf" className="field" inputMode="numeric" value={flight} onChange={(e) => setFlight(e.target.value)} placeholder="150" style={{ margin: '6px 0 14px' }} />
        <label className="k" htmlFor="bw">The whole trip, flights included, up to (€)</label>
        <input id="bw" className="field" inputMode="numeric" value={whole} onChange={(e) => setWhole(e.target.value)} placeholder="600" style={{ margin: '6px 0 18px' }} />
        <button className="btn" style={{ width: '100%' }}>Save</button>
      </form>
    </Sheet>
  );
}
