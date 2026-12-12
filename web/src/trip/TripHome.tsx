import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { IconCheck, IconClose, IconDown, IconExpand, IconPencil, IconPlus, IconShrink, IconUp } from '../components/Icons';
import { Journey } from '../components/Journey';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { picturesOf } from '../lib/pictures';
import { daysBetween, longDate, rangeText, todayIso } from '../lib/dates';
import { journeyNodes } from '../lib/schedule';
import { Block, BlockType, daysOf, defaultBlocks, Person, Trip, uid, updateTrip } from '../lib/trips';
import { PickDates } from '../screens/AddTrip';
import { FindDestination } from './FindDestination';
import { TripContext } from './TripLayout';

const AVATARS = ['#2f7a55', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];
const BLOCK_NAMES: Record<BlockType, string> = {
  hero: 'Cover', countdown: 'Countdown', route: 'Map of the route', highlights: 'Highlights', note: 'Note', photos: 'Photos', budget: 'Budget', people: 'Who is going', days: 'The journey',
};

/** The trip's home: a vision board made of blocks the group can move, resize, remove and add. */
export default function TripHome() {
  const { trip } = useOutletContext<TripContext>();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pickingDates, setPickingDates] = useState(false);
  const blocks = trip.board.blocks;
  const setBlocks = (next: Block[]) => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, blocks: next } }));
  const change = (id: string, patch: Partial<Block>) => setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (i: number, by: number) => { const next = [...blocks]; const [b] = next.splice(i, 1); next.splice(Math.max(1, Math.min(next.length, i + by)), 0, b); setBlocks(next); };
  return (
    <div className="tboard">
      {!trip.destination && <FindDestination trip={trip} />}
      <Missing trip={trip} onPickDates={() => setPickingDates(true)} />
      <div className={`board-grid${editing ? ' editing' : ''}`}>
        {blocks.map((b, i) => (
          <div key={b.id} className={`blk ${b.size} blk-${b.type}${b.type === 'hero' ? ' hero-blk' : ''}`}>
            {b.type === 'hero' && (
              <button className="board-pencil" aria-label={editing ? 'Done editing the board' : 'Edit the board'} aria-pressed={editing} onClick={() => setEditing(!editing)}>
                {editing ? <IconCheck size={18} /> : <IconPencil />}
              </button>
            )}
            {editing && b.type !== 'hero' && (
              <div className="blk-ctrl" role="group" aria-label={BLOCK_NAMES[b.type]}>
                {i > 1 && <button aria-label={`Move ${BLOCK_NAMES[b.type]} up`} onClick={() => move(i, -1)}><IconUp /></button>}
                {i < blocks.length - 1 && <button aria-label={`Move ${BLOCK_NAMES[b.type]} down`} onClick={() => move(i, 1)}><IconDown /></button>}
                <button aria-label={b.size === 'full' ? `Make ${BLOCK_NAMES[b.type]} smaller` : `Make ${BLOCK_NAMES[b.type]} bigger`} onClick={() => change(b.id, { size: b.size === 'full' ? 'half' : 'full' })}>{b.size === 'full' ? <IconShrink /> : <IconExpand />}</button>
                <button className="x" aria-label={`Remove ${BLOCK_NAMES[b.type]}`} onClick={() => setBlocks(blocks.filter((x) => x.id !== b.id))}><IconClose /></button>
              </div>
            )}
            <BlockView block={b} trip={trip} editing={editing} onChange={(patch) => change(b.id, patch)} />
          </div>
        ))}
        {editing && (
          <button className="blk full add-blk" onClick={() => setAdding(true)}><IconPlus />Add a block</button>
        )}
      </div>
      {!blocks.length && (
        <button className="empty-board" style={{ width: '100%', background: 'none' }} onClick={() => setBlocks(defaultBlocks(trip))}>The board is empty. Tap to start it again.</button>
      )}
      {adding && (
        <div className="sheet-back" onClick={() => setAdding(false)}>
          <div className="sheet" role="dialog" aria-label="Add a block" onClick={(e) => e.stopPropagation()}>
            <h2 className="serif" style={{ fontSize: 22, marginBottom: 12 }}>Add a block</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8 }}>
              {(Object.keys(BLOCK_NAMES) as BlockType[]).filter((t) => t !== 'hero').map((type) => (
                <button key={type} className="chip" style={{ borderRadius: 14, padding: '14px 6px' }} onClick={() => {
                  setBlocks([...blocks, { id: uid(), type, size: type === 'note' || type === 'countdown' || type === 'budget' ? 'half' : 'full', items: type === 'highlights' ? [] : undefined, text: type === 'note' ? '' : undefined }]);
                  setAdding(false);
                }}>{BLOCK_NAMES[type]}</button>
              ))}
            </div>
          </div>
        </div>
      )}
      {pickingDates && <DatesSheet trip={trip} onClose={() => setPickingDates(false)} />}
    </div>
  );
}

/** What the trip still lacks besides a place (that has its own section): dates, and who is going. */
function Missing({ trip, onPickDates }: { trip: Trip; onPickDates: () => void }) {
  const lacks = [!trip.dates && 'dates', trip.peopleUnsure && 'who is going'].filter(Boolean) as string[];
  if (!lacks.length) return null;
  const limits = trip.dateLimits ? [...trip.dateLimits.limits.map((l) => (l === 'I can take some days off' && trip.dateLimits!.daysOff ? `${trip.dateLimits!.daysOff} days off` : l)), ...trip.dateLimits.months, trip.dateLimits.note].filter(Boolean) : [];
  return (
    <div className="card missing">
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: 'block', fontSize: 14 }}>Still to decide: {lacks.join(' and ')}</b>
        {limits.length > 0 && !trip.dates && <span className="small muted">{limits.join(' · ')}</span>}
      </span>
      {!trip.dates && <button className="btn" style={{ padding: '8px 14px' }} onClick={onPickDates}>Pick dates</button>}
    </div>
  );
}

function DatesSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [range, setRange] = useState({ start: '', end: '' });
  const [flexible, setFlexible] = useState(true);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet scroll" role="dialog" aria-label="Pick dates" onClick={(e) => e.stopPropagation()}>
        <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} onNext={() => {
          updateTrip(trip.id, (t) => {
            const next = { ...t, dates: { ...range, flexible }, dateLimits: undefined };
            const has = new Set(t.board.blocks.map((b) => b.type));
            const extra: Block[] = [];
            if (!has.has('countdown')) extra.push({ id: uid(), type: 'countdown', size: 'half' });
            if (!has.has('days')) extra.push({ id: uid(), type: 'days', size: 'full' });
            return { ...next, board: { ...t.board, blocks: [...t.board.blocks, ...extra] } };
          });
          onClose();
        }} />
      </div>
    </div>
  );
}

function BlockView({ block, trip, editing, onChange }: { block: Block; trip: Trip; editing: boolean; onChange: (p: Partial<Block>) => void }) {
  switch (block.type) {
    case 'hero': return <Hero trip={trip} />;
    case 'countdown': return <Countdown trip={trip} />;
    case 'route': return <Route trip={trip} />;
    case 'highlights': return <Highlights block={block} editing={editing} onChange={onChange} />;
    case 'note': return <Note block={block} editing={editing} onChange={onChange} />;
    case 'photos': return <Photos trip={trip} />;
    case 'budget': return <Budget trip={trip} />;
    case 'people': return <People trip={trip} />;
    case 'days': return <Days trip={trip} />;
  }
}

const placeOf = (t: Trip) => t.destination?.name || t.vibe?.saved?.[0] || t.vibe?.ideas?.[0]?.place || t.title;

function Hero({ trip }: { trip: Trip }) {
  const days = daysOf(trip);
  const togo = trip.dates ? daysBetween(todayIso(), trip.dates.start) : null;
  const kicker = [days ? `${days} days` : '', trip.people.length > 1 ? `${trip.people.length} of you` : '', togo && togo > 0 ? `${togo} days to go` : ''].filter(Boolean).join(' · ');
  return (
    <div className="hero" style={{ position: 'relative' }}>
      <Picture name={placeOf(trip)} country={trip.destination?.kind === 'city' ? trip.destination.country : undefined} style={{ position: 'absolute', inset: 0 }} />
      <div className="shade">
        {kicker && <span className="k" style={{ color: '#fff', opacity: .9 }}>{kicker}</span>}
        <b className="serif" style={{ display: 'block', fontSize: 32, lineHeight: 1.05, margin: '4px 0 6px' }}>{trip.title}</b>
        <div className="between">
          <span className="small">{trip.dates ? rangeText(trip.dates.start, trip.dates.end) : 'Dates to pick'}</span>
          <span className="row" style={{ gap: 0 }}>{trip.people.map((p, i) => <span key={p.id} className="avatar" title={p.name} style={{ width: 28, height: 28, fontSize: 11.5, background: AVATARS[i % AVATARS.length], border: '2px solid #fff', marginLeft: i ? -7 : 0 }}>{p.name[0]?.toUpperCase()}</span>)}</span>
        </div>
      </div>
    </div>
  );
}

function Countdown({ trip }: { trip: Trip }) {
  if (!trip.dates) return <div className="in empty-block">Pick dates to start the countdown.</div>;
  const n = daysBetween(todayIso(), trip.dates.start);
  return (
    <div className="in">
      <span className="k">Countdown</span>
      <b className="serif" style={{ display: 'block', fontSize: 40, lineHeight: 1.1, marginTop: 6 }}>{n > 0 ? n : n === 0 ? 'Today' : '—'}</b>
      <span className="small muted">{n > 0 ? `days until ${longDate(trip.dates.start)}` : n === 0 ? 'Have a great trip' : 'This trip has started'}</span>
    </div>
  );
}

/** The stops on a small drawn map: placed by their latitude and longitude, joined by a dashed line. */
function Route({ trip }: { trip: Trip }) {
  const stops = (trip.plan?.stops || []).filter((s) => s.lat != null && s.lon != null);
  if (stops.length < 2) return <div className="in"><span className="k">The route</span><p className="empty-block" style={{ marginTop: 6 }}>{trip.plan?.stops.map((s) => `${s.name} · ${s.nights} nights`).join(' → ') || 'Add places to see the route.'}</p></div>;
  const lats = stops.map((s) => s.lat!), lons = stops.map((s) => s.lon!);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const W = 320, H = 150, P = 30;
  const sx = (lon: number) => P + ((lon - minLon) / Math.max(maxLon - minLon, 0.5)) * (W - 2 * P);
  const sy = (lat: number) => H - P - ((lat - minLat) / Math.max(maxLat - minLat, 0.5)) * (H - 2 * P);
  const pts = stops.map((s) => [sx(s.lon!), sy(s.lat!)] as const);
  return (
    <div className="in">
      <span className="k">The route</span>
      <b className="serif" style={{ display: 'block', fontSize: 19, margin: '2px 0 4px' }}>{stops.map((s) => s.name).join(' → ')}</b>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxHeight: 190, display: 'block' }} role="img" aria-label={`Route: ${stops.map((s) => `${s.name}, ${s.nights} nights`).join('; ')}`}>
        <path d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')} fill="none" stroke="var(--green)" strokeWidth="2.5" strokeDasharray="6 6" />
        {pts.map(([x, y], i) => (
          <g key={stops[i].name}>
            <circle cx={x} cy={y} r={i === 0 ? 7 : 5.5} fill={i === 0 ? 'var(--orange)' : 'var(--green)'} stroke="#fff" strokeWidth="2" />
            <text x={x} y={y - 11} textAnchor="middle" fontSize="11" fontWeight="600" fill="currentColor">{stops[i].name} · {stops[i].nights}</text>
          </g>
        ))}
      </svg>
      <span className="small muted">Nights in each place</span>
    </div>
  );
}

function Highlights({ block, editing, onChange }: { block: Block; editing: boolean; onChange: (p: Partial<Block>) => void }) {
  const items = block.items || [];
  const [text, setText] = useState('');
  return (
    <div className="in">
      <span className="k">Highlights</span>
      {items.length ? (
        <ol style={{ margin: '8px 0 0', paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items.map((it, i) => (
            <li key={`${it}-${i}`} className="row" style={{ alignItems: 'flex-start', gap: 8, fontSize: 14 }}>
              <b className="serif" style={{ color: 'var(--red)', fontSize: 17, lineHeight: 1.1 }}>{i + 1}</b><span style={{ flex: 1 }}>{it}</span>
              {editing && <button className="btn ghost" style={{ padding: 0, fontSize: 16 }} aria-label={`Remove ${it}`} onClick={() => onChange({ items: items.filter((_, j) => j !== i) })}>×</button>}
            </li>
          ))}
        </ol>
      ) : !editing && <p className="empty-block" style={{ marginTop: 6 }}>What everyone wants to do. Tap the pencil on the cover to add some.</p>}
      {editing && (
        <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onChange({ items: [...items, text.trim()] }); setText(''); } }}>
          <label className="sr" htmlFor={`hl-${block.id}`}>Add a highlight</label>
          <input id={`hl-${block.id}`} className="field" style={{ padding: 9, fontSize: 14 }} placeholder="Add one" value={text} onChange={(e) => setText(e.target.value)} />
        </form>
      )}
    </div>
  );
}

function Note({ block, editing, onChange }: { block: Block; editing: boolean; onChange: (p: Partial<Block>) => void }) {
  if (editing) {
    return (
      <div className="in" style={{ background: '#fff8e1', height: '100%' }}>
        <label className="k" htmlFor={`note-${block.id}`}>Note</label>
        <textarea id={`note-${block.id}`} className="field" rows={4} style={{ marginTop: 6, fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 16 }} value={block.text || ''} placeholder="A dream for the trip…" onChange={(e) => onChange({ text: e.target.value })} />
      </div>
    );
  }
  return (
    <div className="in" style={{ background: '#fff8e1', color: '#1f1f1d', height: '100%' }}>
      {block.text ? <p className="serif" style={{ fontStyle: 'italic', fontSize: 18, lineHeight: 1.3 }}>"{block.text}"</p> : <p className="empty-block">A note for the group. Tap the pencil on the cover to write one.</p>}
    </div>
  );
}

function Photos({ trip }: { trip: Trip }) {
  const [urls, setUrls] = useState<string[] | null>(null);
  const title = trip.destination?.name;
  useEffect(() => { if (title) picturesOf(title, 6).then(setUrls); }, [title]);
  if (!title) return <div className="in empty-block">Photos come once there is a destination.</div>;
  return (
    <div className="in">
      <span className="k">The mood</span>
      <div className="collage">
        {(urls || []).slice(0, 5).map((u, i) => <Picture key={u} name={title} src={u} alt={`${title}, picture ${i + 1}`} className={`c${i}`} />)}
        {urls && !urls.length && <span className="empty-block" style={{ gridColumn: 'span 3' }}>No pictures found for {title}.</span>}
      </div>
    </div>
  );
}

function Budget({ trip }: { trip: Trip }) {
  const days = daysOf(trip) || 7;
  if (!trip.costs) return <div className="in"><span className="k">Budget each</span><p className="empty-block" style={{ marginTop: 6 }}>Shows once there is a destination.</p></div>;
  const parts = [
    { label: 'Stay', value: trip.costs.stay * Math.max(1, days - 1), color: '#5b6fd6' },
    { label: 'Food', value: trip.costs.food * days, color: '#e0864a' },
    { label: 'Getting around', value: trip.costs.transport * days, color: '#2f9e8f' },
  ];
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div className="in">
      <span className="k">Budget each</span>
      <b className="serif" style={{ display: 'block', fontSize: 28, margin: '4px 0 2px' }}>€{total.toLocaleString('en-GB')}</b>
      <span className="small muted">{days} days, without flights</span>
      <div style={{ display: 'flex', height: 8, borderRadius: 9, overflow: 'hidden', margin: '10px 0 8px' }}>
        {parts.map((p) => <i key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      {parts.map((p) => <div key={p.label} className="between small"><span className="row" style={{ gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: '50%', background: p.color }} />{p.label}</span><b>€{p.value.toLocaleString('en-GB')}</b></div>)}
    </div>
  );
}

function People({ trip }: { trip: Trip }) {
  const [editing, setEditing] = useState('');
  const save = (p: Person) => { updateTrip(trip.id, (t) => ({ ...t, people: t.people.some((x) => x.id === p.id) ? t.people.map((x) => (x.id === p.id ? p : x)) : [...t.people, p], peopleUnsure: false })); setEditing(''); };
  return (
    <div className="in">
      <div className="between"><span className="k">Who is going</span>{!editing && <button className="btn ghost small" style={{ padding: 0, color: 'var(--green)' }} onClick={() => setEditing('new')}>+ Add someone</button>}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        {trip.people.map((p, i) => editing === p.id ? <PersonForm key={p.id} person={p} nameLocked={p.me} onSave={save} onCancel={() => setEditing('')} /> : (
          <button key={p.id} className="row person-row" onClick={() => setEditing(p.id)} aria-label={`${p.name}: edit home city and passport`}>
            <span className="avatar" style={{ background: AVATARS[i % AVATARS.length], width: 34, height: 34, fontSize: 13 }}>{p.name[0]?.toUpperCase()}</span>
            <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}><b style={{ display: 'block', fontSize: 14 }}>{p.me && p.name !== 'You' ? `${p.name} (you)` : p.name}</b><span className="small muted">{personLine(p) || 'Add home city and passport'}</span></span>
            <IconPencil />
          </button>
        ))}
        {editing === 'new' && <PersonForm onSave={save} onCancel={() => setEditing('')} />}
        {trip.peopleUnsure && <span className="small muted">More may join</span>}
      </div>
    </div>
  );
}

function Days({ trip }: { trip: Trip }) {
  const nodes = journeyNodes(trip);
  if (!nodes.length) return <div className="in empty-block">The journey shows once the trip has a destination.</div>;
  return (
    <div className="in">
      <div className="between" style={{ marginBottom: 12 }}>
        <span>
          <span className="k">The journey</span>
          <b className="serif" style={{ display: 'block', fontSize: 20 }}>{trip.schedule ? `${trip.schedule.days.length} days, step by step` : nodes.map((n) => n.title).slice(0, 3).join(', ')}</b>
        </span>
        <Link to={`/trip/${trip.id}/schedule`} className="small" style={{ fontWeight: 600, color: 'var(--green)' }}>{trip.schedule ? 'Schedule' : 'Plan the days'}</Link>
      </div>
      <Journey nodes={nodes} />
    </div>
  );
}
