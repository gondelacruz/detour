import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconCal, IconList } from '../components/Icons';
import { Picture } from '../components/Picture';
import { useAccount } from '../lib/account';
import { buildCalendar, CalCell, CalTrip, nextLongWeekend } from '../lib/calendar';
import { parse, rangeText, todayIso } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { daysOf, Trip, useTrips } from '../lib/trips';

const MONTHS_SHOWN = 12;

/** Board: every trip on a calendar (or in a list), the free days to fill, and the trips that have no dates yet. */
export default function Board() {
  const [view, setView] = useState<'cal' | 'list'>(() => (localStorage.getItem('detour.v2.boardView') === 'list' ? 'list' : 'cal'));
  const choose = (v: 'cal' | 'list') => { setView(v); localStorage.setItem('detour.v2.boardView', v); };
  const trips = useTrips();
  const dated = trips.filter((t) => t.dates).sort((a, b) => a.dates!.start.localeCompare(b.dates!.start));
  const undated = trips.filter((t) => !t.dates);
  return (
    <>
      <div className="between" style={{ padding: '16px 16px 10px' }}>
        <div className="seg-toggle" role="group" aria-label="View">
          <button className={view === 'cal' ? 'on' : ''} aria-pressed={view === 'cal'} onClick={() => choose('cal')}><IconCal />Calendar</button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => choose('list')}><IconList />List</button>
        </div>
        <Link to="/add" className="btn"><span style={{ fontSize: 18, lineHeight: 1 }}>+</span>Add trip</Link>
      </div>
      <div className="page scroll">
        {view === 'cal' ? <CalendarView trips={dated} /> : <ListView trips={dated} />}
        <h2 className="serif" style={{ fontSize: 22, margin: '26px 2px 4px' }}>No dates yet</h2>
        <p className="small muted" style={{ margin: '0 2px 12px' }}>Ideas and trips still taking shape.</p>
        {undated.length ? (
          <div className="nodates">
            {undated.map((t) => (
              <Link key={t.id} to={`/trip/${t.id}`} className="card nd-card">
                <Picture name={t.destination?.name || t.vibe?.feelings[0] || t.title} country={t.destination?.country} />
                <div className="body">
                  <b className="serif" style={{ display: 'block', fontSize: 16 }}>{t.title}</b>
                  <span className="small muted">{undatedLine(t)}</span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <Link to="/add" className="empty-board" style={{ display: 'block' }}>
            <b className="serif" style={{ fontSize: 18 }}>Somewhere, someday?</b>
            <p className="small muted" style={{ marginTop: 4 }}>Add a trip without dates. It waits here until you pick them.</p>
          </Link>
        )}
      </div>
    </>
  );
}

function undatedLine(t: Trip) {
  const who = t.people.length > 1 ? ` · with ${t.people.filter((p) => !p.me).map((p) => p.name).join(', ')}` : '';
  if (t.dateLimits?.months.length) return `${t.dateLimits.months.join(', ')}${who}`;
  if (!t.destination) return `No destination yet${who}`;
  return `Dates to pick${who}`;
}

function CalendarView({ trips }: { trips: Trip[] }) {
  const account = useAccount();
  const navigate = useNavigate();
  const holidays = useHolidays(account.homeCountry, account.ready);
  const today = todayIso();
  const calTrips: CalTrip[] = trips.map((t) => ({ id: t.id, title: t.title, start: t.dates!.start, end: t.dates!.end, link: true, picture: t.destination?.name }));
  const holidayMap = useMemo(() => new Map(holidays.list.map((h) => [h.date, h.name])), [holidays.list]);
  const months = useMemo(() => buildCalendar(today, MONTHS_SHOWN, holidayMap, calTrips), [today, holidayMap, JSON.stringify(calTrips)]);
  const idea = useMemo(() => nextLongWeekend(today, holidays.list, calTrips), [today, holidays.list, JSON.stringify(calTrips)]);
  const tripOf = (id: string) => trips.find((t) => t.id === id)!;
  const addFrom = (date: string) => navigate(`/add?from=${date}`);
  return (
    <>
      {idea && (
        <Link to={`/add?from=${idea.start}&to=${idea.end}`} className="card idea">
          <span className="idea-day">{parse(idea.holiday.date).getDate()}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 14 }}>Long weekend idea</b>
            <span className="small muted">{idea.text}</span>
          </span>
          <span className="small" style={{ fontWeight: 600, color: 'var(--green)' }}>Plan it</span>
        </Link>
      )}
      <div className="legend">
        <span><i style={{ width: 14, height: 10, border: '1.5px dashed #9cc7b0', borderRadius: 4, background: '#f1f7f3' }} />Free weekend · tap to add a trip</span>
        {holidays.country && <span><i style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--red)' }} />Holiday ({holidays.country})</span>}
      </div>
      <div className="months">
        {months.map((m) => (
          <section key={m.key} className="month" aria-label={m.title}>
            <h2>{m.title}</h2>
            <div className="wk" aria-hidden="true"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
            <div className="grid7">
              {m.cells.map((c) => <Cell key={c.key} c={c} trip={c.kind === 'trip' ? tripOf(c.trip.id) : undefined} onAdd={addFrom} />)}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function Cell({ c, trip, onAdd }: { c: CalCell; trip?: Trip; onAdd: (date: string) => void }) {
  if (c.kind === 'empty') return <span className="c" aria-hidden="true" />;
  if (c.kind === 'trip') {
    return (
      <Link to={`/trip/${c.trip.id}`} className="c tc" aria-label={`${c.trip.title}, ${c.date}`}>
        {c.segment && (
          <span className="strip" style={{ width: `calc(${c.segment.length * 100}% - 2px)` }}>
            <Picture name={trip?.destination?.name || c.trip.title} country={trip?.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
            <span className="strip-txt">{c.segment.title && <b>{c.segment.title}</b>}{c.segment.sub && <small>{c.segment.sub}</small>}</span>
          </span>
        )}
      </Link>
    );
  }
  const cls = `c${c.past ? ' p' : ''}${c.holiday ? ' h' : ''}${c.today ? ' td' : ''}${c.free ? ` free${c.free.left ? ' fl' : ''}${c.free.right ? ' fr' : ''}` : ''}`;
  if (c.free) {
    return (
      <button className={cls} onClick={() => onAdd(c.date)} aria-label={`Add a trip from ${c.date}${c.holiday ? ` (${c.holiday})` : ''}`} title={c.holiday}>
        {c.day}{c.free.tag && <span className="addtag" aria-hidden="true">{c.free.tag}</span>}
      </button>
    );
  }
  return <span className={cls} title={c.holiday}>{c.day}</span>;
}

function ListView({ trips }: { trips: Trip[] }) {
  if (!trips.length) {
    return (
      <Link to="/add" className="empty-board" style={{ display: 'block' }}>
        <b className="serif" style={{ fontSize: 18 }}>No trips planned yet</b>
        <p className="small muted" style={{ marginTop: 4 }}>Add one, or tap a free weekend on the calendar.</p>
      </Link>
    );
  }
  return (
    <>
      <h2 className="serif" style={{ fontSize: 22, margin: '2px 2px 10px' }}>Coming up</h2>
      {trips.map((t) => (
        <Link key={t.id} to={`/trip/${t.id}`} className="card listcard">
          <Picture name={t.destination?.name || t.title} country={t.destination?.country} />
          <span style={{ minWidth: 0, paddingTop: 6 }}>
            <span className="k" style={{ color: 'var(--green)' }}>{daysOf(t)} days</span>
            <b className="serif" style={{ display: 'block', fontSize: 19, margin: '2px 0 4px' }}>{t.title}</b>
            <span className="small muted">{rangeText(t.dates!.start, t.dates!.end)} · {t.people.map((p) => p.name).join(', ')}</span>
          </span>
        </Link>
      ))}
    </>
  );
}
