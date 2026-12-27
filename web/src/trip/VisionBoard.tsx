import { useEffect, useRef, useState } from 'react';
import { cityInfo, countryInfo } from '../lib/api';
import { Link } from 'react-router-dom';
import { IconCheck, IconNext, IconPencil, IconPlus } from '../components/Icons';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { MapPin, TripMap } from '../components/TripMap';
import { CityJourney, CountryJourney, FlightsJourney, SummaryJourney } from '../components/Journey';
import { DayStrip, Eat, eatsOf, Facts, Packing, packingList, Postcard, staysOf, Stay, usePlaceInfo, Weather } from './BoardBlocks';
import { daysBetween, longDate, MONTHS_SHORT, parse, todayIso } from '../lib/dates';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Block, BlockSize, BlockType, BoardLayout, daysOf, Person, Trip, uid, updateTrip } from '../lib/trips';

// The vision board: blocks the group picks, each in one of a few looks, on a white card or straight on the page, laid out as a
// story (read top to bottom) or a moodboard (tiles in two columns, with pictures of the place between them). Edit happens on the
// board itself: pick the layout first, then drag blocks by their handle, or tap the pencil to change a block's look and size.
// The same board serves a trip, and each place an idea trip is weighing up, so it takes the trip to draw from and hands changes back.

export const AVATARS = ['#1c1c1a', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];

export const BLOCK_NAMES: Record<BlockType, string> = {
  hero: 'Cover', days: 'The journey', countdown: 'Countdown', note: 'Group quote', highlights: 'Top things to do', places: 'Places we want',
  photos: 'Photos', route: 'The route', budget: 'Budget', people: "Who's going",
  postcard: 'Postcard', daystrip: 'Day by day', weather: 'The weather', eat: 'Where we eat', stay: 'Where we stay', facts: 'Good to know', packing: 'Packing list',
};

/** The looks each block offers. The first is the one it starts with. */
export const STYLES: Record<BlockType, { id: string; name: string }[]> = {
  hero: [],
  days: [{ id: 'map', name: 'Map' }, { id: 'summary', name: "What we're doing" }, { id: 'flights', name: 'Flights in' }],
  countdown: [{ id: 'big', name: 'Big number' }, { id: 'ring', name: 'Ring' }, { id: 'calendar', name: 'Calendar' }],
  note: [{ id: 'quote', name: 'Quote' }, { id: 'sticky', name: 'Sticky note' }],
  highlights: [{ id: 'numbered', name: 'Numbered list' }, { id: 'tiles', name: 'Picture tiles' }],
  places: [{ id: 'rail', name: 'Card rail' }, { id: 'list', name: 'List' }],
  photos: [{ id: 'collage', name: 'Collage' }, { id: 'rail', name: 'Strip' }, { id: 'single', name: 'One big picture' }],
  route: [{ id: 'map', name: 'Map' }, { id: 'line', name: 'Line' }],
  budget: [{ id: 'ring', name: 'Ring' }, { id: 'bars', name: 'Bars' }],
  people: [{ id: 'avatars', name: 'Avatars' }, { id: 'list', name: 'List' }],
  postcard: [{ id: 'postcard', name: 'Postcard' }, { id: 'polaroids', name: 'Polaroids' }],
  daystrip: [{ id: 'strip', name: 'Film strip' }, { id: 'grid', name: 'Grid' }],
  weather: [{ id: 'big', name: 'Then' }, { id: 'months', name: 'All year' }],
  eat: [{ id: 'tiles', name: 'Picture tiles' }, { id: 'list', name: 'List' }],
  stay: [{ id: 'card', name: 'Picture card' }],
  facts: [{ id: 'tiles', name: 'Tiles' }, { id: 'list', name: 'List' }],
  packing: [{ id: 'check', name: 'Checklist' }],
};
const SIZES: { id: BlockSize; name: string }[] = [{ id: 'half', name: 'Half' }, { id: 'full', name: 'Full width' }, { id: 'hero', name: 'Hero' }];
// The journey's old day-by-day looks became the short summary
const styleOf = (b: Block) => (b.type === 'days' && (b.style === 'film' || b.style === 'rail') ? 'summary' : STYLES[b.type].some((s) => s.id === b.style) ? b.style! : STYLES[b.type][0]?.id);
const shown = (blocks: Block[]) => blocks.filter((b) => b.type !== 'hero');

/** On a white card, or straight on the page. Unless the group chose, big words and pictures sit on the page in a story. */
export function onCard(b: Block, layout: BoardLayout) {
  if (b.bg) return b.bg === 'card';
  if (layout === 'mood' || b.size === 'half') return true;
  const s = styleOf(b);
  return !(b.type === 'countdown' || b.type === 'note' || b.type === 'photos' || b.type === 'days' || b.type === 'postcard' || b.type === 'daystrip'
    || b.type === 'stay' || (b.type === 'eat' && s === 'tiles') || (b.type === 'facts' && s === 'tiles') || (b.type === 'places' && s === 'rail') || (b.type === 'highlights' && s === 'tiles') || (b.type === 'route' && s === 'map'));
}

/** Whether a block has anything to show yet. Off the edit mode, one that has not is left off the board. */
/** The top things to do: the group's own list, else Detour's first go from the trip's highlights, places and plan. */
function topThings(b: Block, t: Trip): string[] {
  if (b.items?.length) return b.items;
  const plan = (t.schedule?.days || []).flatMap((d) => sortItems(d.items).filter((i) => !NOT_A_SPOT.has(i.kind)).map((i) => i.name));
  return [...new Set([...(t.highlights || []), ...(t.places || []).map((p) => p.name), ...plan])].slice(0, 3);
}

function hasContent(b: Block, t: Trip) {
  switch (b.type) {
    case 'countdown': return !!t.dates;
    case 'note': return !!b.text;
    case 'highlights': return !!topThings(b, t).length;
    case 'places': return !!t.places?.length;
    case 'photos': case 'days': return !!t.destination;
    case 'route': return (t.plan?.stops.length || 0) > 1;
    case 'budget': return !!t.destination;
    case 'postcard': case 'weather': case 'facts': return !!t.destination;
    case 'daystrip': return !!t.schedule?.days.length;
    case 'eat': return eatsOf(t).length > 0;
    case 'stay': return staysOf(t).length > 0;
    default: return true;
  }
}

/** A new block of a type, in its first look and the size that suits it. */
export function newBlock(type: BlockType): Block {
  const half = type === 'budget' || type === 'people' || type === 'weather' || type === 'facts';
  return { id: uid(), type, size: half ? 'half' : 'full', style: STYLES[type][0]?.id, items: type === 'highlights' || type === 'packing' ? [] : undefined, text: type === 'note' ? '' : undefined };
}

/** Names of things in a trip that make good pictures: the place, then what there is to do there. */
const pictureNames = (t: Trip) => [...new Set([t.destination?.name, ...(t.highlights || []), ...(t.places || []).map((p) => p.name)].filter(Boolean) as string[])];

// ---- The board, with its own edit mode ----

/** The board with its heading and Edit button: Edit asks for the layout, then the blocks can be moved and changed in place. */
export function EditableBoard({ trip, blocks, layout, onBlocks, onLayout, heading, note }: {
  trip: Trip; blocks: Block[]; layout: BoardLayout; onBlocks: (b: Block[]) => void; onLayout: (l: BoardLayout) => void; heading?: string; note?: React.ReactNode;
}) {
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState('');
  const [adding, setAdding] = useState(false);
  const current = blocks.find((b) => b.id === open);
  return (
    <>
      {(heading || note) && <div className="vb-head">{heading && <h2 className="h2">{heading}</h2>}{note}</div>}
      {editing && (
        <div className="vb-top">
          <button className="vb-edit" onClick={() => setPicking(true)}>Edit layout</button>
          <button className="vb-edit on" onClick={() => setEditing(false)}><IconCheck size={15} />Done</button>
        </div>
      )}
      <VisionBoard trip={trip} blocks={blocks} layout={layout} editing={editing} onBlocks={onBlocks} onOpen={setOpen} onEmpty={() => { setEditing(true); setAdding(true); }} />
      {editing && <button className="vbe-add" onClick={() => setAdding(true)}><IconPlus />Add a block</button>}
      {!editing && <div className="vb-foot"><button className="vb-edit" onClick={() => setPicking(true)}><IconPencil />Edit the board</button></div>}
      {picking && <LayoutPicker trip={trip} layout={layout} onClose={() => setPicking(false)} onPick={(l) => { onLayout(l); setPicking(false); setEditing(true); }} />}
      {current && (
        <BlockSheet trip={trip} block={current} layout={layout} onClose={() => setOpen('')}
          onChange={(patch) => onBlocks(blocks.map((b) => (b.id === current.id ? { ...b, ...patch } : b)))}
          onRemove={() => { onBlocks(blocks.filter((b) => b.id !== current.id)); setOpen(''); }} />
      )}
      {adding && (
        <Sheet title="Add a block" onClose={() => setAdding(false)}>
          <div className="vbe-types">
            {(Object.keys(BLOCK_NAMES) as BlockType[]).filter((t) => t !== 'hero').map((type) => (
              <button key={type} onClick={() => { const b = newBlock(type); onBlocks([...blocks, b]); setAdding(false); setOpen(b.id); }}>{BLOCK_NAMES[type]}</button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

export function VisionBoard({ trip, blocks, layout, editing = false, onBlocks, onOpen, onEmpty }: {
  trip: Trip; blocks: Block[]; layout: BoardLayout; editing?: boolean; onBlocks?: (b: Block[]) => void; onOpen?: (id: string) => void; onEmpty?: () => void;
}) {
  const list = shown(blocks).filter((b) => editing || hasContent(b, trip));
  const els = useRef<Record<string, HTMLDivElement | null>>({});
  const grab = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [dragging, setDragging] = useState('');
  if (!list.length) return <button className="empty-board" style={{ width: '100%', background: 'none' }} onClick={onEmpty}>The board is empty. Tap to add blocks.</button>;

  const all = shown(blocks);
  const moveTo = (id: string, to: number) => {
    if (!onBlocks) return;
    const others = all.filter((b) => b.id !== id);
    others.splice(Math.max(0, Math.min(others.length, to)), 0, all.find((b) => b.id === id)!);
    onBlocks([...blocks.filter((b) => b.type === 'hero'), ...others]);
  };
  // Dragging: the block follows the finger, and takes the place of the one it is pulled past the middle of
  const down = (e: React.PointerEvent, id: string) => {
    const el = els.current[id];
    if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    grab.current = { id, dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(id);
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    const el = g && els.current[g.id];
    if (!g || !el) return;
    const from = all.findIndex((b) => b.id === g.id);
    for (const [i, b] of all.entries()) {
      const o = els.current[b.id];
      if (b.id === g.id || !o) continue;
      const r = o.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const past = i > from ? (e.clientY > cy || (r.width < el.offsetWidth * 1.5 && e.clientX > cx)) : (e.clientY < cy || (r.width < el.offsetWidth * 1.5 && e.clientX < cx));
      if (past) moveTo(g.id, i);
      break;
    }
    el.style.transform = '';
    const nat = el.getBoundingClientRect();
    el.style.transform = `translate(${e.clientX - g.dx - nat.left}px, ${e.clientY - g.dy - nat.top}px)`;
    const box = el.closest('.trip-scroll, .it-scroll');
    if (box) {
      const b = box.getBoundingClientRect();
      if (e.clientY < b.top + 90) box.scrollBy(0, -14);
      else if (e.clientY > b.bottom - 140) box.scrollBy(0, 14);
    }
  };
  const up = () => {
    const g = grab.current;
    if (g && els.current[g.id]) els.current[g.id]!.style.transform = '';
    grab.current = null;
    setDragging('');
  };

  const tiles: React.ReactNode[] = [];
  list.forEach((b) => {
    tiles.push(
      <div key={b.id} ref={(el) => { els.current[b.id] = el; }} className={`vb-slot ${b.size}${editing ? ' editing' : ''}${dragging === b.id ? ' dragging' : ''}`}>
        {editing && (
          <div className="vb-tools">
            <button className="grip" aria-label={`Move ${BLOCK_NAMES[b.type]}: drag, or use the arrow keys`} onPointerDown={(e) => down(e, b.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
              onKeyDown={(e) => { const i = all.findIndex((x) => x.id === b.id); if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveTo(b.id, i - 1); } if (e.key === 'ArrowDown' && i < all.length - 1) { e.preventDefault(); moveTo(b.id, i + 1); } }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.7" /><circle cx="15" cy="6" r="1.7" /><circle cx="9" cy="12" r="1.7" /><circle cx="15" cy="12" r="1.7" /><circle cx="9" cy="18" r="1.7" /><circle cx="15" cy="18" r="1.7" /></svg>
            </button>
            <span className="vb-tname">{BLOCK_NAMES[b.type]}</span>
            <button className="pen" aria-label={`Change ${BLOCK_NAMES[b.type]}`} onClick={() => onOpen?.(b.id)}><IconPencil /></button>
          </div>
        )}
        {editing ? <div className="vb-in" onClick={() => onOpen?.(b.id)}><BlockFrame block={b} trip={trip} layout={layout} /></div> : <BlockFrame block={b} trip={trip} layout={layout} />}
      </div>,
    );
  });
  return <div className={`vb ${layout}${editing ? ' is-editing' : ''}`}>{tiles}</div>;
}

/** A block in its frame: a heading, then the block on a white card or open on the page. A hero countdown or quote sits on a photo. */
function BlockFrame({ block, trip, layout }: { block: Block; trip: Trip; layout: BoardLayout }) {
  const style = styleOf(block);
  const card = onCard(block, layout);
  const half = block.size === 'half';
  const big = block.type === 'countdown' || block.type === 'note' || block.type === 'postcard';
  const ownHead = block.type === 'days' && !half && !!trip.destination;
  const cls = `vb-blk t-${block.type} s-${style}${card ? ' carded' : ''}`;
  const body = hasContent(block, trip) ? <BlockBody block={block} trip={trip} compact={half} /> : <p className="empty-block">{EMPTY[block.type]}</p>;
  const link = block.type === 'places' && trip.places?.length && !half ? <Link to={`/trip/${trip.id}/places`}>See all</Link>
    : block.type === 'eat' && !half ? <Link to={`/trip/${trip.id}/places`}>Places</Link>
    : block.type === 'stay' && !half ? <Link to={`/trip/${trip.id}/bookings`}>Bookings</Link>
    : block.type === 'days' && trip.destination && !half ? <Link to={`/trip/${trip.id}/schedule`}>The days</Link> : null;
  if (block.size === 'hero' && big && block.type !== 'postcard' && trip.destination) {
    return (
      <section className={`${cls} vb-photo`} aria-label={BLOCK_NAMES[block.type]}>
        <Picture name={pictureNames(trip)[1] || trip.destination.name} country={trip.destination.country} className="vb-photo-pic" alt="" />
        <div className="vb-photo-in">{body}</div>
      </section>
    );
  }
  const title = big || ownHead ? null : half || (card && layout === 'mood') ? <span className="vb-k">{BLOCK_NAMES[block.type]}</span> : <div className="vb-h"><h3>{BLOCK_NAMES[block.type]}</h3>{link}</div>;
  if (card && (half || layout === 'mood')) return <section className={`${cls} vb-tile`} aria-label={BLOCK_NAMES[block.type]}>{title}<div className="vb-tile-body">{body}</div></section>;
  return <section className={cls} aria-label={BLOCK_NAMES[block.type]}>{title}{card ? <div className="vb-card">{body}</div> : body}</section>;
}

const EMPTY: Record<BlockType, string> = {
  hero: '', days: 'Shows the trip on a map.', countdown: 'Pick dates to start the countdown.', note: 'A line for the group: tap the pencil to write it.',
  highlights: 'What everyone most wants to do: tap the pencil to add them.', places: 'Places you save show here.', photos: 'Pictures of the place.',
  route: 'Shows when the trip has more than one stop.', budget: 'Shows what it costs each.', people: '',
  postcard: 'A postcard from the place.', daystrip: 'Shows once the days are planned.', weather: 'The usual weather when you go.',
  eat: 'Places to eat in your plan and places show here.', stay: 'Shows the places you stay once they are in Bookings.', facts: 'Money, language and plugs there.', packing: '',
};

function BlockBody({ block, trip, compact }: { block: Block; trip: Trip; compact: boolean }) {
  const style = styleOf(block);
  switch (block.type) {
    case 'hero': return null;
    case 'days': return <Days trip={trip} style={style} compact={compact} />;
    case 'countdown': return <Countdown trip={trip} style={style} compact={compact} />;
    case 'note': return <Note trip={trip} block={block} style={style} />;
    case 'highlights': return <Highlights trip={trip} block={block} style={style} />;
    case 'places': return <Places trip={trip} style={style} />;
    case 'photos': return <Photos trip={trip} style={style} />;
    case 'route': return <Route trip={trip} style={style} />;
    case 'budget': return <Budget trip={trip} style={style} compact={compact} />;
    case 'people': return <People trip={trip} style={style} />;
    case 'postcard': return <Postcard trip={trip} style={style} names={pictureNames(trip)} />;
    case 'daystrip': return <DayStrip trip={trip} style={style} />;
    case 'weather': return <Weather trip={trip} style={style} compact={compact} />;
    case 'eat': return <Eat trip={trip} style={style} />;
    case 'stay': return <Stay trip={trip} />;
    case 'facts': return <Facts trip={trip} style={style} />;
    case 'packing': return <Packing trip={trip} block={block} />;
  }
}

function Countdown({ trip, style, compact }: { trip: Trip; style: string; compact: boolean }) {
  if (!trip.dates) return <p className="empty-block">Pick dates to start the countdown.</p>;
  const n = daysBetween(todayIso(), trip.dates.start);
  const place = trip.destination?.name || trip.title;
  const line = n > 0 ? `day${n === 1 ? '' : 's'} until ${place}` : n === 0 ? 'Have a great trip' : 'This trip has started';
  const when = `${longDate(trip.dates.start)} – ${longDate(trip.dates.end)}`;
  if (style === 'ring') {
    const since = Math.max(1, daysBetween(trip.createdAt.slice(0, 10), trip.dates.start));
    const done = Math.min(1, Math.max(0, 1 - n / since));
    return (
      <div className="cd-ring">
        <svg width={compact ? 92 : 120} height={compact ? 92 : 120} viewBox="0 0 36 36" role="img" aria-label={`${Math.max(n, 0)} ${line}`}>
          <circle cx="18" cy="18" r="15" fill="none" stroke="#eceae3" strokeWidth="3.4" />
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--accent)" strokeWidth="3.4" strokeDasharray={`${done * 94.2} 100`} strokeLinecap="round" transform="rotate(-90 18 18)" />
          <text x="18" y="21.5" textAnchor="middle" fontSize="10" fontFamily="Newsreader, Georgia, serif" fill="currentColor">{Math.max(n, 0)}</text>
        </svg>
        {!compact && <span className="cd-line">{line}<br /><b>{when}</b></span>}
        {compact && <span className="small muted">{line}</span>}
      </div>
    );
  }
  if (style === 'calendar') {
    const d = parse(trip.dates.start);
    return (
      <div className="cd-cal">
        <span className="leaf" aria-hidden="true"><i>{MONTHS_SHORT[d.getMonth()].toUpperCase()}</i><b>{d.getDate()}</b></span>
        <span className="cd-line">{n > 0 ? <>In <b>{n} day{n === 1 ? '' : 's'}</b></> : line}{!compact && <><br />{when}</>}</span>
      </div>
    );
  }
  return (
    <div className="cd-big">
      <b>{n > 0 ? n : n === 0 ? '0' : '—'}</b>
      <span className="cd-line">{line}{!compact && <><br /><b>{when}</b></>}</span>
    </div>
  );
}

const namesOf = (people: Person[]) => {
  const others = people.filter((p) => !p.me).map((p) => p.name);
  const me = people.some((p) => p.me);
  const all = me ? [...others, 'you'] : others;
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0] || '';
};

function Note({ trip, block, style }: { trip: Trip; block: Block; style: string }) {
  if (!block.text) return <p className="empty-block">A line for the group. Write it in Edit.</p>;
  if (style === 'sticky') return <p className="sticky">{block.text}</p>;
  return (
    <figure className="quote">
      <blockquote>“{block.text}”</blockquote>
      {trip.people.length > 1 && <figcaption>{namesOf(trip.people)}</figcaption>}
    </figure>
  );
}

function Highlights({ trip, block, style }: { trip: Trip; block: Block; style: string }) {
  const items = topThings(block, trip);
  if (!items.length) return <p className="empty-block">What everyone most wants to do. Add them in Edit.</p>;
  const country = trip.destination?.country;
  if (style === 'tiles') {
    return (
      <div className="hl-tiles">
        {items.slice(0, 6).map((it) => (
          <div key={it} className="hl-tile"><Picture name={it} country={country} alt="" /><span>{it}</span></div>
        ))}
      </div>
    );
  }
  return (
    <ol className="hl-list">
      {items.map((it, i) => (
        <li key={`${it}-${i}`}><b>{i + 1}</b><Picture name={it} country={country} alt="" className="hl-pic" /><span>{it}</span></li>
      ))}
    </ol>
  );
}

function Places({ trip, style }: { trip: Trip; style: string }) {
  const places = trip.places || [];
  if (!places.length) {
    return <p className="empty-block">{trip.destination ? <>Places you save show here. <Link to={`/trip/${trip.id}/places`} style={{ color: 'var(--accent)', fontWeight: 600 }}>Find some</Link></> : 'Places you save show here.'}</p>;
  }
  const country = trip.destination?.country;
  if (style === 'list') {
    return (
      <ul className="pl-list">
        {places.slice(0, 6).map((p) => <li key={p.id}><Picture name={p.name} country={country} alt="" className="hl-pic" /><span><b>{p.name}</b><small>{[p.stop, p.kind || p.area].filter(Boolean).join(' · ')}</small></span></li>)}
      </ul>
    );
  }
  return (
    <div className="pl-rail">
      {places.map((p) => (
        <div key={p.id} className="pl-card">
          <Picture name={p.name} country={country} alt="" />
          <b>{p.name}</b>
          <small>{[p.stop, p.kind || p.area].filter(Boolean).join(' · ') || ' '}</small>
        </div>
      ))}
    </div>
  );
}


function Photos({ trip, style }: { trip: Trip; style: string }) {
  const names = pictureNames(trip).slice(0, 6);
  const country = trip.destination?.country;
  if (style === 'single') return <Picture name={names[0]} country={country} alt={names[0]} className="ph-single" />;
  if (style === 'rail') return <div className="ph-rail">{names.map((n) => <figure key={n}><Picture name={n} country={country} alt="" /><figcaption>{n}</figcaption></figure>)}</div>;
  return <div className="collage">{names.slice(0, 5).map((n, i) => <Picture key={n} name={n} country={country} alt={n} className={`c${i}`} />)}</div>;
}

const stopPins = (t: Trip): MapPin[] => (t.plan?.stops || []).filter((s) => s.lat != null && s.lon != null)
  .map((s) => ({ key: s.name, lat: s.lat!, lon: s.lon!, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: t.destination?.country }));

function Route({ trip, style }: { trip: Trip; style: string }) {
  const all = trip.plan?.stops || [];
  const pins = stopPins(trip);
  if (style === 'line' || pins.length < 2) {
    return (
      <ol className="rt-line">
        {all.map((s) => <li key={s.name}><i /><b>{s.name}</b><small>{s.nights} night{s.nights === 1 ? '' : 's'}</small></li>)}
      </ol>
    );
  }
  return <TripMap center={pins[0]} pins={pins} height={300} maxZoom={9} />;
}

/** A trip made without the server's cost figures (or before they came): fetched once for its place and kept on the trip. */
export function useCostsFor(trip: Trip): 'loading' | 'none' | 'ok' {
  const [state, setState] = useState<'loading' | 'none' | 'ok'>(trip.costs ? 'ok' : 'loading');
  const dest = trip.destination;
  useEffect(() => {
    if (trip.costs || !dest) return;
    let live = true;
    const month = trip.dates ? Number(trip.dates.start.slice(5, 7)) : undefined;
    (dest.kind === 'city' ? cityInfo(dest.name, month) : countryInfo(dest.country || dest.name))
      .then((info) => {
        if (!live) return;
        if (info.costs) { updateTrip(trip.id, (t) => ({ ...t, costs: info.costs })); setState('ok'); } else setState('none');
      })
      .catch(() => live && setState('none'));
    return () => { live = false; };
  }, [trip.id, dest?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  return trip.costs ? 'ok' : state;
}

function Budget({ trip, style, compact }: { trip: Trip; style: string; compact: boolean }) {
  const days = daysOf(trip) || 7;
  const missing = useCostsFor(trip);
  if (!trip.costs) return <p className="empty-block">{missing === 'none' ? 'No cost figures for this place yet.' : 'Working out what it costs…'}</p>;
  const parts = [
    { label: 'Stay', value: trip.costs.stay * Math.max(1, days - 1), color: '#5b6fd6' },
    { label: 'Food', value: trip.costs.food * days, color: '#e0864a' },
    { label: 'Getting around', value: trip.costs.transport * days, color: '#2f9e8f' },
  ];
  const total = parts.reduce((n, p) => n + p.value, 0) || 1;
  const legend = parts.map((p) => <div key={p.label} className="between small"><span className="row" style={{ gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: '50%', background: p.color }} />{p.label}</span><b>€{p.value.toLocaleString('en-GB')}</b></div>);
  if (style === 'bars') {
    return (
      <div>
        <b className="serif" style={{ display: 'block', fontSize: 28, margin: '2px 0' }}>€{total.toLocaleString('en-GB')}</b>
        <span className="small muted">each, {days} days, without flights</span>
        <div style={{ display: 'flex', height: 8, borderRadius: 9, overflow: 'hidden', margin: '10px 0 8px' }}>
          {parts.map((p) => <i key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
        </div>
        {legend}
      </div>
    );
  }
  let at = 0;
  return (
    <div className={`bd-ring${compact ? ' compact' : ''}`}>
      <svg viewBox="0 0 36 36" width={compact ? 104 : 124} height={compact ? 104 : 124} role="img" aria-label={`About €${total} each for ${days} days: ${parts.map((p) => `${p.label} €${p.value}`).join(', ')}`}>
        {parts.map((p) => { const len = (p.value / total) * 94.2; const el = <circle key={p.label} cx="18" cy="18" r="15" fill="none" stroke={p.color} strokeWidth="4" strokeDasharray={`${Math.max(len - 1, 0)} 100`} strokeDashoffset={-at} transform="rotate(-90 18 18)" />; at += len; return el; })}
        <text x="18" y="18.5" textAnchor="middle" fontSize="6.6" fontFamily="Newsreader, Georgia, serif" fill="currentColor">€{total.toLocaleString('en-GB')}</text>
        <text x="18" y="24" textAnchor="middle" fontSize="3.4" fill="#66645d">each</text>
      </svg>
      {!compact && <div style={{ flex: 1, display: 'grid', gap: 4 }}>{legend}<span className="small muted">{days} days, without flights</span></div>}
    </div>
  );
}

function People({ trip, style }: { trip: Trip; style: string }) {
  const [open, setOpen] = useState(false);
  const label = `${trip.people.length} going${trip.peopleUnsure ? ', more may join' : ''}`;
  return (
    <>
      {style === 'list' ? (
        <ul className="pp-list">
          {trip.people.map((p, i) => (
            <li key={p.id}><span className="avatar" style={{ background: AVATARS[i % AVATARS.length], width: 30, height: 30, fontSize: 12 }}>{p.name[0]?.toUpperCase()}</span><span><b>{p.me && p.name !== 'You' ? `${p.name} (you)` : p.name}</b><small>{personLine(p) || ' '}</small></span></li>
          ))}
        </ul>
      ) : (
        <div className="pp-av">
          <span className="stack">{trip.people.slice(0, 5).map((p, i) => <span key={p.id} className="avatar" style={{ background: AVATARS[i % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</span>)}</span>
          <b className="pp-names">{trip.people.slice(0, 4).map((p) => (p.me ? 'You' : p.name)).join(', ')}{trip.people.length > 4 ? ` +${trip.people.length - 4}` : ''}</b>
          <span className="small muted">{label}</span>
        </div>
      )}
      <button className="vb-link" onClick={() => setOpen(true)}>Edit who's going</button>
      {open && <PeopleSheet trip={trip} onClose={() => setOpen(false)} />}
    </>
  );
}

export function PeopleSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [editing, setEditing] = useState('');
  const save = (p: Person) => { updateTrip(trip.id, (t) => ({ ...t, people: t.people.some((x) => x.id === p.id) ? t.people.map((x) => (x.id === p.id ? p : x)) : [...t.people, p], peopleUnsure: false })); setEditing(''); };
  return (
    <Sheet title="Who's going" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {trip.people.map((p, i) => editing === p.id ? <PersonForm key={p.id} person={p} nameLocked={p.me} onSave={save} onCancel={() => setEditing('')} /> : (
          <button key={p.id} className="row person-row" onClick={() => setEditing(p.id)} aria-label={`${p.name}: edit home city and passport`}>
            <span className="avatar" style={{ background: AVATARS[i % AVATARS.length], width: 34, height: 34, fontSize: 13 }}>{p.name[0]?.toUpperCase()}</span>
            <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}><b style={{ display: 'block', fontSize: 14 }}>{p.me && p.name !== 'You' ? `${p.name} (you)` : p.name}</b><span className="small muted">{personLine(p) || 'Add home city and passport'}</span></span>
            <IconPencil />
          </button>
        ))}
        {editing === 'new' ? <PersonForm onSave={save} onCancel={() => setEditing('')} /> : <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing('new')}>+ Add someone</button>}
      </div>
    </Sheet>
  );
}


/** The journey: the stops on a map of the country, or for one city, the city in ink with the days' main spots pinned on it. */
function Days({ trip, style, compact }: { trip: Trip; style: string; compact: boolean }) {
  const stops = stopPins(trip);
  const many = stops.length > 1;
  const dest = trip.destination;
  const center = dest?.lat != null && dest?.lon != null ? { lat: dest.lat, lon: dest.lon } : stops[0] ? { lat: stops[0].lat, lon: stops[0].lon } : undefined;
  if (style === 'flights') return <FlightsJourney trip={trip} compact={compact} />;
  if (style === 'summary' || !center) return <SummaryJourney trip={trip} compact={compact} />;
  if (many || dest?.kind === 'country') return <CountryJourney trip={trip} compact={compact} />;
  return <CityJourney trip={trip} compact={compact} />;
}

// ---- Editing ----

/** Edit starts here: the two ways a board can look, drawn with this trip's own pictures. Picking one starts the edit mode. */
function LayoutPicker({ trip, layout, onPick, onClose }: { trip: Trip; layout: BoardLayout; onPick: (l: BoardLayout) => void; onClose: () => void }) {
  const names = pictureNames(trip);
  const country = trip.destination?.country;
  const pic = (i: number, cls = '') => <Picture name={names[i % Math.max(1, names.length)] || trip.title} country={country} alt="" className={cls} />;
  return (
    <Sheet title="How should the board look?" onClose={onClose}>
      <div className="lp-grid">
        <button className={`lp ${layout === 'story' ? 'on' : ''}`} aria-pressed={layout === 'story'} onClick={() => onPick('story')}>
          <span className="lp-demo story" aria-hidden="true">
            <span className="lp-num">18<small>days to go</small></span>
            <span className="lp-quote">“Rooftops, then eat everything.”</span>
            <span className="lp-card"><i><b>1</b>{pic(1)}</i><i><b>2</b>{pic(2)}</i></span>
            <span className="lp-rail">{pic(3)}{pic(4)}</span>
          </span>
          <b>Story</b>
          <small>One column, read top to bottom like a magazine</small>
        </button>
        <button className={`lp ${layout === 'mood' ? 'on' : ''}`} aria-pressed={layout === 'mood'} onClick={() => onPick('mood')}>
          <span className="lp-demo mood" aria-hidden="true">
            <span className="lp-tile big">{pic(0)}</span>
            <span className="lp-tile num">18</span>
            <span className="lp-tile">{pic(2)}</span>
            <span className="lp-tile quote">“Eat everything.”</span>
            <span className="lp-tile">{pic(3)}</span>
          </span>
          <b>Moodboard</b>
          <small>Tiles side by side, with pictures between them</small>
        </button>
      </div>
    </Sheet>
  );
}

/** One block: its look, changed with the arrows on either side of it; its size and background below; its words; and Remove. */
function BlockSheet({ trip, block, layout, onChange, onRemove, onClose }: {
  trip: Trip; block: Block; layout: BoardLayout; onChange: (p: Partial<Block>) => void; onRemove: () => void; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const info = usePlaceInfo(trip);
  const items = block.type === 'highlights' ? topThings(block, trip) : block.type === 'packing' ? packingList(block, trip, info) : block.items || [];
  const styles = STYLES[block.type];
  const at = Math.max(0, styles.findIndex((s) => s.id === styleOf(block)));
  const turn = (by: number) => onChange({ style: styles[(at + by + styles.length) % styles.length].id });
  const card = onCard(block, layout);
  return (
    <Sheet title={BLOCK_NAMES[block.type]} onClose={onClose}>
      <div className="bs-stage">
        {styles.length > 1 && <button className="bs-arrow" aria-label="The look before" onClick={() => turn(-1)}><IconNext /></button>}
        <div className={`bs-preview ${block.size}`}>
          <div className={`vb ${layout}`}><div className={`vb-slot ${block.size}`}><BlockFrame block={block} trip={trip} layout={layout} /></div></div>
        </div>
        {styles.length > 1 && <button className="bs-arrow next" aria-label="The next look" onClick={() => turn(1)}><IconNext /></button>}
      </div>
      {styles.length > 1 && (
        <div className="bs-dots" aria-live="polite">
          <b>{styles[at].name}</b>
          <span aria-hidden="true">{styles.map((s, i) => <i key={s.id} className={i === at ? 'on' : ''} />)}</span>
        </div>
      )}
      <span className="vbe-k">Size</span>
      <div className="vbe-sizes">
        {SIZES.map((s) => <button key={s.id} aria-pressed={block.size === s.id} className={`chip${block.size === s.id ? ' on' : ''}`} onClick={() => onChange({ size: s.id })}>{s.name}</button>)}
      </div>
      <span className="vbe-k">Background</span>
      <div className="vbe-sizes">
        <button aria-pressed={card} className={`chip${card ? ' on' : ''}`} onClick={() => onChange({ bg: 'card' })}>White card</button>
        <button aria-pressed={!card} className={`chip${!card ? ' on' : ''}`} onClick={() => onChange({ bg: 'none' })}>No card</button>
      </div>
      {block.type === 'note' && <>
        <label className="vbe-k" htmlFor={`note-${block.id}`}>The words</label>
        <textarea id={`note-${block.id}`} className="field" rows={3} style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 17 }} value={block.text || ''} placeholder="A dream for the trip…" onChange={(e) => onChange({ text: e.target.value })} />
      </>}
      {(block.type === 'highlights' || block.type === 'packing') && <>
        <span className="vbe-k">The list</span>
        <ul className="vbe-items">
          {items.map((it, i) => <li key={`${it}-${i}`}><span>{i + 1}. {it}</span><button aria-label={`Remove ${it}`} onClick={() => onChange({ items: items.filter((_, j) => j !== i) })}>×</button></li>)}
        </ul>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onChange({ items: [...items, text.trim()] }); setText(''); } }}>
          <label className="sr" htmlFor={`hl-${block.id}`}>Add one</label>
          <input id={`hl-${block.id}`} className="field" style={{ padding: 10, fontSize: 14 }} placeholder="Add one" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn" disabled={!text.trim()}>Add</button>
        </form>
      </>}
      <button className="vbe-remove" onClick={onRemove}>Remove this block</button>
    </Sheet>
  );
}
