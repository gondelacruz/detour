import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { IconCheck, IconClose, IconExpand, IconFilter, IconPlus, IconSpark, IconTrash } from '../components/Icons';
import { useLongPress } from '../lib/longPress';
import { AddToBoard } from './AddToBoard';
import { GroupCard, GroupPage } from './BoardGroup';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useAccount } from '../lib/account';
import { linkPreview, tripArrange } from '../lib/api';
import { daysOfTrip } from '../lib/applyPlan';
import { longDate } from '../lib/dates';
import { CATEGORIES } from '../lib/placeKinds';
import { dateOfDay } from '../lib/schedule';
import { Trip, updateTrip, useTrips } from '../lib/trips';
import { adviceRequest, bestDay, boardTags, boardThings, dayOfThing, filterThings, boardItems, onRoute, removeThings, Tag, Thing, thingOffDays, thingToDay } from '../lib/vision';
import { embedOf } from '../lib/embed';
import { DaySheet } from './Picks';
import { ThingPage } from './ThingPage';
import { TripContext } from './TripLayout';

// The trip's Vision board: everything saved for it, from links shared into the app (a TikTok, a reel, a pin, a page) and from
// Explore, each shown the way it was found: a shared post with its own cover, a place with its own photo (a restaurant from its
// Google Maps listing, a sight from Wikipedia). Tags filter them (food, attractions, a city, where they came from). The + on a card
// puts it on a day: picked by hand, or when the AI suggests.

const CAT_ONE = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.one])) as Record<string, string>;
const WHEN_WORD: Record<string, string> = { Breakfast: 'breakfast', Morning: 'morning', Lunch: 'lunch', Afternoon: 'afternoon', Dinner: 'dinner', Night: 'night' };
type Suggestion = { day: number; when: string; why: string; ai: boolean } | 'asking' | null;

export default function BoardTab() {
  const { trip } = useOutletContext<TripContext>();
  const all = useTrips();
  const toast = useToast();
  const [chosen, setChosen] = useState<Tag[]>([]);
  const [filtering, setFiltering] = useState(false);
  const [openKey, setOpenKey] = useState('');
  const [groupKey, setGroupKey] = useState('');
  const [addKey, setAddKey] = useState('');
  const [menuKey, setMenuKey] = useState('');
  const [dayFor, setDayFor] = useState<Thing | null>(null);
  // A link shared into Detour from another app (screens/ShareIn.tsx), or the + at the top
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState<string | null>(() => params.get('link'));
  useEffect(() => { if (params.get('link')) setParams({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const things = boardThings(trip, all);
  const tags = boardTags(trip, things);
  const live = chosen.filter((c) => tags.some((t) => t.group === c.group && t.id === c.id));
  const shown = filterThings(trip, things, live);
  const items = boardItems(shown);
  const groups = boardItems(things).flatMap((it) => ('group' in it ? [it.group] : []));
  const open = things.find((x) => x.key === openKey) || null;
  const group = groups.find((g) => g.key === groupKey) || null;
  const placing = things.find((x) => x.key === addKey) || null;
  const menuThing = things.find((x) => x.key === menuKey);
  const menuGroup = groups.find((g) => g.key === menuKey);
  const days = daysOfTrip(trip);
  const where = trip.destination?.name || trip.title;
  usePosts(trip);

  const toggle = (t: Tag) => setChosen((c) => (c.some((x) => x.group === t.group && x.id === t.id) ? c.filter((x) => !(x.group === t.group && x.id === t.id)) : [...c, t]));
  const put = (x: Thing, i: number, when?: string) => {
    updateTrip(trip.id, (t) => thingToDay(thingOffDays(t, x), x, i, when));
    toast(`${x.name} is on day ${i + 1}${when ? `, ${WHEN_WORD[when] || when.toLowerCase()}` : ''}`);
  };
  const plus = (x: Thing) => (days.length ? setAddKey(x.key) : toast('Pick the trip\'s dates first, so it has days'));
  const remove = (xs: Thing[], what: string) => {
    updateTrip(trip.id, (t) => removeThings(t, xs));
    setMenuKey(''); setOpenKey(''); setGroupKey('');
    toast(`${what} is off the board`);
  };

  return (
    <div className="vb3">
      <div className="vb3-bar">
        {things.length > 0 && (
          <button className={`vb3-filter${live.length ? ' on' : ''}`} onClick={() => setFiltering(true)}>
            <IconFilter size={15} />Filter{live.length > 0 && <small>{live.length}</small>}
          </button>
        )}
        <div className="vb3-chosen">
          {live.length ? live.map((t) => <button key={t.group + t.id} className="vb3-tag on" onClick={() => toggle(t)}>{t.label}<IconClose size={11} /></button>)
            : things.length > 0 && <span className="vb3-count">{things.length} saved · {things.filter((x) => dayOfThing(trip, x) >= 0).length} on your days</span>}
        </div>
        <button className="vb3-plus" aria-label="Add to the board" onClick={() => setAdding('')}><IconPlus size={18} /></button>
      </div>

      {!things.length ? <Empty trip={trip} where={where} onAdd={() => setAdding('')} /> : !items.length ? (
        <p className="small muted vb3-none">Nothing has all of those tags. <button className="link-btn" onClick={() => setChosen([])}>Clear the filter</button></p>
      ) : (
        <div className="vb3-grid">{items.map((it, i) => ('group' in it
          ? <GroupCard key={it.group.key} trip={trip} g={it.group} onOpen={() => setGroupKey(it.group.key)} onMenu={() => setMenuKey(it.group.key)} />
          : <PostCard key={it.thing.key} trip={trip} x={it.thing} tall={i % 4 === 0 || i % 4 === 3} onOpen={() => setOpenKey(it.thing.key)} onPlus={() => plus(it.thing)} onMenu={() => setMenuKey(it.thing.key)} />))}</div>
      )}

      {filtering && (
        <Sheet title="Filter" onClose={() => setFiltering(false)}>
          <div className="vb3-groups">
            <div className="vb3-tags">{tags.map((t) => {
              const on = live.some((c) => c.group === t.group && c.id === t.id);
              return <button key={t.group + t.id} className={`vb3-tag${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(t)}>{t.label}<small>{t.n}</small></button>;
            })}</div>
            <div className="vb3-sheet-foot">
              {live.length > 0 && <button className="link-btn" onClick={() => setChosen([])}>Clear</button>}
              <button className="btn" onClick={() => setFiltering(false)}>Show {shown.length}</button>
            </div>
          </div>
        </Sheet>
      )}
      {group && <GroupPage trip={trip} g={group} onClose={() => setGroupKey('')} onOpen={(x) => setOpenKey(x.key)} onPlus={plus} onMenu={() => setMenuKey(group.key)} />}
      {open && <ThingPage trip={trip} x={open} onClose={() => setOpenKey('')} onPlus={() => plus(open)} onHide={() => remove([open], open.name)} />}
      {placing && <AddSheet trip={trip} x={placing} onClose={() => setAddKey('')} onPickDay={() => { setDayFor(placing); setAddKey(''); }}
        onPut={(i, when) => { put(placing, i, when); setAddKey(''); }} />}
      {dayFor && <DaySheet trip={trip} title={`${dayFor.name}: which day?`} place={dayFor.city} onClose={() => setDayFor(null)}
        onPick={(i) => { put(dayFor, i); setDayFor(null); }} />}
      {(menuThing || menuGroup) && <ThingMenu title={menuThing ? menuThing.name : menuGroup!.title} many={menuGroup?.things.length}
        onClose={() => setMenuKey('')}
        onOpen={() => { setMenuKey(''); if (menuThing) setOpenKey(menuThing.key); else setGroupKey(menuGroup!.key); }}
        onPlus={menuThing ? () => { setMenuKey(''); plus(menuThing); } : undefined}
        onDelete={() => (menuThing ? remove([menuThing], menuThing.name) : remove(menuGroup!.things, menuGroup!.title))} />}
      {adding !== null && <AddToBoard trip={trip} shared={adding || undefined} onClose={() => setAdding(null)} />}
    </div>
  );
}

/** Held down on a card: open it, put it on a day, or take it off the board (asked once more first) */
function ThingMenu({ title, many, onClose, onOpen, onPlus, onDelete }: { title: string; many?: number; onClose: () => void; onOpen: () => void; onPlus?: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <Sheet title={sure ? `Delete ${title}?` : title} onClose={onClose}>
      {!sure ? (
        <div className="board-menu">
          <button onClick={onOpen}><IconExpand />Open</button>
          {onPlus && <button onClick={onPlus}><IconPlus />Add to a day</button>}
          <button className="danger" onClick={() => setSure(true)}><IconTrash />Delete</button>
        </div>
      ) : (
        <>
          <p className="muted" style={{ marginBottom: 16 }}>{many ? `All ${many} places in it come off the board.` : 'It comes off the board.'} Anything already on your days stays there.</p>
          <div className="ex-actions two">
            <button className="btn big" onClick={onClose}>Keep it</button>
            <button className="btn big danger" onClick={onDelete}>Delete</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

export const arrangeThing = (x: Thing) => ({ name: x.name.slice(0, 120), place: x.city.slice(0, 80), kind: x.kind.slice(0, 20), note: x.note.slice(0, 300) });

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
          updateTrip(trip.id, (t) => ({ ...t, places: (t.places || []).map((q) => (q.id === p.id ? { ...q, post: { image: got.image || undefined, video: got.video || undefined, author: got.author || undefined, caption: got.title || undefined, embed: got.embed || undefined, at: new Date().toISOString() } } : q)) }));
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
export function Who({ x }: { x: Thing }) {
  const s = x.source === 'explore' ? { mark: 'D', cls: 'explore' } : x.source === 'saved' ? { mark: '★', cls: 'saved' } : SOURCE_MARK[x.from] || { mark: '↗', cls: 'web' };
  // Who posted it: kept from the link, or in what it was saved with ("TikTok · @madridfood")
  const author = x.post?.author || (x.via?.split(' · ')[1] || '').trim();
  const name = x.source !== 'shared' ? x.from : author ? (x.from === 'TikTok' || x.from === 'Instagram' ? `@${author.replace(/^@/, '')}` : author) : x.from;
  return <span className="vb3-who"><i className={`vb3-mark-${s.cls}`}>{s.mark}</i><span>{name}</span></span>;
}

export function Corner({ trip, x, onPlus }: { trip: Trip; x: Thing; onPlus: () => void }) {
  const i = dayOfThing(trip, x);
  if (i >= 0) return <button className="vb3-corner on" aria-label={`${x.name} is on day ${i + 1}: move it`} onClick={(e) => { e.stopPropagation(); onPlus(); }}><IconCheck size={12} />Day {i + 1}</button>;
  return <button className="vb3-corner" aria-label={`Add ${x.name} to a day`} onClick={(e) => { e.stopPropagation(); onPlus(); }}><IconPlus size={18} /></button>;
}

function PostCard({ trip, x, tall, onOpen, onPlus, onMenu }: { trip: Trip; x: Thing; tall: boolean; onOpen: () => void; onPlus: () => void; onMenu: () => void }) {
  const press = useLongPress(onMenu);
  const cover = x.post?.image;
  const caption = x.post?.caption;
  const video = !!x.post?.video || (x.source === 'shared' && !!embedOf(x.link, x.post?.embed));
  return (
    <article className={`vb3-card${video || tall ? ' tall' : ''}${dayOfThing(trip, x) >= 0 ? ' placed' : ''}`} onClick={onOpen} {...press.handlers}>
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

function Empty({ trip, where, onAdd }: { trip: Trip; where: string; onAdd: () => void }) {
  return (
    <div className="vb3-empty">
      <b className="serif">Save things for {where}</b>
      <p>Share a TikTok, a reel, a pin or a place on Maps to Detour, or like trips on Explore: they land here, ready to put on your days.</p>
      <div className="vb3-empty-acts">
        <button className="btn" onClick={onAdd}><IconPlus size={14} />Add a link or a place</button>
        <Link className="btn line" to={`/explore?q=${encodeURIComponent(`Trips in ${where}`)}&for=${trip.id}`}>Explore {where}</Link>
      </div>
    </div>
  );
}
