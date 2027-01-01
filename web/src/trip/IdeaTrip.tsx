import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { Flag } from '../components/Flag';
import { IconDown, IconHeart, IconPlus, IconSend, IconSpark } from '../components/Icons';
import { IdeaStop, previewOf } from '../components/IdeaCard';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useAccount } from '../lib/account';
import { FlyIntoPick } from '../components/FlyIntoPick';
import { ApiError, cityInfo, PlaceHit, searchPlaces, trackedRoutes, trackRoute, TrackedRoute, tripIdeas } from '../lib/api';
import { routeOfIdea, withDestination, withRoute } from '../lib/destination';
import { MONTHS_SHORT, rangeText } from '../lib/dates';
import { Facts, monthName, originsOf, tripMonth, useFacts } from '../lib/ideaFacts';
import { useWhereIs } from '../lib/geo';
import { MapPin, TripMap } from '../components/TripMap';
import { Block, BoardLayout, defaultBlocks, Idea, Person, PlacePick, Trip, uid, updateTrip } from '../lib/trips';
import { Options, PickDates, TypePlace } from '../screens/AddTrip';
import { TripContext } from './TripLayout';
import { AVATARS, EditableBoard, newBlock, PeopleSheet } from './VisionBoard';

// A trip with no place yet. The group weighs up a few places side by side, like profiles: each with its flights, weather, cost and
// visas, a rough plan, and a vision board of its own. The tabs: the places, flight trackers, the dates, and who is in (with budgets).

export const IDEA_TABS = [{ to: '', label: 'Overview' }, { to: 'destinations', label: 'Destinations' }, { to: 'trackers', label: 'Trackers' }, { to: 'dates', label: 'Dates' }, { to: 'who', label: "Who's in" }];

/** The line under an idea trip's name: when, who, and the budget. */
export function ideaLine(trip: Trip): string {
  const b = budgetsOf(trip);
  const when = trip.dates ? rangeText(trip.dates.start, trip.dates.end) : monthName(trip) || 'No dates yet';
  return [when, trip.people.length === 1 ? 'Just you' : `${trip.people.length} of you`, b.trip && `under ${euros(b.trip)} each`].filter(Boolean).join(' · ');
}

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

// ---- Vision board ----

/** The idea trip's board: where the group could go (on a map, then side by side, most liked first: choices, not a route), when, the budget and who is
    in. Each part opens its tab. */
export function IdeaBoard() {
  const { trip } = useOutletContext<TripContext>();
  const ideas = [...ideasOf(trip)].sort((a, b) => pickOf(trip, b.place).likes.length - pickOf(trip, a.place).likes.length);
  const facts = useFacts(trip, ideas);
  const at = useWhereIs(ideas.map((i) => i.place));
  const b = budgetsOf(trip);
  const base = `/trip/${trip.id}`;
  const pins: MapPin[] = ideas.filter((i) => at[i.place]).map((i) => ({ key: i.place, ...at[i.place]!, label: i.place, sub: i.country, info: i.why, picture: i.place, country: i.kind === 'city' ? i.country : undefined }));
  const month = monthName(trip);
  const limits = trip.dateLimits ? [...trip.dateLimits.limits, trip.dateLimits.note].filter(Boolean) : [];
  return (
    <div className="ib">
      <section className="ib-where">
        <div className="vb-h"><h3>Where we could go</h3><Link to={`${base}/destinations`}>Compare</Link></div>
        {pins.length > 0 && <TripMap center={pins[0]} pins={pins} line={false} numbers={false} labels={false} height={230} maxZoom={6} />}
        {ideas.length ? (
          <div className="ib-places">
            {ideas.slice(0, 6).map((i) => {
              const f = facts[i.place];
              const likes = pickOf(trip, i.place).likes.length;
              return (
                <Link key={i.place} to={`${base}/destinations`} className="ib-place">
                  <span className="ib-place-pic">
                    <Picture name={i.place} country={i.kind === 'city' ? i.country : undefined} alt="" />
                    {likes > 0 && <span className="ib-likes"><IconHeart />{likes}</span>}
                    <span className="ib-place-txt"><small>{i.country}</small><b>{i.place}</b></span>
                  </span>
                  <span className="ib-place-meta">{[f?.weather, f?.each != null && `~${euros(f.each)} each`].filter(Boolean).join(' · ') || ' '}</span>
                </Link>
              );
            })}
          </div>
        ) : <Link to={`${base}/destinations`} className="empty-board" style={{ display: 'block' }}>No places yet. Add or get some ideas in Destinations.</Link>}
      </section>
      <div className="ib-pair">
        <Link to={`${base}/dates`} className="ib-tile">
          <span className="vb-k">When</span>
          <b>{trip.dates ? rangeText(trip.dates.start, trip.dates.end) : month ? `Some time in ${month}` : 'No dates yet'}</b>
          <small>{trip.dates ? `${Math.round((+new Date(trip.dates.end) - +new Date(trip.dates.start)) / 864e5)} nights` : limits.slice(0, 2).join(' · ') || 'Pick dates'}</small>
        </Link>
        <Link to={`${base}/who`} className="ib-tile">
          <span className="vb-k">Budget</span>
          <b>{b.trip ? `Under ${euros(b.trip)}` : b.flight ? `Flights under ${euros(b.flight)}` : 'No budget yet'}</b>
          <small>{b.trip || b.flight ? 'each, the lowest anyone set' : 'Set one in Who\'s in'}</small>
        </Link>
      </div>
      <Link to={`${base}/who`} className="ib-tile ib-who">
        <span className="vb-k">Who's in</span>
        <span className="ib-people">
          {trip.people.map((p, i) => <span key={p.id} className="avatar" style={{ background: AVATARS[i % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</span>)}
          <small>{trip.people.map((p) => (p.me ? 'You' : p.name)).join(', ')}{trip.peopleUnsure ? ' · maybe more' : ''}</small>
        </span>
      </Link>
    </div>
  );
}

// ---- Destinations ----

/** The places in the running, one big card each, side by side. A card is its picture and name; scrolled, the card itself
    scrolls to show the place in full, ending with Like, Comment and Go with it. */
export function IdeaDestinations() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const ideas = ideasOf(trip);
  const facts = useFacts(trip, ideas);
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const addIdea = (idea: Idea) => {
    if (ideas.some((i) => i.place === idea.place)) { toast(`${idea.place} is already here`); return; }
    updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...ideasOf(t), idea] } }));
  };
  return (
    <div className="idea-page">
      <div className="it-deck">
        {ideas.map((idea) => <IdeaCard key={idea.place} trip={trip} idea={idea} facts={facts[idea.place]} />)}
        <div className="it-card it-add">
          <button onClick={() => setAdding(true)}><IconPlus size={22} /><b>Add a place</b><small>One you have in mind</small></button>
          <button onClick={() => setSuggesting(true)}><IconSpark /><b>Suggest places</b><small>From what you said you want</small></button>
        </div>
      </div>
      {suggesting && <SuggestSheet trip={trip} known={ideas.map((i) => i.place)} onClose={() => setSuggesting(false)}
        onAdd={(list) => { updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...ideasOf(t), ...list] } })); setSuggesting(false); toast(`${list.length} place${list.length === 1 ? '' : 's'} added`); }} />}
      {adding && (
        <Sheet title="Add a place" onClose={() => setAdding(false)}>
          <TypePlace onPick={(h) => { addIdea({ place: h.name, country: h.country, kind: h.kind, why: '', tags: [] }); setAdding(false); toast(`${h.name} added`); }} />
        </Sheet>
      )}
    </div>
  );
}

/** Places Detour suggests for the trip, a dozen or so, to pick from: each with its picture, why it fits and its tags. */
function SuggestSheet({ trip, known, onAdd, onClose }: { trip: Trip; known: string[]; onAdd: (ideas: Idea[]) => void; onClose: () => void }) {
  const [found, setFound] = useState<Idea[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    const vibe = trip.vibe;
    const said = vibe?.chat?.filter((m) => m.role === 'user').map((m) => ({ role: 'user' as const, text: m.text })) || [];
    const base = said.length ? said : [{ role: 'user' as const, text: [trip.title, ...(vibe?.feelings || []), ...(vibe?.regions || [])].join('. ') }];
    const ask = (messages: typeof base) => tripIdeas({
      messages, ideas_now: true, start: trip.dates?.start, end: trip.dates?.end, people: trip.people.length,
      months: tripMonth(trip) ? [tripMonth(trip)!] : undefined, origins: originsOf(trip).map((o) => o.origin),
      exclude: [...seen], names: trip.people.filter((p) => !p.me).map((p) => p.name), occasion: trip.occasion,
    });
    const seen = new Set(known);
    const keep = (list: Idea[]) => list.filter((i) => !seen.has(i.place) && (seen.add(i.place), true));
    (async () => {
      try {
        const first = keep((await ask(base)).ideas || []);
        if (!live) return;
        setFound(first);
        // A second round for more to choose from, unlike the first
        const more = await ask([...base, { role: 'user', text: `More ideas, different from: ${[...seen].join(', ')}.` }]).catch(() => null);
        if (live && more) setFound((now) => [...now, ...keep(more.ideas || [])]);
      } catch (err) {
        if (live) setError(err instanceof ApiError ? err.message : 'Could not get ideas just now. Try again.');
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (p: string) => setPicked((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  return (
    <Sheet title="Places for this trip" onClose={onClose}>
      {!found.length && busy && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding places that fit…</p>}
      {error && <p className="small" role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      {!busy && !found.length && !error && <p className="small muted">No new places just now.</p>}
      <div className="sg-grid">
        {found.map((i) => (
          <button key={i.place} className={`sg-card${picked.has(i.place) ? ' on' : ''}`} aria-pressed={picked.has(i.place)} onClick={() => toggle(i.place)}>
            <Picture name={i.place} also={[i.country]} country={i.kind === 'city' ? i.country : undefined} alt="" />
            <span className="sg-tick" aria-hidden="true">{picked.has(i.place) ? '✓' : ''}</span>
            <span className="sg-txt"><small>{i.kind === 'city' ? i.country : 'All around'}</small><b>{i.place}</b>{i.why && <span>{i.why}</span>}</span>
          </button>
        ))}
      </div>
      {found.length > 0 && busy && <p className="small muted" style={{ textAlign: 'center', margin: '10px 0' }}>Finding a few more…</p>}
      {found.length > 0 && (
        <button className="btn big sg-add" disabled={!picked.size} onClick={() => onAdd(found.filter((i) => picked.has(i.place)))}>
          {picked.size ? `Add ${picked.size} place${picked.size === 1 ? '' : 's'}` : 'Pick the ones you like'}
        </button>
      )}
    </Sheet>
  );
}

function LikedBy({ trip, place }: { trip: Trip; place: string }) {
  const likes = pickOf(trip, place).likes.filter((id) => id === 'me' || trip.people.some((p) => p.id === id));
  if (!likes.length) return null;
  const names = likes.map((id) => nameOf(trip, id));
  return (
    <span className="idea-likes">
      <span className="stack">{likes.slice(0, 3).map((id) => { const i = trip.people.findIndex((p) => p.id === id); return <span key={id} className="avatar" style={{ background: AVATARS[Math.max(0, i) % AVATARS.length] }}>{nameOf(trip, id)[0]}</span>; })}</span>
      {listNames(names)} like{names.length === 1 && names[0] !== 'You' ? 's' : ''} it
    </span>
  );
}

/** One place in the running, in full: its picture, then (scrolled inside the card) its numbers, what to do, a rough plan and its
    own vision board, made by Detour first and the group's to change. */
function IdeaCard({ trip, idea, facts }: { trip: Trip; idea: Idea; facts?: Facts }) {
  const toast = useToast();
  const me = meOf(trip);
  const pick = pickOf(trip, idea.place);
  const liked = pick.likes.includes(me);
  const [stops, setStops] = useState<IdeaStop[] | null>(null);
  const [talking, setTalking] = useState(false);
  const [going, setGoing] = useState('');
  const [country, setCountry] = useState<PlaceHit | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { let live = true; previewOf(idea, trip.dates).then((s) => live && setStops(s)); return () => { live = false; }; }, [idea, trip.dates]);
  const highlights = (stops || []).flatMap((s) => s.highlights);
  const written = idea.route?.plan?.length ? idea.route.plan : idea.days || [];
  const where = idea.kind === 'city' ? idea.place : stops?.[0]?.name || idea.place;
  // Its own board: Detour's first go (why it fits, what to do, pictures, cost, who) until anyone changes it
  const board = useMemo<Trip>(() => ({
    ...trip, destination: { name: where, kind: idea.kind, country: facts?.country || idea.country },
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
  const over = overFor(trip, facts);
  const month = monthName(trip);
  // The card's picture: something to do there (a country's own page picture is often its flag), then the place
  const pictures = [...new Set([...highlights.slice(0, 5), where, idea.place])];
  const [shown, setShown] = useState(0);
  const deck = pictures.slice(0, 6);

  async function goWith() {
    setGoing(idea.place);
    // An Explore trip, or days written with the idea: that route and those days
    const route = routeOfIdea(idea);
    if (route) {
      const one = route.stops.length === 1;
      const hits = await searchPlaces(one ? route.stops[0].name : route.country).catch(() => []);
      const hit = hits.find((h) => h.kind === (one ? 'city' : 'country')) || null;
      setGoing('');
      updateTrip(trip.id, (t) => keepBoard(withRoute(t, route, hit), pickOf(t, idea.place)));
      toast(`${idea.place} it is`);
      return;
    }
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
    <article className="it-card" aria-label={idea.place}>
      <Picture key={deck[shown]} name={deck[shown] || where} also={[...pictures.filter((x) => x !== deck[shown]), idea.country]} country={idea.kind === 'city' ? idea.place : idea.country} alt="" className="it-bg" />
      <div className="it-scroll" ref={scroller}>
        <div className="it-cover" onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          const r = e.currentTarget.getBoundingClientRect();
          setShown((n) => (e.clientX < r.left + r.width / 3 ? (n - 1 + deck.length) % deck.length : (n + 1) % deck.length));
        }}>
          {deck.length > 1 && <span className="hero-dots it-dots" aria-hidden="true">{deck.map((d, i) => <i key={d} className={i === shown ? 'on' : ''} />)}</span>}
          <span className="it-cover-top"><LikedBy trip={trip} place={idea.place} /></span>
          <span className="it-cover-txt">
            <span className="idea-country"><Flag country={facts?.country || idea.country} size={18} />{idea.kind === 'city' ? facts?.country || idea.country : 'All around'}</span>
            <b>{idea.place}</b>
          </span>
          <button className="it-more" aria-label={`More about ${idea.place}`} onClick={() => scroller.current?.scrollTo({ top: scroller.current.clientHeight - 60, behavior: 'smooth' })}>
            <IconDown />
          </button>
        </div>
        <div className="it-content">
          <span className="handle" aria-hidden="true" />
          <div className="kpi-grid">
            <div><small>Flights from</small><b>{facts ? euros(facts.flightFrom) : '…'}</b><small>{facts?.fares.length ? facts.fares.map((f) => f.origin).join(', ') : 'Add where everyone flies from'}</small></div>
            <div><small>{month || 'Weather'}</small><b>{facts?.high != null ? `${facts.high}° · ${facts.weather}` : facts ? '—' : '…'}</b><small>{facts?.month ? 'a usual day' : 'Pick a month to see it'}</small></div>
            <div><small>Each, all in</small><b>{facts?.each ? `~${euros(facts.each)}` : facts ? '—' : '…'}</b><small>{over.length ? `Over ${listNames(over.map((p) => (p.me ? 'your' : `${p.name}'s`)))} budget` : budgetsOf(trip).trip ? `Fits ${trip.people.length > 1 ? `all ${trip.people.length} budgets` : 'your budget'}` : facts?.nightEach != null ? `~${euros(facts.nightEach)} a night` : ''}</small></div>
            <div><small>Visa</small><b>{facts?.visa?.label || (facts ? '—' : '…')}</b><small>{facts?.visa?.who || 'Add passports in Who\'s in'}</small></div>
          </div>
          {idea.tags.length > 0 && <div className="it-tags">{idea.tags.map((t) => <span key={t}>{t}</span>)}</div>}

          {highlights.length > 0 && (
            <>
              <h3 className="idea-h">Things to do</h3>
              <div className="it-things">
                {highlights.slice(0, 8).map((h) => <figure key={h}><Picture name={h} country={where} alt="" /><figcaption>{h}</figcaption></figure>)}
              </div>
            </>
          )}

          {written.length > 0 && (
            <>
              <h3 className="idea-h">Day by day</h3>
              <div className="idea-days">
                {written.map((d, i) => (
                  <div key={i}><b>{/[-–]/.test(d.days) ? `Days ${d.days.replace('-', '–')}` : `Day ${d.days}`}</b><span>{d.place && d.place !== idea.place ? `${d.place}: ` : ''}{d.text}</span></div>
                ))}
              </div>
            </>
          )}
          {!written.length && stops && stops.length > 0 && (
            <>
              <h3 className="idea-h">{days ? `${days} days, roughly` : 'Roughly'}</h3>
              <div className="idea-days">
                {stops.map((s) => (
                  <div key={s.name}><b>{s.from === s.to ? `Day ${s.from}` : `Days ${s.from}–${s.to}`}</b><span>{stops.length > 1 ? `${s.name}: ` : ''}{s.highlights.slice(0, 3).join(', ') || 'Time to wander'}</span></div>
                ))}
              </div>
            </>
          )}

          <div className="it-board">
            <EditableBoard trip={board} blocks={blocks} layout={layout} heading="Its vision board"
              note={<span className="small muted it-made">{pick.blocks ? 'By the group' : 'By Detour'}</span>}
              onBlocks={(next) => save((p) => ({ ...p, blocks: next }))} onLayout={(l: BoardLayout) => save((p) => ({ ...p, blocks: p.blocks || blocks, layout: l }))} />
          </div>

          <button className="idea-remove" onClick={() => {
            if (!confirm(`Take ${idea.place} off the list?`)) return;
            updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: ideasOf(t).filter((i) => i.place !== idea.place) } }));
          }}>Take {idea.place} off the list</button>

          <div className="it-actions">
            <button className={liked ? 'on' : ''} aria-pressed={liked} onClick={() => save((p) => ({ ...p, likes: liked ? p.likes.filter((x) => x !== me) : [...p.likes, me] }))}><IconHeart on={liked} />{liked ? 'Liked' : 'Like'}</button>
            <button onClick={() => setTalking(true)}>Comment{pick.comments.length ? ` · ${pick.comments.length}` : ''}</button>
            <button className="go" onClick={goWith} disabled={!!going}>{going ? 'One moment…' : `Go with ${idea.place}`}</button>
          </div>
        </div>
      </div>
      {talking && <Comments trip={trip} place={idea.place} onClose={() => setTalking(false)} />}
      {country && createPortal(
        <div className="sheet-back" onClick={(e) => { e.stopPropagation(); setCountry(null); }}>
          <div className="sheet scroll" role="dialog" aria-label={`A ${country.name} trip`} onClick={(e) => e.stopPropagation()}>
            <Options hit={country} dates={trip.dates} onBuild={(option, info) => {
              updateTrip(trip.id, (t) => keepBoard(withDestination(t, country, { option, info }), pickOf(t, idea.place)));
              setCountry(null);
              toast(`${country.name} it is`);
            }} />
          </div>
        </div>,
        document.body,
      )}
    </article>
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
  const navigate = useNavigate();
  const account = useAccount();
  // A trip with its place (an idea from Explore): the flights there
  const d = trip.destination;
  const ideas = ideasOf(trip).length || !d ? ideasOf(trip) : [{ place: d.name, country: d.country, kind: d.kind, why: '', tags: [] }];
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
    // Say what is missing rather than greying the button out
    if (signedOut) { toast('Sign in to track flights and get price alerts'); window.location.href = '/account'; return; }
    if (!monthKey) { toast('Pick a month or dates first, in Dates'); navigate(`/trip/${trip.id}/dates`); return; }
    if (!f) { toast('Still getting the flights for this place. Try again in a moment.'); return; }
    if (!f.city) { toast(`No airport found for ${idea.place} yet`); return; }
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
        {signedOut && <> <a href="/account" style={{ color: 'var(--accent)', fontWeight: 600 }}>Sign in</a> to track prices and get alerts.</>}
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
                <span className="trk-name"><b>{idea.place}</b><small>{f?.country || idea.country}{cheapest?.place === idea.place && ideas.length > 1 ? ' · cheapest for the group' : ''}</small></span>
                {any ? <span className="trk-alert">{target ? `Alert under ${euros(target)}` : 'Tracking'}</span>
                  : <button className="trk-btn" disabled={busy === idea.place} onClick={() => track(idea)}>{busy === idea.place ? '…' : 'Track'}</button>}
              </div>
              {idea.kind === 'country' && f?.flyInto && f.city && (
                <FlyIntoPick fly={f.flyInto} city={f.city} chosen={f.flyInto.chosen}
                  onPick={(c) => updateTrip(trip.id, (t) => ({ ...t, flyInto: { ...t.flyInto, [idea.place]: c } }))} />
              )}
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
  const [changing, setChanging] = useState(!trip.dates && !trip.explore);
  const inMind = trip.dateLimits?.months || [];
  const flipMonth = (m: string) => updateTrip(trip.id, (t) => {
    const months = inMind.includes(m) ? inMind.filter((x) => x !== m) : MONTHS_SHORT.filter((x) => x === m || inMind.includes(x));
    const limits = (t.dateLimits?.limits || []).filter((l) => l !== 'Only in certain months');
    return { ...t, dateLimits: { ...(t.dateLimits || { note: '' }), limits: months.length ? ['Only in certain months', ...limits] : limits, months } };
  });
  const [range, setRange] = useState({ start: trip.dates?.start || '', end: trip.dates?.end || '' });
  const [flexible, setFlexible] = useState(trip.dates?.flexible ?? false);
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
      {!trip.dates && trip.explore && (
        <div className="card" style={{ padding: 18, marginBottom: 14 }}>
          <b className="serif" style={{ fontSize: 22, display: 'block' }}>Roughly when?</b>
          <p className="small muted" style={{ margin: '2px 0 12px' }}>The months you have in mind{trip.explore.best.length ? ' (it is at its best in the ones it started with)' : ''}. Flights are followed for the first one.</p>
          <div className="idea-months">
            {MONTHS_SHORT.map((m, i) => <button key={m} className={`chip${inMind.includes(m) ? ' on' : ''}`} aria-pressed={inMind.includes(m)} onClick={() => flipMonth(m)}>{m}{trip.explore!.best.includes(i + 1) ? <small>best</small> : null}</button>)}
          </div>
          {!changing && <button className="btn line" style={{ marginTop: 14 }} onClick={() => setChanging(true)}>I have exact dates</button>}
        </div>
      )}
      {limits.length > 0 && !trip.dates && !trip.explore && <p className="small muted" style={{ marginBottom: 12 }}>So far: {limits.join(' · ')}</p>}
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
