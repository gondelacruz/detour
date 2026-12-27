import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { IconCheck, IconClose, IconFilter, IconPlus, IconSpark } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useAccount } from '../lib/account';
import { linkPreview, tripArrange } from '../lib/api';
import { daysOfTrip } from '../lib/applyPlan';
import { longDate } from '../lib/dates';
import { CATEGORIES } from '../lib/placeKinds';
import { dateOfDay } from '../lib/schedule';
import { Trip, updateTrip, useTrips } from '../lib/trips';
import { adviceRequest, bestDay, boardTags, boardThings, dayOfThing, filterThings, hideThing, onRoute, Tag, TagGroup, Thing, thingOffDays, thingToDay } from '../lib/vision';
import { DaySheet } from './Picks';
import { TripContext } from './TripLayout';

// The trip's Vision board: everything saved for it, from links shared into the app (a TikTok, a reel, a pin, a page) and from
// Explore, each shown the way it was found: a shared post with its own cover, a place with its own photo (a restaurant from its
// Google Maps listing, a sight from Wikipedia). Tags filter them (food, attractions, a city, where they came from). The + on a card
// puts it on a day: picked by hand, or when the AI suggests.

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const GROUPS: [TagGroup, string][] = [['type', 'What'], ['where', 'Where'], ['from', 'From'], ['plan', 'Plan']];
const WHEN_WORD: Record<string, string> = { Breakfast: 'breakfast', Morning: 'morning', Lunch: 'lunch', Afternoon: 'afternoon', Dinner: 'dinner', Night: 'night' };
type Suggestion = { day: number; when: string; why: string; ai: boolean } | 'asking' | null;

export default function BoardTab() {
  const { trip } = useOutletContext<TripContext>();
  const all = useTrips();
  const toast = useToast();
  const [chosen, setChosen] = useState<Tag[]>([]);
  const [filtering, setFiltering] = useState(false);
  const [openKey, setOpenKey] = useState('');
  const [addKey, setAddKey] = useState('');
  const [dayFor, setDayFor] = useState<Thing | null>(null);
  const [fitting, setFitting] = useState(false);
  const things = boardThings(trip, all);
  const tags = boardTags(trip, things);
  const live = chosen.filter((c) => tags.some((t) => t.group === c.group && t.id === c.id));
  const shown = filterThings(trip, things, live);
  const open = things.find((x) => x.key === openKey) || null;
  const adding = things.find((x) => x.key === addKey) || null;
  const days = daysOfTrip(trip);
  const waiting = things.filter((x) => dayOfThing(trip, x) < 0);
  const where = trip.destination?.name || trip.title;
  usePosts(trip);

  const toggle = (t: Tag) => setChosen((c) => (c.some((x) => x.group === t.group && x.id === t.id) ? c.filter((x) => !(x.group === t.group && x.id === t.id)) : [...c, t]));
  const put = (x: Thing, i: number, when?: string) => {
    updateTrip(trip.id, (t) => thingToDay(thingOffDays(t, x), x, i, when));
    toast(`${x.name} is on day ${i + 1}${when ? `, ${WHEN_WORD[when] || when.toLowerCase()}` : ''}`);
  };
  const plus = (x: Thing) => (days.length ? setAddKey(x.key) : toast('Pick the trip\'s dates first, so it has days'));

  async function fitAll() {
    setFitting(true);
    try {
      const res = await tripArrange({ ...adviceRequest(trip, []), things: waiting.slice(0, 30).map(arrangeThing) });
      updateTrip(trip.id, (t) => res.placed.reduce((acc, p) => thingToDay(acc, waiting[p.n - 1], p.day - 1, p.when), t));
      toast(`${res.placed.length} of ${waiting.length} on your days${res.placed.length < waiting.length ? ' (the rest are not on your route)' : ''}`);
    } catch {
      updateTrip(trip.id, (t) => waiting.reduce((acc, x) => { const i = bestDay(acc, x); return i < 0 ? acc : thingToDay(acc, x, i); }, t));
      toast('The AI is busy: they went on the days in their city with the most room');
    } finally { setFitting(false); }
  }

  return (
    <div className="vb3">
      {things.length > 0 && (
        <div className="vb3-bar">
          <button className={`vb3-filter${live.length ? ' on' : ''}`} onClick={() => setFiltering(true)}>
            <IconFilter size={15} />Filter{live.length > 0 && <small>{live.length}</small>}
          </button>
          <div className="vb3-chosen">
            {live.length ? live.map((t) => <button key={t.group + t.id} className="vb3-tag on" onClick={() => toggle(t)}>{t.label}<IconClose size={11} /></button>)
              : <span className="vb3-count">{things.length} saved · {things.length - waiting.length} on your days</span>}
          </div>
          {waiting.length > 1 && days.length > 0 && (
            <button className="vb3-fit" disabled={fitting} onClick={fitAll} aria-label={`Let the AI fit all ${waiting.length} into your days`}><IconSpark size={13} />{fitting ? 'Fitting…' : `Fit ${waiting.length}`}</button>
          )}
        </div>
      )}

      {!things.length ? <Empty trip={trip} where={where} /> : !shown.length ? (
        <p className="small muted vb3-none">Nothing has all of those tags. <button className="link-btn" onClick={() => setChosen([])}>Clear the filter</button></p>
      ) : (
        <div className="vb3-grid">{shown.map((x, i) => <PostCard key={x.key} trip={trip} x={x} tall={i % 4 === 0 || i % 4 === 3} onOpen={() => setOpenKey(x.key)} onPlus={() => plus(x)} />)}</div>
      )}

      {filtering && (
        <Sheet title="Filter" onClose={() => setFiltering(false)}>
          <div className="vb3-groups">
            {GROUPS.map(([g, title]) => {
              const list = tags.filter((t) => t.group === g);
              if (!list.length) return null;
              return (
                <section key={g}>
                  <h3>{title}</h3>
                  <div className="vb3-tags">{list.map((t) => {
                    const on = live.some((c) => c.group === t.group && c.id === t.id);
                    return <button key={t.id} className={`vb3-tag${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(t)}>{t.label}<small>{t.n}</small></button>;
                  })}</div>
                </section>
              );
            })}
            <div className="vb3-sheet-foot">
              {live.length > 0 && <button className="link-btn" onClick={() => setChosen([])}>Clear</button>}
              <button className="btn" onClick={() => setFiltering(false)}>Show {shown.length}</button>
            </div>
          </div>
        </Sheet>
      )}
      {adding && <AddSheet trip={trip} x={adding} onClose={() => setAddKey('')} onPickDay={() => { setDayFor(adding); setAddKey(''); }}
        onPut={(i, when) => { put(adding, i, when); setAddKey(''); }} />}
      {dayFor && <DaySheet trip={trip} title={`${dayFor.name}: which day?`} place={dayFor.city} onClose={() => setDayFor(null)}
        onPick={(i) => { put(dayFor, i); setDayFor(null); }} />}
      {open && <ThingSheet trip={trip} x={open} onClose={() => setOpenKey('')} onPlus={() => { setOpenKey(''); plus(open); }}
        onHide={() => { updateTrip(trip.id, (t) => hideThing(t, open)); setOpenKey(''); toast(`${open.name} is off the board`); }} />}
    </div>
  );
}

const arrangeThing = (x: Thing) => ({ name: x.name.slice(0, 120), place: x.city.slice(0, 80), kind: x.kind.slice(0, 20), note: x.note.slice(0, 300) });

/** Shared links saved before their look was kept: read each once for its cover, its author and its caption */
function usePosts(trip: Trip) {
  const tried = useRef(new Set<string>());
  const todo = (trip.places || []).filter((p) => p.source === 'link' && p.link && !p.post && !tried.current.has(p.id));
  useEffect(() => {
    // Not cancelled when this list changes (it does as each is tried): what was read is kept even if the tab has closed
    (async () => {
      for (const p of todo.slice(0, 6)) {
        tried.current.add(p.id);
        try {
          const got = await linkPreview(p.link!);
          updateTrip(trip.id, (t) => ({ ...t, places: (t.places || []).map((q) => (q.id === p.id ? { ...q, post: { image: got.image || undefined, video: got.video || undefined, author: got.author || undefined, caption: got.title || undefined, at: new Date().toISOString() } } : q)) }));
        } catch { /* stays as a place picture */ }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todo.map((p) => p.id).join(',')]);
}

/** A shared post's cover stopped loading (TikTok's addresses expire): read the link again, once */
const refreshed = new Set<string>();
function refreshPost(trip: Trip, x: Thing) {
  if (!x.link || !x.placeId || refreshed.has(x.placeId)) return;
  refreshed.add(x.placeId);
  linkPreview(x.link, true).then((got) => updateTrip(trip.id, (t) => ({ ...t, places: (t.places || []).map((q) => (q.id === x.placeId ? { ...q, post: { ...(q.post || {}), image: got.image || undefined, at: new Date().toISOString() } } : q)) })))
    .catch(() => { /* the place picture is used */ });
}

const SOURCE_MARK: Record<string, { mark: string; cls: string }> = {
  TikTok: { mark: '♪', cls: 'tiktok' }, Instagram: { mark: '◎', cls: 'instagram' }, YouTube: { mark: '▶', cls: 'youtube' },
  Pinterest: { mark: 'P', cls: 'pinterest' }, 'Google Maps': { mark: '⌖', cls: 'maps' },
};
function Who({ x }: { x: Thing }) {
  const s = x.source === 'explore' ? { mark: 'D', cls: 'explore' } : SOURCE_MARK[x.from] || { mark: '↗', cls: 'web' };
  // Who posted it: kept from the link, or in what it was saved with ("TikTok · @madridfood")
  const author = x.post?.author || (x.via?.split(' · ')[1] || '').trim();
  const name = x.source === 'explore' ? x.from : author ? (x.from === 'TikTok' || x.from === 'Instagram' ? `@${author.replace(/^@/, '')}` : author) : x.from;
  return <span className="vb3-who"><i className={`vb3-mark-${s.cls}`}>{s.mark}</i><span>{name}</span></span>;
}

function Corner({ trip, x, onPlus }: { trip: Trip; x: Thing; onPlus: () => void }) {
  const i = dayOfThing(trip, x);
  if (i >= 0) return <button className="vb3-corner on" aria-label={`${x.name} is on day ${i + 1}: move it`} onClick={(e) => { e.stopPropagation(); onPlus(); }}><IconCheck size={12} />Day {i + 1}</button>;
  return <button className="vb3-corner" aria-label={`Add ${x.name} to a day`} onClick={(e) => { e.stopPropagation(); onPlus(); }}><IconPlus size={18} /></button>;
}

function PostCard({ trip, x, tall, onOpen, onPlus }: { trip: Trip; x: Thing; tall: boolean; onOpen: () => void; onPlus: () => void }) {
  const cover = x.post?.image;
  const caption = x.post?.caption;
  // An Instagram post without a cover (Instagram keeps its pictures from other apps): its caption is the card
  if (!cover && x.source === 'shared' && caption && /instagram/i.test(x.from)) {
    return (
      <article className={`vb3-card words${dayOfThing(trip, x) >= 0 ? ' placed' : ''}`} onClick={onOpen}>
        <Who x={x} /><Corner trip={trip} x={x} onPlus={onPlus} />
        <p className="vb3-quote">“{caption.replace(/^.*?on Instagram:\s*/i, '').replace(/^["“]|["”]$/g, '').slice(0, 140)}”</p>
        <span className="vb3-txt"><b>{x.name}</b><small>{[x.city, CAT_ONE[x.cat]].filter(Boolean).join(' · ')}</small></span>
      </article>
    );
  }
  const video = !!x.post?.video;
  return (
    <article className={`vb3-card${video || tall ? ' tall' : ''}${dayOfThing(trip, x) >= 0 ? ' placed' : ''}`} onClick={onOpen}>
      <Picture src={cover} name={x.name} country={x.city || trip.destination?.country} place={!!x.city} kind={x.kind} alt="" onBroken={() => refreshPost(trip, x)} />
      <Who x={x} /><Corner trip={trip} x={x} onPlus={onPlus} />
      {video && <span className="vb3-play" aria-hidden="true" />}
      <span className="vb3-txt">
        <b>{x.name}</b>
        <small>{caption && x.source === 'shared' ? `“${caption.slice(0, 70)}${caption.length > 70 ? '…' : ''}”` : [x.city, CAT_ONE[x.cat]].filter(Boolean).join(' · ')}</small>
        {!onRoute(trip, x) && <span className="vb3-off">{x.city} isn't on your route</span>}
      </span>
    </article>
  );
}

/** The +: put it on a day by hand, or where the AI suggests (asked as soon as this opens) */
function AddSheet({ trip, x, onClose, onPickDay, onPut }: { trip: Trip; x: Thing; onClose: () => void; onPickDay: () => void; onPut: (i: number, when?: string) => void }) {
  const account = useAccount();
  const on = dayOfThing(trip, x);
  const [s, setS] = useState<Suggestion>('asking');
  useEffect(() => {
    let live = true;
    tripArrange({ ...adviceRequest(trip, [], account.homeCity), things: [arrangeThing(x)] })
      .then((res) => { const p = res.placed[0]; if (live) setS(p ? { day: p.day - 1, when: p.when, why: p.why, ai: true } : fallback()); })
      .catch(() => { if (live) setS(fallback()); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x.key]);
  function fallback(): Suggestion {
    const i = bestDay(thingOffDays(trip, x), x);
    return i < 0 ? null : { day: i, when: '', why: `the day in ${daysOfTrip(trip)[i].stop || 'its city'} with the most room`, ai: false };
  }
  const days = daysOfTrip(trip);
  const dayLine = (i: number) => [`Day ${i + 1}`, dateOfDay(trip, i) && longDate(dateOfDay(trip, i)!), days[i]?.stop].filter(Boolean).join(' · ');
  return (
    <Sheet title={on >= 0 ? `${x.name} is on day ${on + 1}` : `Add ${x.name}`} onClose={onClose}>
      <div className="vb3-add">
        <div className={`vb3-suggest${s === 'asking' ? ' asking' : ''}`}>
          <span className="vb3-suggest-k"><IconSpark size={13} />{s && s !== 'asking' && !s.ai ? 'Suggested' : 'The AI suggests'}</span>
          {s === 'asking' ? <p>Finding the best day and time…</p> : !s ? <p>No day of this trip is in {x.city || 'its city'}.</p> : (
            <>
              <b>{dayLine(s.day)}{s.when ? `, ${WHEN_WORD[s.when] || s.when.toLowerCase()}` : ''}</b>
              {s.why && <p>{s.why.charAt(0).toUpperCase() + s.why.slice(1)}</p>}
              <button className="btn" disabled={s.day === on} onClick={() => onPut(s.day, s.when || undefined)}>{s.day === on ? 'It is there already' : 'Add it there'}</button>
            </>
          )}
        </div>
        <button className="vb3-manual" onClick={onPickDay}><IconPlus size={16} /><span><b>{on >= 0 ? 'Move it to another day' : 'Pick a day myself'}</b><small>{days.length} days · {[...new Set(days.map((d) => d.stop).filter(Boolean))].join(', ')}</small></span></button>
      </div>
    </Sheet>
  );
}

function ThingSheet({ trip, x, onClose, onHide, onPlus }: { trip: Trip; x: Thing; onClose: () => void; onHide: () => void; onPlus: () => void }) {
  const i = dayOfThing(trip, x);
  return (
    <Sheet title={x.name} onClose={onClose}>
      <div className="vb3-detail">
        <div className="vb3-detail-pic"><Picture src={x.post?.image} name={x.name} country={x.city || trip.destination?.country} place={!!x.city} kind={x.kind} alt="" /></div>
        <p className="small muted">{[x.city, CAT_ONE[x.cat], i >= 0 ? `on day ${i + 1}` : ''].filter(Boolean).join(' · ')}</p>
        {x.post?.caption && <p className="vb3-detail-quote">“{x.post.caption.slice(0, 300)}”</p>}
        {x.note && x.note !== x.post?.caption && <p>{x.note}</p>}
        <p className="small">
          {x.source === 'shared' ? <>Shared from {x.link ? <a href={x.link} target="_blank" rel="noopener noreferrer">{x.from}{x.post?.author ? `, ${x.post.author}` : ''}</a> : x.from}</>
            : x.ideaId ? <>From <Link to={`/trip/${x.ideaId}`}>“{x.from}”</Link> on Explore</> : <>From “{x.from}” on Explore</>}
        </p>
        <button className="btn" onClick={onPlus}><IconPlus size={14} />{i >= 0 ? 'Move to another day' : 'Add to a day'}</button>
        <button className="link-btn vb3-hide" onClick={onHide}>Take it off the board</button>
      </div>
    </Sheet>
  );
}

function Empty({ trip, where }: { trip: Trip; where: string }) {
  return (
    <div className="vb3-empty">
      <b className="serif">Save things for {where}</b>
      <p>Share a TikTok, a reel, a pin or a place on Maps to Detour, or like trips on Explore: they land here, ready to put on your days.</p>
      <Link className="btn" to={`/explore?q=${encodeURIComponent(`Trips in ${where}`)}&for=${trip.id}`}>Explore {where}</Link>
    </div>
  );
}
