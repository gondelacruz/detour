import { useEffect, useState } from 'react';
import { setOpenDay } from '../lib/heroDay';
import { Link, useOutletContext } from 'react-router-dom';
import { IconBack, IconBed, IconCheck, IconClock, IconMap, IconPencil, IconPlus, IconSpark } from '../components/Icons';
import { DayEditor } from './DayEditor';
import { ItinerariesLink } from '../components/UseOnTrip';
import { itineraryQuery } from '../lib/applyPlan';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ApiError, itineraryDocument } from '../lib/api';
import { daysBetween, longDate, parse } from '../lib/dates';
import { dateOfDay, fromDoc, mapsLink, moveItem, NOT_A_SPOT, PARTS, sortItems, stopRanges } from '../lib/schedule';
import { Day, DayItem, daysOf, PartOfDay, Trip, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KIND_LABEL: Record<string, string> = { walk: 'Walk', sight: 'Sight', view: 'View', market: 'Market', museum: 'Museum', food: 'Food', trip: 'Day trip', travel: 'Getting there', free: 'Free time', stay: 'Hotel', relax: 'Slow time', note: 'Note', flight: 'Flight' };

/** The days of the trip: one day at a time, its spots in order on a dashed line, each one to move, time or remove. */
export default function Schedule() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const [error, setError] = useState('');
  const [dayIndex, setDayIndex] = useState<number | null>(null);   // null: all the days, one under the other
  // The map at the top shows the open day's spots
  useEffect(() => { setOpenDay(trip.id, dayIndex); return () => setOpenDay(trip.id, null); }, [trip.id, dayIndex]);
  const [open, setOpen] = useState<DayItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);     // the open day in edit mode: its slots to fill and drag between

  if (!trip.destination || !trip.plan?.stops.length) {
    return <div className="empty-board"><b className="serif" style={{ fontSize: 18 }}>Pick a destination first</b><p className="small muted" style={{ marginTop: 4 }}>The days are planned from where you go. <Link to={`/trip/${trip.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to the trip</Link></p></div>;
  }

  async function make() {
    setMaking(true); setError('');
    try {
      const doc = await itineraryDocument({ trip_id: trip.id, title: trip.title, stops: trip.plan!.stops.map((s) => ({ name: s.name, nights: s.nights })), depart: trip.dates?.start, people: trip.people.length });
      updateTrip(trip.id, (t) => ({ ...t, schedule: fromDoc(doc) }));
      setDayIndex(null);
      toast('The days are planned. Change anything you like.');
    } catch (err) {
      setError(err instanceof ApiError ? (err.status === 400 ? `${err.message}. Detour doesn't have a city guide for it yet.` : err.message) : 'That took too long or the connection dropped. Try again.');
    } finally {
      setMaking(false);
    }
  }

  const s = trip.schedule;
  if (!s) {
    return (
      <div className="plan-days">
        <span className="bubble-ico" style={{ width: 46, height: 46 }}><IconSpark /></span>
        <h2 className="serif" style={{ fontSize: 24, margin: '12px 0 6px' }}>Plan the days</h2>
        <p className="muted" style={{ fontSize: 14, lineHeight: 1.45 }}>A day-by-day plan for {trip.plan.stops.map((x) => x.name).join(', ')}{trip.dates ? `, from ${longDate(trip.dates.start)}` : ''}, from Detour's city guides. Move, add or remove anything after.</p>
        {error && <p className="small" role="alert" style={{ color: 'var(--red)', marginTop: 10 }}>{error}</p>}
        <button className="btn big" style={{ marginTop: 16 }} disabled={making} onClick={make}>{making ? 'Planning… a new city can take a minute' : 'Plan the days'}</button>
        <ExploreItineraries trip={trip} />
      </div>
    );
  }

  const days = s.days;
  const setDays = (next: Day[]) => updateTrip(trip.id, (t) => ({ ...t, schedule: { ...t.schedule!, days: next } }));
  const wanted = trip.dates ? daysBetween(trip.dates.start, trip.dates.end) + 1 : days.length;
  const outOfDate = wanted !== days.length && (
    <div className="card missing"><span style={{ flex: 1 }} className="small">Your dates have {wanted} days now; this plan has {days.length}.</span><button className="btn" style={{ padding: '8px 12px' }} disabled={making} onClick={() => confirm('Plan the days again? Changes you made to the schedule are replaced.') && make()}>{making ? 'Planning…' : 'Plan again'}</button></div>
  );
  if (dayIndex === null) {
    return (
      <>
        {outOfDate}
        <DayByDay trip={trip} days={days} onOpen={(i, edit) => { setDayIndex(i); setEditing(!!edit); document.querySelector('.page')?.scrollTo({ top: 0 }); }} />
        <ExploreItineraries trip={trip} />
        <button className="btn ghost small" style={{ margin: '18px auto 0', display: 'flex', textDecoration: 'underline' }} disabled={making} onClick={() => confirm('Plan all the days again? Changes you made are replaced.') && make()}>{making ? 'Planning…' : 'Plan the days again'}</button>
        {error && <p className="small" role="alert" style={{ color: 'var(--red)', textAlign: 'center' }}>{error}</p>}
      </>
    );
  }
  const di = Math.min(dayIndex, days.length - 1);
  const day = days[di];
  const date = dateOfDay(trip, di);
  const items = sortItems(day?.items || []);
  const setItem = (id: string, patch: Partial<DayItem>) => setDays(days.map((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })));
  const removeItem = (id: string) => setDays(days.map((d) => ({ ...d, items: d.items.filter((i) => i.id !== id) })));
  const addItem = (item: Omit<DayItem, 'id'>) => setDays(days.map((d) => (d.id === day.id ? { ...d, items: [...d.items, { ...item, id: uid() }] } : d)));
  const tips = s.tips.filter((t) => t.stop === day?.stop).slice(0, 3);
  const used = new Set(days.flatMap((d) => d.items.map((i) => i.name.toLowerCase())));
  const pool = (s.pool[day?.stop] || []).filter((p) => !used.has(p.name.toLowerCase()));
  const saved = (trip.places || []).filter((p) => (!p.stop || p.stop === day?.stop) && !used.has(p.name.toLowerCase()));

  return (
    <>
      {outOfDate}
      <button className="all-days" onClick={() => setDayIndex(null)}><IconBack />All days</button>
      <div className="day-strip scroll" role="tablist" aria-label="Days">
        {days.map((d, i) => {
          const dd = dateOfDay(trip, i);
          return (
            <button key={d.id} role="tab" aria-selected={i === di} className={`day-chip${i === di ? ' on' : ''}`} onClick={() => setDayIndex(i)}>
              <small>{dd ? DOW[parse(dd).getDay()] : 'Day'}</small><b>{dd ? parse(dd).getDate() : i + 1}</b><small>{d.stop}</small>
            </button>
          );
        })}
      </div>
      {day && (
        <>
          <div className="day-head">
            <span className="k" style={{ color: 'var(--accent)' }}>Day {di + 1}{date ? ` · ${longDate(date)}` : ''} · {day.stop}</span>
            <div className="day-title">
              <h2 className="serif">{day.title}</h2>
              <button className={`day-edit${editing ? ' on' : ''}`} aria-pressed={editing} aria-label={editing ? 'Done editing the day' : 'Edit the day'} onClick={() => setEditing(!editing)}>
                {editing ? <><IconCheck size={15} />Done</> : <IconPencil />}
              </button>
            </div>
          </div>
          {editing ? (
            <DayEditor trip={trip} day={day} date={date} days={days} pool={pool} saved={saved} onOpen={setOpen}
              setItems={(next) => setDays(days.map((d) => (d.id === day.id ? { ...d, items: next } : d)))} />
          ) : <>
          <ol className="timeline">
            {items.map((it, n) => {
              const spot = !NOT_A_SPOT.has(it.kind);
              return (
                <li key={it.id} className={spot ? 'spot' : 'quiet'}>
                  <span className="tl-dot" aria-hidden="true">{spot ? items.slice(0, n + 1).filter((x) => !NOT_A_SPOT.has(x.kind)).length : ''}</span>
                  <button className="tl-card" onClick={() => setOpen(it)}>
                    {spot && <Picture name={it.name} country={day.stop} alt="" style={{ width: 74, height: 74, borderRadius: 14, flex: 'none' }} />}
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="small" style={{ color: 'var(--accent)', fontWeight: 700 }}>{it.time || it.when}{it.hours ? ` · ${it.hours} h` : ''}</span>
                      <b style={{ display: 'block', fontSize: 15, margin: '1px 0 2px' }}>{it.name}</b>
                      <span className="small muted" style={{ display: 'block' }}>{[KIND_LABEL[it.kind], it.area].filter(Boolean).join(' · ')}</span>
                      {it.note && <span className="small" style={{ display: 'block', marginTop: 4, color: '#4a4944' }}>{it.note}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {!items.length && <p className="small muted" style={{ margin: '4px 2px 10px' }}>A free day. Add something, or keep it slow.</p>}
          <button className="find-more" style={{ marginTop: 6 }} onClick={() => setAdding(true)}><IconPlus />Add to day {di + 1}</button>
          </>}
          {tips.length > 0 && (
            <div className="card tips">
              <span className="k">Good to know in {day.stop}</span>
              {tips.map((t) => <p key={t.text}>{t.text}</p>)}
            </div>
          )}
        </>
      )}
      {open && <ItemSheet trip={trip} item={open} days={days} onClose={() => setOpen(null)}
        onSave={(patch) => { setItem(open.id, patch); setOpen(null); }}
        onMove={(to) => { setDays(moveItem(days, open.id, to)); setOpen(null); toast('Moved'); }}
        onRemove={() => { removeItem(open.id); setOpen(null); }} stop={day.stop} />}
      {adding && (
        <Sheet title={`Add to day ${di + 1}`} onClose={() => setAdding(false)}>
          {saved.length > 0 && <span className="k">Your places</span>}
          <div className="pick-list">
            {saved.map((p) => <button key={p.id} onClick={() => { addItem({ when: 'Afternoon', kind: p.kind || 'sight', name: p.name, area: p.area, note: p.note, placeId: p.id }); setAdding(false); }}><Picture name={p.name} country={day.stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{p.via || p.area || 'Saved'}</span></span><IconPlus /></button>)}
          </div>
          {pool.length > 0 && <span className="k" style={{ display: 'block', marginTop: 12 }}>From the {day.stop} guide</span>}
          <div className="pick-list">
            {pool.slice(0, 12).map((p) => <button key={p.name} onClick={() => { addItem({ when: 'Afternoon', kind: p.kind || 'sight', name: p.name, area: p.area, hours: p.hours, note: p.note }); setAdding(false); }}><Picture name={p.name} country={day.stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ')}</span></span><IconPlus /></button>)}
          </div>
          <OwnItem onAdd={(name, when) => { addItem({ when, kind: 'sight', name }); setAdding(false); }} />
        </Sheet>
      )}
    </>
  );
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const KIND_DOT: Record<string, string> = { sight: '#4a91b5', museum: '#7e6fc4', walk: '#5aa079', view: '#dca03f', market: '#e0864a', food: '#d8695d', trip: '#3f9a9a', travel: '#8a887f', free: '#b5b3aa', stay: '#8a887f', relax: '#b5b3aa', note: '#b5b3aa', flight: '#8a887f' };
const short = (iso: string) => { const d = parse(iso); return `${d.getDate()} ${MON[d.getMonth()]}`; };

/** All the days, one under the other, grouped by where you sleep: the day's number, its date and name, what is in it, and the
    night's bed. As on the current site's itinerary; a day opens to be changed. */
function DayByDay({ trip, days, onOpen }: { trip: Trip; days: Day[]; onOpen: (i: number, edit?: boolean) => void }) {
  const ranges = stopRanges(trip);
  const stays = (trip.bookings || []).filter((b) => b.kind === 'stay');
  const areaOf = (stop: string) => (trip.schedule?.stay || []).filter((x) => x.stop === stop).map((x) => x.area).slice(0, 1)[0];
  let lastStop = '';
  return (
    <div className="dbd">
      <h2 className="serif dbd-title">Day by day</h2>
      {days.map((d, i) => {
        const date = dateOfDay(trip, i);
        const head = d.stop !== lastStop;
        lastStop = d.stop;
        const r = ranges.find((x) => x.name === d.stop);
        const bed = stays.find((b) => b.to === d.stop && (!b.date || !date || (b.date <= date && (!b.until || date < b.until))));
        const lastDay = i === days.length - 1;
        const area = areaOf(d.stop);
        const items = sortItems(d.items).filter((it) => it.kind !== 'stay');
        return (
          <div key={d.id}>
            {head && (
              <div className="dbd-stop">
                <b>{d.stop}</b>
                {r && <span>{r.nights} night{r.nights === 1 ? '' : 's'}{r.checkin && r.checkout ? ` · ${short(r.checkin)} – ${short(r.checkout)}` : ''}</span>}
                <i />
              </div>
            )}
            <div className="dbd-wrap">
            <button className="dbd-edit" aria-label={`Edit day ${i + 1}`} onClick={() => onOpen(i, true)}><IconPencil /></button>
            <button className="dbd-day" onClick={() => onOpen(i)} aria-label={`Day ${i + 1}: ${d.title}. Open the day`}>
              <span className="dbd-num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <span className="dbd-body">
                {date && <span className="dbd-date">{DOW[parse(date).getDay()]} {parse(date).getDate()} {MON[parse(date).getMonth()]}</span>}
                <span className="dbd-name">{d.title}</span>
                {items.length > 0 && (
                  <ul>
                    {items.map((it) => (
                      <li key={it.id}><i style={{ background: KIND_DOT[it.kind] || '#4a91b5' }} /><span>{it.time ? `${it.time} · ` : ''}{it.name}</span>{it.area && <small>{it.area}</small>}</li>
                    ))}
                  </ul>
                )}
                {!lastDay && (
                  <span className="dbd-bed"><IconBed />{bed ? bed.title || 'Booked' : `No hotel added yet${area ? ` · try ${area}` : ''}`}</span>
                )}
              </span>
            </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Other ways to spend these days: Explore, asked for itineraries in the same place, each one to use on this trip */
function ExploreItineraries({ trip }: { trip: Trip }) {
  return (
    <ItinerariesLink q={itineraryQuery(trip)} forId={trip.id}
      sub={`Other ways to spend ${daysOf(trip) ? `these ${daysOf(trip)} days` : 'the trip'} in ${trip.destination?.name}. Use one whole, or just a day.`} />
  );
}

function OwnItem({ onAdd }: { onAdd: (name: string, when: PartOfDay) => void }) {
  const [name, setName] = useState('');
  const [when, setWhen] = useState<PartOfDay>('Afternoon');
  return (
    <form style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd(name.trim(), when); }}>
      <label className="k" htmlFor="own-item">Something else</label>
      <input id="own-item" className="field" style={{ marginTop: 6 }} placeholder="e.g. Dinner at Ana's friend's" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>{PARTS.map((p) => <button type="button" key={p} className={`chip${when === p ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={when === p} onClick={() => setWhen(p)}>{p}</button>)}</div>
      <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
    </form>
  );
}

function ItemSheet({ trip, item, days, stop, onClose, onSave, onMove, onRemove }: {
  trip: Trip; item: DayItem; days: Day[]; stop: string; onClose: () => void; onSave: (p: Partial<DayItem>) => void; onMove: (dayId: string) => void; onRemove: () => void;
}) {
  const [when, setWhen] = useState<PartOfDay>(item.when);
  const [time, setTime] = useState(item.time || '');
  const [note, setNote] = useState(item.note || '');
  const current = days.findIndex((d) => d.items.some((i) => i.id === item.id));
  return (
    <Sheet title={item.name} onClose={onClose}>
      {!NOT_A_SPOT.has(item.kind) && <Picture name={item.name} country={stop} style={{ height: 170, borderRadius: 18, marginBottom: 12 }} />}
      {item.area && <p className="small muted" style={{ marginBottom: 10 }}>{item.area}</p>}
      <a className="btn line" style={{ marginBottom: 14 }} href={mapsLink(item.name, item.area || stop)} target="_blank" rel="noreferrer"><IconMap />Open in Google Maps</a>
      <span className="k">When</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0 10px' }}>{PARTS.map((p) => <button key={p} className={`chip${when === p ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={when === p} onClick={() => setWhen(p)}>{p}</button>)}</div>
      <label className="row small" style={{ gap: 8, marginBottom: 12 }}><IconClock />At a set time (a booking)<input type="time" className="field" style={{ width: 120, padding: '8px 10px' }} value={time} onChange={(e) => setTime(e.target.value)} /></label>
      <label className="k" htmlFor="item-note">Note</label>
      <textarea id="item-note" className="field" rows={2} style={{ marginTop: 6 }} value={note} onChange={(e) => setNote(e.target.value)} />
      <span className="k" style={{ display: 'block', marginTop: 12 }}>Move to another day</span>
      <div className="day-strip scroll" style={{ margin: '8px 0 14px', padding: 0 }}>
        {days.map((d, i) => <button key={d.id} className={`day-chip${i === current ? ' on' : ''}`} disabled={i === current} onClick={() => onMove(d.id)}><small>Day</small><b>{i + 1}</b><small>{d.stop}</small></button>)}
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={onRemove}>Remove</button>
        <button className="btn" onClick={() => onSave({ when, time: time || undefined, note: note || undefined })}>Save</button>
      </div>
      {trip.schedule?.ai.includes(stop) && <p className="small muted" style={{ marginTop: 10 }}>The {stop} guide was written by an AI model. Check opening times before you go.</p>}
    </Sheet>
  );
}
