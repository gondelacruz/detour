import { useEffect, useMemo, useState } from 'react';
import { coverNames, pickedOf } from '../lib/cover';
import { Link, useNavigate } from 'react-router-dom';
import { picturesOf, routeLine, TripRow, TripSheet, useFares, useLiked } from '../components/ExploreTrip';
import { IconBack, IconHeart, IconNext, IconPlus, IconSearch, IconUser } from '../components/Icons';
import { Picture } from '../components/Picture';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { ExploreTrip } from '../lib/api';
import { useAccount } from '../lib/account';
import { buildCalendar, CalCell, CalTrip } from '../lib/calendar';
import { daysBetween, rangeText, todayIso } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { daysOf, Trip, useTrips } from '../lib/trips';

const MONTHS_SHOWN = 12;

type Tab = 'upcoming' | 'plans' | 'liked' | 'past';
const TABS: { id: Tab; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' }, { id: 'plans', label: 'Plans' }, { id: 'liked', label: 'Liked' }, { id: 'past', label: 'Past' },
];
type View = 'cards' | 'calendar' | 'list';
const TAB_KEY = 'detour.v2.boardTab';
const VIEW_KEY = 'detour.v2.boardLook';
const savedTab = (): Tab => { const v = localStorage.getItem(TAB_KEY); return TABS.some((x) => x.id === v) ? (v as Tab) : 'upcoming'; };
const savedView = (): View => { const v = localStorage.getItem(VIEW_KEY); return v === 'calendar' || v === 'list' ? v : 'cards'; };

/** Home: where to next, a slim search, and your trips as big picture cards to swipe through (or on a calendar). */
export default function Board() {
  const [tab, setTab] = useState<Tab>(savedTab);
  const [view, setView] = useState<View>(savedView);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<ExploreTrip | null>(null);
  const chooseTab = (v: Tab) => { setTab(v); localStorage.setItem(TAB_KEY, v); };
  const chooseView = (v: View) => { setView(v); setPicking(false); localStorage.setItem(VIEW_KEY, v); };
  const account = useAccount();
  const trips = useTrips();
  const { liked } = useLiked();
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const flightFor = useFares(home);
  const today = todayIso();
  const dated = trips.filter((t) => t.dates).sort((a, b) => a.dates!.start.localeCompare(b.dates!.start));
  const upcoming = dated.filter((t) => t.dates!.end >= today);
  const past = dated.filter((t) => t.dates!.end < today).reverse();
  const plans = trips.filter((t) => !t.dates);
  const needle = q.trim().toLowerCase();
  const found = needle ? trips.filter((t) => [t.title, t.destination?.name, t.destination?.country].some((x) => x?.toLowerCase().includes(needle))) : [];
  const line = [upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? 'trip' : 'trips'} coming up` : 'Nothing booked yet', plans.length ? `${plans.length} ${plans.length === 1 ? 'plan' : 'plans'}` : ''].filter(Boolean).join(' · ');
  // The calendar is a way to see what is coming up; elsewhere the cards show instead
  const look: View = view === 'calendar' && tab !== 'upcoming' ? 'cards' : view;
  const shown = tab === 'upcoming' ? upcoming : tab === 'plans' ? plans : past;
  const empty = {
    upcoming: <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>No trips planned yet</b><p className="small muted" style={{ marginTop: 4 }}>Add one with dates, or pick a free weekend on the calendar.</p></Link>,
    plans: <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>Somewhere, someday?</b><p className="small muted" style={{ marginTop: 4 }}>Trips you're making without dates wait here until you pick them.</p></Link>,
    liked: <Link to="/explore" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>Nothing liked yet</b><p className="small muted" style={{ marginTop: 4 }}>Tap the heart on a trip in Explore and it shows here.</p></Link>,
    past: <p className="small muted pad" style={{ marginTop: 18 }}>Trips you have been on show here.</p>,
  }[tab];
  const options: ViewOption<View>[] = [
    { id: 'cards', title: 'Cards', line: 'Big pictures to swipe through', demo: <span className="ex-demo-card"><Picture name={upcoming[0] ? coverOf(upcoming[0]) : 'Lisbon'} alt="" /></span> },
    { id: 'calendar', title: 'Calendar', line: 'Your upcoming trips by month, with free weekends', off: tab === 'upcoming' ? undefined : 'Only for Upcoming',
      demo: <span className="ex-demo-cal">{Array.from({ length: 28 }, (_, i) => <i key={i} className={i >= 9 && i <= 12 ? 'on' : i === 19 || i === 20 ? 'free' : ''} />)}</span> },
    { id: 'list', title: 'List', line: 'Picture on the left, the trip on the right', demo: <>{[0, 1, 2].map((i) => <span key={i} className="ex-demo-line"><Picture name={['Kyoto', 'Seville', 'Porto'][i]} alt="" /><i /></span>)}</> },
  ];
  return (
    <div className="screen scroll">
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Where to next?<ViewButton view={look} onClick={() => setPicking(true)} /></h1>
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
            {TABS.map((v) => <button key={v.id} className={tab === v.id ? 'on' : ''} aria-pressed={tab === v.id} onClick={() => chooseTab(v.id)}>{v.label}{v.id === 'liked' && liked.length > 0 && <span className="chip-n">{liked.length}</span>}</button>)}
          </div>
          {tab === 'liked' ? (
            !liked.length ? empty
              : look === 'list' ? <div className="ex-rows">{liked.map((t) => <TripRow key={t.id} trip={t} home={home} flightFor={flightFor} />)}</div>
                : <LikedDeck trips={liked} onOpen={setOpen} />
          ) : look === 'calendar' ? (
            <div className="pad" style={{ marginTop: 18 }}><CalendarView trips={dated} /></div>
          ) : !shown.length ? empty : look === 'list' ? (
            <div className="pad" style={{ marginTop: 18 }}><TripList trips={shown} /></div>
          ) : <Deck trips={shown} />}
        </>
      )}
      {open && <TripSheet trip={open} onClose={() => setOpen(null)} home={home} flightFor={flightFor} />}
      {picking && <ViewPicker title="How should trips look?" view={look} options={options} onPick={chooseView} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** Liked trips from Explore, as the same big cards as your own trips: the card opens the trip, the heart takes it off. */
function LikedDeck({ trips, onOpen }: { trips: ExploreTrip[]; onOpen: (t: ExploreTrip) => void }) {
  const { toggle } = useLiked();
  return (
    <div className="deck" aria-label="Liked trips">
      {trips.map((t) => (
        <div key={t.id} className="trip-card" role="button" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === 'Enter' && onOpen(t)}>
          <Picture name={picturesOf(t)[0]} also={[t.stops[0].name, t.country]} country={t.country} alt="" style={{ position: 'absolute', inset: 0 }} />
          <button className="ex-like on corner" aria-label="Unlike" onClick={(e) => { e.stopPropagation(); toggle(t); }}><IconHeart on /></button>
          <span className="trip-card-txt">
            <small>{t.country}</small>
            <b>{t.title}</b>
            <span className="trip-card-meta">
              <span className="glass-pill">{t.days} days</span>
              <span>{routeLine(t)}</span>
            </span>
          </span>
        </div>
      ))}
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
            <Picture src={pickedOf(t)[0]} name={coverOf(t)} also={(t.vibe?.ideas || []).slice(1, 4).map((i) => i.place)} country={t.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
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
            <Picture src={trip ? pickedOf(trip)[0] : undefined} name={trip ? coverOf(trip) : c.trip.title} country={trip?.destination?.country} alt="" style={{ position: 'absolute', inset: 0 }} />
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
          <Picture src={pickedOf(t)[0]} name={coverOf(t)} country={t.destination?.country} />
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

/** The trip's picture: its place, or for a trip still choosing, the first place in the running (a picture of something, always). */
const coverOf = (t: Trip) => coverNames(t)[0];
