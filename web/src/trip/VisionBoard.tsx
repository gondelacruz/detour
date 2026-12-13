import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconClose, IconPencil, IconPlus } from '../components/Icons';
import { Journey } from '../components/Journey';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { daysBetween, longDate, MONTHS_SHORT, parse, todayIso } from '../lib/dates';
import { picturesOf } from '../lib/pictures';
import { journeyNodes } from '../lib/schedule';
import { Block, BlockSize, BlockType, BoardLayout, daysOf, Person, Trip, uid, updateTrip } from '../lib/trips';

// The vision board: blocks the group picks, each in one of a few looks, laid out as a story (read top to bottom) or a moodboard
// (tiles in two columns, with pictures of the place between them). The same board serves a trip, and each place an idea trip is
// weighing up, so it takes the trip to draw from and hands its changes back.

export const AVATARS = ['#1c1c1a', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];

export const BLOCK_NAMES: Record<BlockType, string> = {
  hero: 'Cover', countdown: 'Countdown', note: 'Group quote', highlights: 'Top things to do', places: 'Places we want', photos: 'Photos',
  route: 'The route', budget: 'Budget', people: "Who's going", days: 'The journey',
};

/** The looks each block offers. The first is the one it starts with. */
export const STYLES: Record<BlockType, { id: string; name: string }[]> = {
  hero: [],
  countdown: [{ id: 'big', name: 'Big number' }, { id: 'ring', name: 'Ring' }, { id: 'calendar', name: 'Calendar' }],
  note: [{ id: 'quote', name: 'Quote' }, { id: 'sticky', name: 'Sticky note' }],
  highlights: [{ id: 'numbered', name: 'Numbered list' }, { id: 'tiles', name: 'Picture tiles' }],
  places: [{ id: 'rail', name: 'Card rail' }, { id: 'list', name: 'List' }],
  photos: [{ id: 'collage', name: 'Collage' }, { id: 'rail', name: 'Strip' }, { id: 'single', name: 'One big picture' }],
  route: [{ id: 'map', name: 'Map' }, { id: 'line', name: 'Line' }],
  budget: [{ id: 'ring', name: 'Ring' }, { id: 'bars', name: 'Bars' }],
  people: [{ id: 'avatars', name: 'Avatars' }, { id: 'list', name: 'List' }],
  days: [{ id: 'journey', name: 'Journey' }, { id: 'list', name: 'Day list' }],
};
const SIZES: { id: BlockSize; name: string }[] = [{ id: 'half', name: 'Half' }, { id: 'full', name: 'Full width' }, { id: 'hero', name: 'Hero' }];
const styleOf = (b: Block) => (STYLES[b.type].some((s) => s.id === b.style) ? b.style! : STYLES[b.type][0]?.id);
const styleName = (b: Block) => STYLES[b.type].find((s) => s.id === styleOf(b))?.name || '';
const sizeName = (b: Block) => SIZES.find((s) => s.id === b.size)?.name || 'Full width';
const shown = (blocks: Block[]) => blocks.filter((b) => b.type !== 'hero');

/** A new block of a type, in its first look and the size that suits it. */
export function newBlock(type: BlockType): Block {
  const half = type === 'budget' || type === 'people';
  return { id: uid(), type, size: half ? 'half' : 'full', style: STYLES[type][0]?.id, items: type === 'highlights' ? [] : undefined, text: type === 'note' ? '' : undefined };
}

function usePictures(title?: string, count = 6) {
  const [urls, setUrls] = useState<string[] | null>(null);
  useEffect(() => { let live = true; setUrls(null); if (title) picturesOf(title, count).then((u) => live && setUrls(u)); return () => { live = false; }; }, [title, count]);
  return urls;
}

// ---- The board ----

export function VisionBoard({ trip, blocks, layout, onEdit }: { trip: Trip; blocks: Block[]; layout: BoardLayout; onEdit?: () => void }) {
  const list = shown(blocks);
  const pics = usePictures(layout === 'mood' ? trip.destination?.name : undefined, 8);
  if (!list.length) {
    return <button className="empty-board" onClick={onEdit}>The board is empty. Tap to add blocks.</button>;
  }
  if (layout === 'mood') {
    // Pictures of the place go between the tiles: one after every second block, while there are some.
    const tiles: React.ReactNode[] = [];
    let p = 1;
    list.forEach((b, i) => {
      tiles.push(<BlockFrame key={b.id} block={b} trip={trip} layout="mood" />);
      if (i % 2 === 1 && pics && pics[p]) { const u = pics[p++]; tiles.push(<Picture key={u} name={trip.destination!.name} src={u} alt="" className="vb-moodpic" />); }
    });
    return <div className="vb mood">{tiles}</div>;
  }
  return <div className="vb story">{list.map((b) => <BlockFrame key={b.id} block={b} trip={trip} layout="story" />)}</div>;
}

/** Story, full width: a heading then the block, open on the page like a magazine. Half, or a moodboard tile: a white card. */
function BlockFrame({ block, trip, layout }: { block: Block; trip: Trip; layout: BoardLayout }) {
  const style = styleOf(block);
  const tile = layout === 'mood' || block.size === 'half';
  const hero = block.size === 'hero';
  const big = block.type === 'countdown' || block.type === 'note';
  const cls = `vb-blk ${block.size} t-${block.type} s-${style}`;
  const body = <BlockBody block={block} trip={trip} compact={tile && !hero} />;
  if (hero && big && trip.destination) {
    return (
      <section className={`${cls} vb-photo`} aria-label={BLOCK_NAMES[block.type]}>
        <Picture name={trip.destination.name} country={trip.destination.country} className="vb-photo-pic" alt="" />
        <div className="vb-photo-in">{body}</div>
      </section>
    );
  }
  if (tile) {
    return (
      <section className={`${cls} vb-tile`} aria-label={BLOCK_NAMES[block.type]}>
        {!big && <span className="vb-k">{BLOCK_NAMES[block.type]}</span>}
        {body}
      </section>
    );
  }
  if (big) return <section className={cls} aria-label={BLOCK_NAMES[block.type]}>{body}</section>;
  const open = (block.type === 'places' && style === 'rail') || block.type === 'photos' || (block.type === 'highlights' && style === 'tiles');
  return (
    <section className={cls} aria-label={BLOCK_NAMES[block.type]}>
      <div className="vb-h">
        <h3>{BLOCK_NAMES[block.type]}</h3>
        {block.type === 'places' && trip.places?.length ? <Link to={`/trip/${trip.id}/places`}>See all</Link> : null}
        {block.type === 'days' && trip.destination ? <Link to={`/trip/${trip.id}/schedule`}>{trip.schedule ? 'Schedule' : 'Plan the days'}</Link> : null}
      </div>
      {open ? body : <div className="vb-card">{body}</div>}
    </section>
  );
}

function BlockBody({ block, trip, compact }: { block: Block; trip: Trip; compact: boolean }) {
  const style = styleOf(block);
  switch (block.type) {
    case 'hero': return null;
    case 'countdown': return <Countdown trip={trip} style={style} compact={compact} />;
    case 'note': return <Note trip={trip} block={block} style={style} />;
    case 'highlights': return <Highlights trip={trip} block={block} style={style} />;
    case 'places': return <Places trip={trip} style={style} />;
    case 'photos': return <Photos trip={trip} style={style} />;
    case 'route': return <Route trip={trip} style={style} />;
    case 'budget': return <Budget trip={trip} style={style} compact={compact} />;
    case 'people': return <People trip={trip} style={style} />;
    case 'days': return <Days trip={trip} style={style} />;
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
  const items = block.items || [];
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
  const title = trip.destination?.name;
  const urls = usePictures(title, 6);
  if (!title) return <p className="empty-block">Photos come once there is a place.</p>;
  if (urls && !urls.length) return <p className="empty-block">No pictures found for {title}.</p>;
  const list = urls || ['', '', ''];
  if (style === 'single') return <Picture name={title} src={list[0] || undefined} alt={title} className="ph-single" />;
  if (style === 'rail') return <div className="ph-rail">{list.map((u, i) => <Picture key={u || i} name={title} src={u || undefined} alt={`${title}, picture ${i + 1}`} />)}</div>;
  return <div className="collage">{list.slice(0, 5).map((u, i) => <Picture key={u || i} name={title} src={u || undefined} alt={`${title}, picture ${i + 1}`} className={`c${i}`} />)}</div>;
}

function Route({ trip, style }: { trip: Trip; style: string }) {
  const all = trip.plan?.stops || [];
  if (!all.length) return <p className="empty-block">Add places to see the route.</p>;
  const stops = all.filter((s) => s.lat != null && s.lon != null);
  if (style === 'line' || stops.length < 2) {
    return (
      <ol className="rt-line">
        {all.map((s) => <li key={s.name}><i /><b>{s.name}</b><small>{s.nights} night{s.nights === 1 ? '' : 's'}</small></li>)}
      </ol>
    );
  }
  const lats = stops.map((s) => s.lat!), lons = stops.map((s) => s.lon!);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const W = 320, H = 150, P = 30;
  const sx = (lon: number) => P + ((lon - minLon) / Math.max(maxLon - minLon, 0.5)) * (W - 2 * P);
  const sy = (lat: number) => H - P - ((lat - minLat) / Math.max(maxLat - minLat, 0.5)) * (H - 2 * P);
  const pts = stops.map((s) => [sx(s.lon!), sy(s.lat!)] as const);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxHeight: 190, display: 'block' }} role="img" aria-label={`Route: ${stops.map((s) => `${s.name}, ${s.nights} nights`).join('; ')}`}>
      <path d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeDasharray="6 6" />
      {pts.map(([x, y], i) => (
        <g key={stops[i].name}>
          <circle cx={x} cy={y} r={i === 0 ? 7 : 5.5} fill={i === 0 ? 'var(--ink)' : 'var(--accent)'} stroke="#fff" strokeWidth="2" />
          <text x={x} y={y - 11} textAnchor="middle" fontSize="11" fontWeight="600" fill="currentColor">{stops[i].name} · {stops[i].nights}</text>
        </g>
      ))}
    </svg>
  );
}

function Budget({ trip, style, compact }: { trip: Trip; style: string; compact: boolean }) {
  const days = daysOf(trip) || 7;
  if (!trip.costs) return <p className="empty-block">Shows once there is a place.</p>;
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

function Days({ trip, style }: { trip: Trip; style: string }) {
  const nodes = journeyNodes(trip);
  if (!nodes.length) return <p className="empty-block">The journey shows once the trip has a place.</p>;
  if (style === 'list' && trip.schedule) {
    return <ol className="dy-list">{trip.schedule.days.map((d, i) => <li key={d.id}><b>Day {i + 1}</b><span>{d.title}</span><small>{d.stop}</small></li>)}</ol>;
  }
  return <Journey nodes={nodes} />;
}

// ---- The edit page ----

/** The whole board to edit: its layout, then its blocks, which can be dragged into order, removed, or tapped to change. */
export function BoardEditor({ trip, blocks, layout, onBlocks, onLayout, onClose }: {
  trip: Trip; blocks: Block[]; layout: BoardLayout; onBlocks: (b: Block[]) => void; onLayout: (l: BoardLayout) => void; onClose: () => void;
}) {
  const [open, setOpen] = useState<string>('');
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<string>('');
  const rows = useRef<Record<string, HTMLLIElement | null>>({});
  const list = shown(blocks);
  const hidden = blocks.filter((b) => b.type === 'hero');
  const setList = (next: Block[]) => onBlocks([...hidden, ...next]);
  const moveTo = (id: string, to: number) => {
    const next = list.filter((b) => b.id !== id);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, list.find((b) => b.id === id)!);
    setList(next);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !open && !adding) onClose(); };
    document.addEventListener('keydown', key);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = ''; };
  }, [open, adding, onClose]);
  // Dragging by the handle: the row moves to wherever the finger is over another row.
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const over = list.findIndex((b) => { const r = rows.current[b.id]?.getBoundingClientRect(); return r && e.clientY >= r.top && e.clientY <= r.bottom; });
    const from = list.findIndex((b) => b.id === drag);
    if (over >= 0 && over !== from) moveTo(drag, over);
  };
  const current = blocks.find((b) => b.id === open);
  return (
    <div className="vb-editor" role="dialog" aria-label="Edit the vision board">
      <div className="vbe-top">
        <span><small>{trip.destination?.name || trip.title}</small><b>Edit the vision board</b></span>
        <button className="btn" onClick={onClose}>Done</button>
      </div>
      <span className="vbe-k">Layout</span>
      <div className="vbe-layouts">
        {(['story', 'mood'] as BoardLayout[]).map((l) => (
          <button key={l} aria-pressed={layout === l} className={layout === l ? 'on' : ''} onClick={() => onLayout(l)}>
            <span className={`lay lay-${l}`} aria-hidden="true">{l === 'story' ? <><i /><i /><i /><i className="two"><b /><b /></i></> : <><i /><i /><i /><i /></>}</span>
            <span className="name">{l === 'story' ? 'Story' : 'Moodboard'}</span>
          </button>
        ))}
      </div>
      <span className="vbe-k">Blocks · tap one to change its style and size</span>
      <ul className="vbe-list" onPointerMove={onMove} onPointerUp={() => setDrag('')} onPointerCancel={() => setDrag('')}>
        {list.map((b, i) => (
          <li key={b.id} ref={(el) => { rows.current[b.id] = el; }} className={drag === b.id ? 'dragging' : ''}>
            <button className="grip" aria-label={`Move ${BLOCK_NAMES[b.type]}: use the arrow keys`}
              onPointerDown={(e) => { e.preventDefault(); (e.currentTarget.parentElement?.parentElement as HTMLElement | null)?.setPointerCapture?.(e.pointerId); setDrag(b.id); }}
              onKeyDown={(e) => { if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveTo(b.id, i - 1); } if (e.key === 'ArrowDown' && i < list.length - 1) { e.preventDefault(); moveTo(b.id, i + 1); } }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
            </button>
            <button className="vbe-row" onClick={() => setOpen(b.id)}>
              <span className="mark" aria-hidden="true"><StyleThumb type={b.type} style={styleOf(b)} small /></span>
              <span className="txt"><b>{BLOCK_NAMES[b.type]}</b><small>{[styleName(b), sizeName(b)].filter(Boolean).join(' · ')}</small></span>
            </button>
            <button className="x" aria-label={`Remove ${BLOCK_NAMES[b.type]}`} onClick={() => setList(list.filter((x) => x.id !== b.id))}><IconClose size={14} /></button>
          </li>
        ))}
      </ul>
      <button className="vbe-add" onClick={() => setAdding(true)}><IconPlus />Add a block</button>
      {current && (
        <BlockSheet trip={trip} block={current} onClose={() => setOpen('')}
          onChange={(patch) => onBlocks(blocks.map((b) => (b.id === current.id ? { ...b, ...patch } : b)))}
          onRemove={() => { onBlocks(blocks.filter((b) => b.id !== current.id)); setOpen(''); }} />
      )}
      {adding && (
        <Sheet title="Add a block" onClose={() => setAdding(false)}>
          <div className="vbe-types">
            {(Object.keys(BLOCK_NAMES) as BlockType[]).filter((t) => t !== 'hero').map((type) => (
              <button key={type} onClick={() => { const b = newBlock(type); setList([...list, b]); setAdding(false); setOpen(b.id); }}>
                <span className="mark" aria-hidden="true"><StyleThumb type={type} style={STYLES[type][0].id} small /></span>
                {BLOCK_NAMES[type]}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** One block: its look, its size, what it says (for the ones with words), a preview, and a way to take it off the board. */
function BlockSheet({ trip, block, onChange, onRemove, onClose }: { trip: Trip; block: Block; onChange: (p: Partial<Block>) => void; onRemove: () => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const items = block.items || [];
  return (
    <Sheet title={BLOCK_NAMES[block.type]} onClose={onClose}>
      {STYLES[block.type].length > 1 && <>
        <span className="vbe-k">Style</span>
        <div className="vbe-styles">
          {STYLES[block.type].map((s) => (
            <button key={s.id} aria-pressed={styleOf(block) === s.id} className={styleOf(block) === s.id ? 'on' : ''} onClick={() => onChange({ style: s.id })}>
              <span className="thumb" aria-hidden="true"><StyleThumb type={block.type} style={s.id} /></span>
              <span>{s.name}</span>
            </button>
          ))}
        </div>
      </>}
      <span className="vbe-k">Size</span>
      <div className="vbe-sizes">
        {SIZES.map((s) => <button key={s.id} aria-pressed={block.size === s.id} className={`chip${block.size === s.id ? ' on' : ''}`} onClick={() => onChange({ size: s.id })}>{s.name}</button>)}
      </div>
      {block.type === 'note' && <>
        <label className="vbe-k" htmlFor={`note-${block.id}`}>The words</label>
        <textarea id={`note-${block.id}`} className="field" rows={3} style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 17 }} value={block.text || ''} placeholder="A dream for the trip…" onChange={(e) => onChange({ text: e.target.value })} />
      </>}
      {block.type === 'highlights' && <>
        <span className="vbe-k">The list</span>
        <ul className="vbe-items">
          {items.map((it, i) => <li key={`${it}-${i}`}><span>{i + 1}. {it}</span><button aria-label={`Remove ${it}`} onClick={() => onChange({ items: items.filter((_, j) => j !== i) })}><IconClose size={13} /></button></li>)}
        </ul>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onChange({ items: [...items, text.trim()] }); setText(''); } }}>
          <label className="sr" htmlFor={`hl-${block.id}`}>Add one</label>
          <input id={`hl-${block.id}`} className="field" style={{ padding: 10, fontSize: 14 }} placeholder="Add one" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn" disabled={!text.trim()}>Add</button>
        </form>
      </>}
      <span className="vbe-k">Preview</span>
      <div className="vbe-preview"><div className="vb story"><BlockFrame block={block} trip={trip} layout="story" /></div></div>
      <button className="vbe-remove" onClick={onRemove}>Remove this block</button>
    </Sheet>
  );
}

/** A small drawing of a block's look, for the edit page. */
function StyleThumb({ type, style, small }: { type: BlockType; style?: string; small?: boolean }) {
  const s = small ? 0.6 : 1;
  switch (`${type}:${style}`) {
    case 'countdown:big': return <b className="th-num" style={{ fontSize: 44 * s }}>18</b>;
    case 'countdown:ring': return <svg width={60 * s} height={60 * s} viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" fill="none" stroke="#eceae3" strokeWidth="4" /><circle cx="18" cy="18" r="14" fill="none" stroke="var(--accent)" strokeWidth="4" strokeDasharray="62 100" strokeLinecap="round" transform="rotate(-90 18 18)" /><text x="18" y="22" textAnchor="middle" fontSize="11" fontFamily="Newsreader, Georgia, serif" fill="#1c1c1a">18</text></svg>;
    case 'countdown:calendar': return <span className="leaf" style={{ transform: `scale(${s})` }}><i>DEC</i><b>31</b></span>;
    case 'note:quote': return <b className="th-num" style={{ fontSize: 52 * s, fontStyle: 'italic' }}>“</b>;
    case 'note:sticky': return <span className="th-sticky" style={{ width: 48 * s, height: 48 * s }} />;
    case 'highlights:numbered': return <span className="th-lines"><i>1</i><i>2</i><i>3</i></span>;
    case 'highlights:tiles': case 'photos:collage': return <span className="th-grid" style={{ width: 54 * s, height: 44 * s }}><i /><i /><i /><i /></span>;
    case 'places:rail': case 'photos:rail': return <span className="th-rail" style={{ width: 60 * s, height: 36 * s }}><i /><i /><i /></span>;
    case 'places:list': case 'people:list': case 'days:list': return <span className="th-rows" style={{ width: 52 * s }}><i /><i /><i /></span>;
    case 'photos:single': return <span className="th-one" style={{ width: 58 * s, height: 42 * s }} />;
    case 'route:map': return <svg width={60 * s} height={40 * s} viewBox="0 0 60 40"><path d="M8 30 26 12 40 24 54 8" fill="none" stroke="var(--accent)" strokeWidth="3" strokeDasharray="5 4" /><circle cx="8" cy="30" r="4" fill="#1c1c1a" /><circle cx="54" cy="8" r="4" fill="var(--accent)" /></svg>;
    case 'route:line': case 'days:journey': return <svg width={60 * s} height={30 * s} viewBox="0 0 60 30"><path d="M6 15h48" stroke="#d6d4cc" strokeWidth="3" /><circle cx="6" cy="15" r="5" fill="#1c1c1a" /><circle cx="30" cy="15" r="5" fill="var(--accent)" /><circle cx="54" cy="15" r="5" fill="var(--accent)" /></svg>;
    case 'budget:ring': return <svg width={56 * s} height={56 * s} viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" fill="none" stroke="#5b6fd6" strokeWidth="5" strokeDasharray="40 100" transform="rotate(-90 18 18)" /><circle cx="18" cy="18" r="14" fill="none" stroke="#e0864a" strokeWidth="5" strokeDasharray="28 100" strokeDashoffset="-41" transform="rotate(-90 18 18)" /><circle cx="18" cy="18" r="14" fill="none" stroke="#2f9e8f" strokeWidth="5" strokeDasharray="17 100" strokeDashoffset="-70" transform="rotate(-90 18 18)" /></svg>;
    case 'budget:bars': return <span className="th-bars" style={{ width: 56 * s }}><i style={{ width: '50%', background: '#5b6fd6' }} /><i style={{ width: '30%', background: '#e0864a' }} /><i style={{ width: '20%', background: '#2f9e8f' }} /></span>;
    case 'people:avatars': return <span className="th-av" style={{ transform: `scale(${s})` }}><i /><i /><i /></span>;
    default: return <b className="th-num" style={{ fontSize: 30 * s }}>·</b>;
  }
}
