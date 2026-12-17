import { MeButton } from '../components/MeButton';
import { useEffect, useMemo, useState } from 'react';
import { coverNames, pickedOf } from '../lib/cover';
import { Link, useNavigate } from 'react-router-dom';
import { IconBack, IconNext, IconPinTop, IconPlus, IconSearch, IconTrash } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { Picture } from '../components/Picture';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { useAccount } from '../lib/account';
import { buildCalendar, CalCell, CalTrip } from '../lib/calendar';
import { daysBetween, rangeText, todayIso } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { isIdea } from '../lib/ideas';
import { useLongPress } from '../lib/longPress';
import { deleteTrip, daysOf, Trip, updateTrip, useTrips } from '../lib/trips';
import { useScreenAi } from '../components/AiBar';
import { isoDay, snapshotTrips, str } from '../lib/screenAi';

const MONTHS_SHOWN = 12;

type Tab = 'upcoming' | 'plans' | 'ideas' | 'past';
const TABS: { id: Tab; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' }, { id: 'plans', label: 'Plans' }, { id: 'ideas', label: 'Ideas' }, { id: 'past', label: 'Past' },
];
type View = 'cards' | 'calendar' | 'list';
const TAB_KEY = 'detour.v2.boardTab';
const VIEW_KEY = 'detour.v2.boardLook';
// Liked trips (ideas) can be sorted: newest or oldest liked, cheapest, shortest or longest, in season now, by name
type IdeaSort = 'newest' | 'oldest' | 'cheapest' | 'shortest' | 'longest' | 'season' | 'name';
const IDEA_SORTS: { id: IdeaSort; label: string }[] = [{ id: 'newest', label: 'Newest' }, { id: 'oldest', label: 'Oldest' }, { id: 'cheapest', label: 'Cheapest' },
  { id: 'shortest', label: 'Shortest' }, { id: 'longest', label: 'Longest' }, { id: 'season', label: 'In season now' }, { id: 'name', label: 'A–Z' }];
const SORT_KEY = 'detour.v2.ideaSort';
const nightsOf = (t: Trip) => (t.plan?.stops || []).reduce((n, s) => n + (s.nights || 0), 0) || 1e6;
const costOf = (t: Trip) => t.explore?.total_each ?? 1e9;
function sortedIdeas(list: Trip[], by: IdeaSort): Trip[] {
  const now = new Date().getMonth() + 1, next = (now % 12) + 1;
  const season = (t: Trip) => (t.explore?.best.includes(now) ? 0 : t.explore?.best.includes(next) ? 1 : 2);
  const newest = (a: Trip, b: Trip) => b.createdAt.localeCompare(a.createdAt);
  const cmp: Record<IdeaSort, (a: Trip, b: Trip) => number> = {
    newest, oldest: (a, b) => -newest(a, b), cheapest: (a, b) => costOf(a) - costOf(b) || newest(a, b),
    shortest: (a, b) => nightsOf(a) - nightsOf(b) || newest(a, b), longest: (a, b) => (nightsOf(b) % 1e6) - (nightsOf(a) % 1e6) || newest(a, b),
    season: (a, b) => season(a) - season(b) || newest(a, b), name: (a, b) => a.title.localeCompare(b.title),
  };
  return [...list].sort(cmp[by]);
}
const savedTab = (): Tab => { const v = localStorage.getItem(TAB_KEY); return v === 'liked' ? 'ideas' : TABS.some((x) => x.id === v) ? (v as Tab) : 'upcoming'; };
/** Pinned trips first, the last pinned at the front; the rest as they were */
const pinFirst = (l: Trip[]) => [...l.filter((t) => t.pinned).sort((a, b) => b.pinned!.localeCompare(a.pinned!)), ...l.filter((t) => !t.pinned)];
const savedView = (): View => { const v = localStorage.getItem(VIEW_KEY); return v === 'calendar' || v === 'list' ? v : 'cards'; };

/** Home: where to next, a slim search, and your trips as big picture cards to swipe through (or on a calendar). */
export default function Board() {
  const [tab, setTab] = useState<Tab>(savedTab);
  const [view, setView] = useState<View>(savedView);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<Trip | null>(null);
  const chooseTab = (v: Tab) => { setTab(v); localStorage.setItem(TAB_KEY, v); };
  const chooseView = (v: View) => { setView(v); setPicking(false); localStorage.setItem(VIEW_KEY, v); };
  const trips = useTrips();
  const today = todayIso();
  const dated = trips.filter((t) => t.dates).sort((a, b) => a.dates!.start.localeCompare(b.dates!.start));
  const upcoming = dated.filter((t) => t.dates!.end >= today);
  const past = dated.filter((t) => t.dates!.end < today).reverse();
  const plans = trips.filter((t) => !t.dates && !t.explore);
  const [ideaSort, setIdeaSort] = useState<IdeaSort>(() => (IDEA_SORTS.some((x) => x.id === localStorage.getItem(SORT_KEY)) ? localStorage.getItem(SORT_KEY) as IdeaSort : 'newest'));
  const sortIdeas = (v: IdeaSort) => { setIdeaSort(v); localStorage.setItem(SORT_KEY, v); document.querySelector('.deck')?.scrollTo({ left: 0 }); window.scrollTo({ top: 0 }); };
  const ideas = sortedIdeas(trips.filter(isIdea), ideaSort);
  const needle = q.trim().toLowerCase();
  const found = needle ? trips.filter((t) => [t.title, t.destination?.name, t.destination?.country].some((x) => x?.toLowerCase().includes(needle))) : [];
  const line = [upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? 'trip' : 'trips'} coming up` : 'Nothing booked yet', plans.length ? `${plans.length} ${plans.length === 1 ? 'plan' : 'plans'}` : ''].filter(Boolean).join(' · ');
  // The calendar is a way to see what is coming up; elsewhere the cards show instead
  const look: View = view === 'calendar' && tab !== 'upcoming' ? 'cards' : view;
  const shown = pinFirst(tab === 'upcoming' ? upcoming : tab === 'plans' ? plans : tab === 'ideas' ? ideas : past);
  const empty = {
    upcoming: <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>No trips planned yet</b><p className="small muted" style={{ marginTop: 4 }}>Add one with dates, or pick a free weekend on the calendar.</p></Link>,
    plans: <Link to="/add" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>Somewhere, someday?</b><p className="small muted" style={{ marginTop: 4 }}>Trips you're making without dates wait here until you pick them.</p></Link>,
    ideas: <Link to="/explore" className="empty-board pad-box"><b className="serif" style={{ fontSize: 19 }}>No ideas yet</b><p className="small muted" style={{ marginTop: 4 }}>Tap the heart on a trip in Explore and it becomes an idea here, ready to plan.</p></Link>,
    past: <p className="small muted pad" style={{ marginTop: 18 }}>Trips you have been on show here.</p>,
  }[tab];
  const options: ViewOption<View>[] = [
    { id: 'cards', title: 'Cards', line: 'Big pictures to swipe through', demo: <span className="ex-demo-card"><Picture name={upcoming[0] ? coverOf(upcoming[0]) : 'Lisbon'} alt="" /></span> },
    { id: 'calendar', title: 'Calendar', line: 'Your upcoming trips by month, with free weekends', off: tab === 'upcoming' ? undefined : 'Only for Upcoming',
      demo: <span className="ex-demo-cal">{Array.from({ length: 28 }, (_, i) => <i key={i} className={i >= 9 && i <= 12 ? 'on' : i === 19 || i === 20 ? 'free' : ''} />)}</span> },
    { id: 'list', title: 'List', line: 'Picture on the left, the trip on the right', demo: <>{[0, 1, 2].map((i) => <span key={i} className="ex-demo-line"><Picture name={['Kyoto', 'Seville', 'Porto'][i]} alt="" /><i /></span>)}</> },
  ];
  useScreenAi({
    screen: 'board', about: 'The Board: the person\'s trips, in tabs (upcoming trips with dates, plans without dates, ideas liked on Explore (sortable), past trips), shown as cards, a calendar or a list.',
    state: () => ({ tab, view: look, idea_sort: ideaSort, search: q, showing: shown.map((t) => t.id), trips: trips.filter((t) => !t.deleted).map((t) => ({ id: t.id, title: t.title, where: t.destination?.name, dates: t.dates ? `${t.dates.start} to ${t.dates.end}` : undefined, people: t.people.length, pinned: !!t.pinned || undefined, idea: isIdea(t) || undefined })) }),
    actions: {
      show_tab: { does: 'Shows a tab of the board.', args: '{tab: upcoming, plans, ideas or past}', run: (a) => { const v = str(a.tab) as Tab; if (TABS.some((x) => x.id === v)) chooseTab(v); else return 'There is no such tab.'; } },
      show_as: { does: 'Shows the trips as cards, a calendar or a list.', args: '{view: cards, calendar or list}', run: (a) => { const v = str(a.view) as View; if (['cards', 'calendar', 'list'].includes(v)) chooseView(v); } },
      sort_ideas: { does: 'Sorts the ideas (liked trips).', args: `{by: ${IDEA_SORTS.map((o) => o.id).join(', ')}}`, run: (a) => { const v = str(a.by) as IdeaSort; if (!IDEA_SORTS.some((o) => o.id === v)) return 'There is no such order.'; sortIdeas(v); chooseTab('ideas'); } },
      search: { does: 'Searches the trips by words (empty to clear).', args: '{text}', run: (a) => setQ(str(a.text, 60)) },
      pin_trip: { does: 'Pins a trip to the front of the board, or unpins it.', args: '{id, pinned: true or false}', run: (a) => { if (!trips.some((t) => t.id === a.id)) return 'That trip is not here.'; updateTrip(str(a.id), (t) => ({ ...t, pinned: a.pinned === false ? undefined : new Date().toISOString() })); } },
      rename_trip: { does: 'Renames a trip.', args: '{id, title}', run: (a) => { const v = str(a.title, 80); if (v && trips.some((t) => t.id === a.id)) updateTrip(str(a.id), (t) => ({ ...t, title: v })); } },
      set_dates: { does: 'Sets a trip\'s dates.', args: '{id, start: "YYYY-MM-DD", end: "YYYY-MM-DD"}', run: (a) => { const s0 = isoDay(a.start), e = isoDay(a.end); if (!s0 || !e || e < s0 || !trips.some((t) => t.id === a.id)) return 'Those dates do not work.'; updateTrip(str(a.id), (t) => ({ ...t, dates: { start: s0, end: e, flexible: false } })); } },
    },
    snapshot: () => snapshotTrips(trips),
  });
  return (
    <div className={`screen ${look === 'cards' && !needle && shown.length ? 'board-still' : 'scroll'}`}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Where to next?<ViewButton view={look} onClick={() => setPicking(true)} /></h1>
          <p>{line}</p>
        </div>
        <MeButton />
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
          {found.length ? <TripList trips={found} onMenu={setMenu} /> : <p className="small muted">No trip has "{q.trim()}" in its name or place.</p>}
        </div>
      ) : (
        <>
          <div className="chips" role="group" aria-label="Your trips" style={{ marginTop: 18 }}>
            {TABS.map((v) => <button key={v.id} className={tab === v.id ? 'on' : ''} aria-pressed={tab === v.id} onClick={() => chooseTab(v.id)}>{v.label}</button>)}
          </div>
          {tab === 'ideas' && ideas.length > 1 && (
            <div className="chips idea-sort" role="group" aria-label="Sort ideas">
              <span>Sort</span>
              {IDEA_SORTS.map((o) => <button key={o.id} className={ideaSort === o.id ? 'on' : ''} aria-pressed={ideaSort === o.id} onClick={() => sortIdeas(o.id)}>{o.label}</button>)}
            </div>
          )}
          {look === 'calendar' ? (
            <div className="pad" style={{ marginTop: 18 }}><CalendarView trips={dated} /></div>
          ) : !shown.length ? empty : look === 'list' ? (
            <div className="pad" style={{ marginTop: 18 }}><TripList trips={shown} onMenu={setMenu} /></div>
          ) : <Deck trips={shown} onMenu={setMenu} />}
        </>
      )}
      {menu && <TripMenu trip={menu} onClose={() => setMenu(null)} />}
      {picking && <ViewPicker title="How should trips look?" view={look} options={options} onPick={chooseView} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** Held down on a trip: pin it to the front, or delete it (asked once more first) */
function TripMenu({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const toast = useToast();
  const [sure, setSure] = useState(false);
  return (
    <Sheet title={sure ? `Delete ${trip.title}?` : trip.title} onClose={onClose}>
      {!sure ? (
        <div className="board-menu">
          <button onClick={() => { updateTrip(trip.id, (t) => ({ ...t, pinned: t.pinned ? undefined : new Date().toISOString() })); toast(trip.pinned ? 'Unpinned' : 'Pinned to the front'); onClose(); }}>
            <IconPinTop />{trip.pinned ? 'Unpin' : 'Pin to the front'}
          </button>
          <button className="danger" onClick={() => setSure(true)}><IconTrash />Delete</button>
        </div>
      ) : (
        <>
          <p className="muted" style={{ marginBottom: 16 }}>Its schedule, places, bookings and expenses go with it{trip.people.length > 1 ? `, for everyone in it` : ''}. This can't be undone.</p>
          <div className="ex-actions two">
            <button className="btn big" onClick={onClose}>Keep it</button>
            <button className="btn big danger" onClick={() => { deleteTrip(trip.id); toast(`${trip.title} deleted`); onClose(); }}>Delete</button>
          </div>
        </>
      )}
    </Sheet>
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
function Deck({ trips, onMenu }: { trips: Trip[]; onMenu: (t: Trip) => void }) {
  return (
    <div className="deck" aria-label="Trips">
      {trips.map((t) => <DeckCard key={t.id} t={t} onMenu={onMenu} />)}
    </div>
  );
}

function DeckCard({ t, onMenu }: { t: Trip; onMenu: (t: Trip) => void }) {
  const press = useLongPress(() => onMenu(t));
        const who = t.people.filter((p) => !p.me).map((p) => p.name);
        return (
          <Link to={`/trip/${t.id}`} className="trip-card" {...press.handlers}>
            {t.pinned && <span className="trip-pin" aria-label="Pinned"><IconPinTop /></span>}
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

function TripList({ trips, onMenu }: { trips: Trip[]; onMenu: (t: Trip) => void }) {
  return <>{trips.map((t) => <ListCard key={t.id} t={t} onMenu={onMenu} />)}</>;
}

function ListCard({ t, onMenu }: { t: Trip; onMenu: (t: Trip) => void }) {
  const press = useLongPress(() => onMenu(t));
  return (
        <Link to={`/trip/${t.id}`} className="card listcard" {...press.handlers}>
          <Picture src={pickedOf(t)[0]} name={coverOf(t)} country={t.destination?.country} />
          <span style={{ minWidth: 0, paddingTop: 6 }}>
            <span className="small muted">{t.pinned ? '📌 ' : ''}{t.dates ? `${rangeText(t.dates.start, t.dates.end)} · ${daysOf(t)} days` : undatedLine(t)}</span>
            <b className="serif" style={{ display: 'block', fontSize: 20, margin: '2px 0 4px' }}>{t.title}</b>
            <span className="small muted">{t.people.map((p) => p.name).join(', ')}</span>
          </span>
        </Link>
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
