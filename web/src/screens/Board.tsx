import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconBack, IconNext, IconPlus, IconSearch, IconUser } from '../components/Icons';
import { Picture } from '../components/Picture';
import { useAccount } from '../lib/account';
import { buildCalendar, CalCell, CalTrip, nextLongWeekend } from '../lib/calendar';
import { daysBetween, parse, rangeText, todayIso } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { daysOf, Trip, useTrips } from '../lib/trips';

const MONTHS_SHOWN = 12;

type View = 'upcoming' | 'ideas' | 'calendar' | 'past';
const VIEWS: { id: View; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' }, { id: 'ideas', label: 'Ideas' }, { id: 'calendar', label: 'Calendar' }, { id: 'past', label: 'Past' },
];
const VIEW_KEY = 'detour.v2.boardView';
const savedView = (): View => { const v = localStorage.getItem(VIEW_KEY); return VIEWS.some((x) => x.id === v) ? (v as View) : 'upcoming'; };

/** Home: where to next, a slim search, and your trips as big picture cards to swipe through (or on a calendar). */
export default function Board() {
  const [view, setView] = useState<View>(savedView);
  const [q, setQ] = useState('');
  const choose = (v: View) => { setView(v); localStorage.setItem(VIEW_KEY, v); };
  const account = useAccount();
  const trips = useTrips();
  const today = todayIso();
  const dated = trips.filter((t) => t.dates).sort((a, b) => a.dates!.start.localeCompare(b.dates!.start));
  const upcoming = dated.filter((t) => t.dates!.end >= today);
  const past = dated.filter((t) => t.dates!.end < today).reverse();
  const undated = trips.filter((t) => !t.dates);
  const needle = q.trim().toLowerCase();
  const found = needle ? trips.filter((t) => [t.title, t.destination?.name, t.destination?.country].some((x) => x?.toLowerCase().includes(needle))) : [];
  const line = [upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? 'trip' : 'trips'} coming up` : 'Nothing booked yet', undated.length ? `${undated.length} ${undated.length === 1 ? 'idea' : 'ideas'}` : ''].filter(Boolean).join(' · ');
  return (
    <div className="screen scroll">
      <div className="screen-top">
        <div>
          <h1>Where to next?</h1>
          <p>{line}</p>
        </div>
        <a className="me" href="/#account/profile" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
          {account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : <IconUser />}
        </a>
      </div>
      <div className="search-row">
        <div className="search" role="search">
          <IconSearch size={18} />
          <label htmlFor="trip-search" className="sr">Search your trips</label>
          <input id="trip-search" type="search" placeholder="Search trips" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        </div>
        <Link to="/add" className="add-trip"><IconPlus size={16} />Add trip</Link>
      </div>

      {needle ? (
        <div className="pad" style={{ marginTop: 22 }}>
          <h2 className="h2" style={{ marginBottom: 12 }}>{found.length ? `${found.length} found` : 'Nothing found'}</h2>
          {found.length ? <TripList trips={found} /> : <p className="small muted">No trip has "{q.trim()}" in its name or place.</p>}
        </div>
      ) : (
        <>
          <div className="chips" role="group" aria-label="Your trips" style={{ marginTop: 18 }}>
            {VIEWS.map((v) => <button key={v.id} className={view === v.id ? 'on' : ''} aria-pressed={view === v.id} onClick={() => choose(v.id)}>{v.label}</button>)}
          </div>
          {view === 'upcoming' && (
            <>
              {upcoming.length ? <Deck trips={upcoming} /> : (
                <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>No trips planned yet</b><p className="small muted" style={{ marginTop: 4 }}>Add one, or pick a free weekend on the calendar.</p></Link>
              )}
              <div className="pad"><LongWeekend trips={dated} /></div>
            </>
          )}
          {view === 'ideas' && (undated.length ? <Deck trips={undated} /> : (
            <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>Somewhere, someday?</b><p className="small muted" style={{ marginTop: 4 }}>Add a trip without dates. It waits here until you pick them.</p></Link>
          ))}
          {view === 'calendar' && <div className="pad" style={{ marginTop: 18 }}><CalendarView trips={dated} /></div>}
          {view === 'past' && (
            <div className="pad" style={{ marginTop: 18 }}>
              {past.length ? <TripList trips={past} /> : <p className="small muted">Trips you have been on show here.</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function undatedLine(t: Trip) {
  if (t.dateLimits?.months.length) return t.dateLimits.months.join(', ');
  if (!t.destination) return 'No destination yet';
  return 'Dates to pick';
}

function cardLine(t: Trip) {
  if (t.dates) {
    const n = daysBetween(todayIso(), t.dates.start);
    if (t.dates.end < todayIso()) return 'Done';
    return n > 1 ? `In ${n} days` : n === 1 ? 'Tomorrow' : 'On now';
  }
  return 'No dates yet';
}

/** Big picture cards side by side: swipe for the next. The whole card opens the trip. */
function Deck({ trips }: { trips: Trip[] }) {
  return (
    <div className="deck" aria-label="Trips">
      {trips.map((t) => {
        const who = t.people.filter((p) => !p.me).map((p) => p.name);
        return (
          <Link key={t.id} to={`/trip/${t.id}`} className="trip-card">
            <Picture name={t.destination?.name || t.vibe?.feelings[0] || t.title} country={t.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
            <span className="trip-card-when">{cardLine(t)}</span>
            <span className="trip-card-txt">
              {t.destination && t.destination.kind === 'city' && <small>{t.destination.country}</small>}
              <b>{t.title}</b>
              <span className="trip-card-meta">
                <span className="glass-pill">{t.dates ? rangeText(t.dates.start, t.dates.end) : undatedLine(t)}</span>
                <span>{[daysOf(t) ? `${daysOf(t)} days` : '', who.length ? `with ${who.join(', ')}` : ''].filter(Boolean).join(' · ')}</span>
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function LongWeekend({ trips }: { trips: Trip[] }) {
  const account = useAccount();
  const holidays = useHolidays(account.homeCountry, account.ready);
  const today = todayIso();
  const calTrips: CalTrip[] = trips.map((t) => ({ id: t.id, title: t.title, start: t.dates!.start, end: t.dates!.end, link: true }));
  const idea = useMemo(() => nextLongWeekend(today, holidays.list, calTrips), [today, holidays.list, JSON.stringify(calTrips)]);
  if (!idea) return null;
  return (
    <Link to={`/add?from=${idea.start}&to=${idea.end}`} className="card idea">
      <span className="idea-day">{parse(idea.holiday.date).getDate()}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: 'block', fontSize: 14 }}>Long weekend idea</b>
        <span className="small muted">{idea.text}</span>
      </span>
      <span className="small" style={{ fontWeight: 600, color: 'var(--accent)' }}>Plan it</span>
    </Link>
  );
}

function CalendarView({ trips }: { trips: Trip[] }) {
  const account = useAccount();
  const navigate = useNavigate();
  const holidays = useHolidays(account.homeCountry, account.ready);
  const today = todayIso();
  const calTrips: CalTrip[] = trips.map((t) => ({ id: t.id, title: t.title, start: t.dates!.start, end: t.dates!.end, link: true, picture: t.destination?.name }));
  const holidayMap = useMemo(() => new Map(holidays.list.map((h) => [h.date, h.name])), [holidays.list]);
  const months = useMemo(() => buildCalendar(today, MONTHS_SHOWN, holidayMap, calTrips), [today, holidayMap, JSON.stringify(calTrips)]);
  const tripOf = (id: string) => trips.find((t) => t.id === id)!;
  const wide = useWide();
  const [shown, setShown] = useState(0);
  const addFrom = (date: string) => navigate(`/add?from=${date}`);
  return (
    <>
      {!wide && (
        <div className="month-nav">
          <button className="round" aria-label="Previous month" disabled={shown === 0} onClick={() => setShown(shown - 1)}><IconBack /></button>
          <h2>{months[shown]?.title}</h2>
          <button className="round" aria-label="Next month" disabled={shown >= months.length - 1} onClick={() => setShown(shown + 1)}><IconNext /></button>
        </div>
      )}
      <div className="months">
        {(wide ? months : months.slice(shown, shown + 1)).map((m) => (
          <section key={m.key} className="month" aria-label={m.title}>
            {wide && <h2>{m.title}</h2>}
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

function TripList({ trips }: { trips: Trip[] }) {
  return (
    <>
      {trips.map((t) => (
        <Link key={t.id} to={`/trip/${t.id}`} className="card listcard">
          <Picture name={t.destination?.name || t.title} country={t.destination?.country} />
          <span style={{ minWidth: 0, paddingTop: 6 }}>
            <span className="small muted">{t.dates ? `${rangeText(t.dates.start, t.dates.end)} · ${daysOf(t)} days` : undatedLine(t)}</span>
            <b className="serif" style={{ display: 'block', fontSize: 20, margin: '2px 0 4px' }}>{t.title}</b>
            <span className="small muted">{t.people.map((p) => p.name).join(', ')}</span>
          </span>
        </Link>
      ))}
    </>
  );
}

/** A laptop has room for several months side by side; a phone shows one at a time, with arrows. */
function useWide() {
  const q = '(min-width: 900px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}
