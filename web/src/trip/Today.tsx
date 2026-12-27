import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { longDate } from '../lib/dates';
import { slotOf } from '../lib/schedule';
import { directionsLink, todayOf, TodayInfo } from '../lib/today';
import { Booking, DayItem, Trip, updateTrip } from '../lib/trips';
import { IconBed, IconCheck, IconMap, IconPlane, IconTicket, IconTrain } from '../components/Icons';

// The top of the trip while it is on (and the evening before): what is next, today's tickets with their codes, where you sleep
// tonight and a look at tomorrow. Everything comes from the trip kept on this phone, so it works with no signal.

/** The trip today, worked out again every minute so "next" moves on by itself. */
export function useToday(trip: Trip): TodayInfo | null {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(t); }, []);
  return todayOf(trip, now);
}

const ticketIcon = (b: Booking) => (b.kind === 'stay' ? <IconBed /> : b.kind === 'flight' ? <IconPlane /> : b.kind === 'train' || b.kind === 'bus' ? <IconTrain /> : <IconTicket />);
const whenOf = (it: DayItem) => it.time || slotOf(it);

export function Today({ trip }: { trip: Trip }) {
  const info = useToday(trip);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  if (!info) return null;
  const done = new Set(trip.doneItems || []);
  const tick = (id: string) => updateTrip(trip.id, (t) => {
    const has = (t.doneItems || []).includes(id);
    return { ...t, doneItems: has ? t.doneItems!.filter((x) => x !== id) : [...(t.doneItems || []), id] };
  });
  // The evening before: what tomorrow starts with
  const eve = info.index === -1;
  const first = eve ? todayOf(trip, new Date(0), trip.dates!.start) : null;
  const tickets = eve ? first!.tickets : info.tickets;
  const next = info.next;
  const rest = info.items.filter((it) => it.id !== next?.id);

  return (
    <section className="today" aria-label="Today">
      <div className="today-top">
        <span className="k">{eve ? 'Tomorrow' : `Day ${info.index + 1} of ${info.total}`} · {eve ? first!.stop : info.stop}</span>
        <b className="serif">{eve ? 'Your trip starts tomorrow' : info.day?.title || longDate(info.date)}</b>
        {!online && <small className="today-off">You're offline. Everything here is saved on this phone.</small>}
      </div>

      {next && !eve && (
        <div className="today-next">
          <span className="today-when">Next · {whenOf(next)}</span>
          <b>{next.name}</b>
          {(next.area || next.note) && <small>{[next.area, next.note].filter(Boolean).join(' · ')}</small>}
          <div className="today-acts">
            {next.kind !== 'flight' && <a className="btn" href={directionsLink(next.name, next.area || info.stop)} target="_blank" rel="noreferrer"><IconMap size={15} /> Directions</a>}
            <button className="btn ghost" onClick={() => tick(next.id)}><IconCheck size={14} /> Done</button>
          </div>
        </div>
      )}
      {!next && !eve && info.items.length > 0 && <p className="today-calm small">That's the day done. {info.tomorrow ? `Tomorrow: ${info.tomorrow.title}.` : ''}</p>}

      {tickets.length > 0 && (
        <div className="today-block">
          <span className="k">{eve ? 'Tickets for tomorrow' : 'Tickets today'}</span>
          {tickets.map(({ booking: b, what, time }, i) => (
            <div key={`${b.id}-${i}`} className="today-ticket">
              <span className="ico">{ticketIcon(b)}</span>
              <span className="today-ticket-txt"><b>{what}</b><small>{[time, b.kind === 'stay' ? b.title : b.from && b.to ? `${b.from} → ${b.to}` : ''].filter(Boolean).join(' · ')}</small></span>
              {b.code && <span className="today-code" aria-label={`Booking code ${b.code}`}>{b.code}</span>}
            </div>
          ))}
        </div>
      )}

      {!eve && rest.length > 0 && (
        <div className="today-block">
          <span className="k">The rest of today</span>
          <ul className="today-list">
            {rest.map((it) => (
              <li key={it.id} className={done.has(it.id) ? 'done' : ''}>
                <button className="today-tick" aria-pressed={done.has(it.id)} aria-label={`${done.has(it.id) ? 'Not done' : 'Done'}: ${it.name}`} onClick={() => tick(it.id)}>{done.has(it.id) && <IconCheck size={12} />}</button>
                <span className="today-item"><b>{it.name}</b><small>{whenOf(it)}{it.area ? ` · ${it.area}` : ''}</small></span>
                {it.kind !== 'flight' && <a className="today-go" href={directionsLink(it.name, it.area || info.stop)} target="_blank" rel="noreferrer" aria-label={`Directions to ${it.name}`}><IconMap size={15} /></a>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {info.tonight && (
        <a className="today-bed" href={directionsLink(info.tonight.address || info.tonight.title, info.tonight.address ? '' : info.tonight.to || info.stop)} target="_blank" rel="noreferrer">
          <span className="ico"><IconBed /></span>
          <span className="today-ticket-txt"><small>Tonight</small><b>{info.tonight.title}</b>{info.tonight.address && <small>{info.tonight.address}</small>}</span>
          {info.tonight.code ? <span className="today-code">{info.tonight.code}</span> : <IconMap size={16} />}
        </a>
      )}

      <div className="today-foot">
        {!eve && info.tomorrow && <span className="small muted">Tomorrow: {info.tomorrow.title}</span>}
        <Link to={`/trip/${trip.id}/schedule`} className="link-btn">The whole plan</Link>
      </div>
    </section>
  );
}

/** A line on the Board for a trip that is on: where you are and what is next. */
export function OnNow({ trip }: { trip: Trip }) {
  const info = useToday(trip);
  if (!info) return null;
  const eve = info.index === -1;
  return (
    <Link to={`/trip/${trip.id}`} className="on-now card">
      <span className="on-dot" aria-hidden="true" />
      <span className="on-txt">
        <small>{eve ? `${trip.title} starts tomorrow` : `${trip.title} · day ${info.index + 1} of ${info.total}`}</small>
        <b>{eve ? 'See tomorrow\'s tickets' : info.next ? `Next: ${info.next.name}${info.next.time ? ` at ${info.next.time}` : ''}` : info.tonight ? `Tonight: ${info.tonight.title}` : `In ${info.stop}`}</b>
      </span>
      <span className="muted">›</span>
    </Link>
  );
}
