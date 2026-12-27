import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { IconBack, IconMore, IconShare } from '../components/Icons';
import { ShareSheet } from '../components/ShareSheet';
import { RenameSheet } from '../components/RenameSheet';
import { TripAi } from './TripAi';
import { useAutoFill } from '../lib/autofill';
import { Flag } from '../components/Flag';
import { Picture } from '../components/Picture';
import { useToast } from '../components/Toast';
import { rangeText } from '../lib/dates';
import { pictureOf } from '../lib/pictures';
import { deleteTrip, Trip, useTrip } from '../lib/trips';
import { IDEA_TABS, ideaLine } from './IdeaTrip';
import { hasMap, heroDeck, HeroLayer, HeroMode, useHeight, usePull, useSwipe } from './TripHero';
import { CoverPicker } from '../components/CoverPicker';
import { IconPencil, IconSpark } from '../components/Icons';
import { coverNames, pickedOf } from '../lib/cover';

/** An idea liked on Explore, until it has dates: its days and places, the dates in mind, the flights to follow, the money */
export const LIKED_TABS = [
  { to: '', label: 'Overview' }, { to: 'board', label: 'Vision board' }, { to: 'foryou', label: 'For you', ai: true }, { to: 'schedule', label: 'Schedule' }, { to: 'places', label: 'Places' },
  { to: 'dates', label: 'Dates' }, { to: 'trackers', label: 'Flights' }, { to: 'expenses', label: 'Expenses' },
];
export const TRIP_TABS = [
  { to: '', label: 'Overview' }, { to: 'board', label: 'Vision board' }, { to: 'foryou', label: 'For you', ai: true }, { to: 'schedule', label: 'Schedule' }, { to: 'places', label: 'Places' },
  { to: 'bookings', label: 'Bookings' }, { to: 'expenses', label: 'Expenses' },
];

export interface TripContext { trip: Trip }

const placeOf = (t: Trip) => t.destination?.name || t.vibe?.saved?.[0] || t.vibe?.ideas?.[0]?.place || t.title;

/** A trip: its picture across the top, then a rounded sheet with its name, its sections and the section's page. Scrolled up, the
    top of the picture stays as a band, with the name next to the back button. */
export default function TripLayout() {
  const { id } = useParams();
  const trip = useTrip(id);
  const navigate = useNavigate();
  const toast = useToast();
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const planning = useAutoFill(trip);
  const tab = pathname.split('/')[3] || '';
  const heroMode: HeroMode = tab === 'schedule' ? 'schedule' : tab === 'places' ? 'places' : 'pics';
  const [stuck, setStuck] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [wrap, wrapH] = useHeight<HTMLDivElement>();
  const [space, slot] = useHeight<HTMLDivElement>();
  // The layer behind is the whole screen; pulled all the way, the page goes down until only the trip's name and line show
  const layerH = wrapH;
  // (where the page's top sits unmoved, and how far down its name and line go)
  const [top, setTop] = useState({ at: 300, title: 150 });
  useEffect(() => {
    const el = sheet.current?.querySelector('.trip-title');
    if (!el || !sheet.current) return;
    const next = { at: sheet.current.offsetTop, title: Math.round(el.getBoundingClientRect().bottom - sheet.current.getBoundingClientRect().top + 24) };
    if (next.at !== top.at || next.title !== top.title) setTop(next);
  });
  const pull = usePull(sheet, Math.max(0, wrapH - top.at - top.title));
  // The tab being looked at slides to the middle of the row, so the ones on either side show
  const chips = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = chips.current, on = row?.querySelector<HTMLElement>('a.active');
    if (!row || !on) return;
    const left = row.scrollLeft + on.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - on.offsetWidth) / 2;
    row.scrollTo({ left: Math.max(0, left), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [pathname, trip?.id]);
  const [at, setAt] = useState(0);
  const [picking, setPicking] = useState(false);
  const deckLen = trip ? heroDeck(trip).length : 1;
  const swipe = useSwipe(deckLen, at % deckLen, setAt, space);
  const lip = useRef<HTMLSpanElement>(null);
  const onScroll = () => {
    const el = sheet.current, l = lip.current;
    if (!el || !l) return;
    // The sheet's rounded top stops under a band of the picture (the bar's lip, drawn just like it) and the page scrolls beneath
    setStuck(el.getBoundingClientRect().top <= l.getBoundingClientRect().top + 0.5);
  };
  useEffect(() => { setMenu(false); pull.setOpen(false); }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // The map over the whole screen: the tab bar goes away
  useEffect(() => { document.body.classList.toggle('map-open', pull.open); return () => document.body.classList.remove('map-open'); }, [pull.open]);
  useStatusBarFromPhoto(trip?.destination ? placeOf(trip) : '', trip?.destination?.kind === 'city' ? trip.destination.country : undefined);
  if (!trip) {
    return (
      <div className="screen" style={{ paddingTop: 60, textAlign: 'center' }}>
        <h1 className="serif" style={{ fontSize: 26 }}>This trip is not here</h1>
        <p className="muted" style={{ margin: '8px 20px 18px' }}>It may have been deleted, or it was made on another device before you signed in.</p>
        <Link to="/board" className="btn">Back to your trips</Link>
      </div>
    );
  }
  const going = trip.people.length;
  const map = hasMap(trip, heroMode);
  const deck = heroDeck(trip);
  const stops = trip.plan?.stops || [];
  return (
    <div className="trip-wrap" ref={wrap}>
      <HeroLayer trip={trip} mode={heroMode} height={map ? layerH : top.at + 40} shown={slot + pull.shift} at={at} open={pull.open} />
      <div className={`trip-bar${stuck ? ' stuck' : ''}`}>
        <div className="trip-bar-pic" aria-hidden="true">
          <span className="trip-bar-lip" ref={lip} />
          <Picture src={pickedOf(trip)[0]} name={coverNames(trip)[0]} country={trip.destination?.kind === 'city' ? trip.destination.country : undefined} alt="" className="trip-hero" />
        </div>
        <Link to="/board" className="round" aria-label="Back to your trips"><IconBack /></Link>
        <b className="trip-bar-title" aria-hidden={!stuck}>{trip.title}</b>
        <button className={`round${trip.shared ? ' on' : ''}`} aria-label={trip.shared ? 'Planned together: who is in' : 'Plan it together'} onClick={() => setSharing(true)}>
          <IconShare />{trip.shared && (trip.shared.members?.length || 0) > 1 && <i className="round-n">{trip.shared.members!.length}</i>}
        </button>
        <button className="round" aria-label="Trip options" aria-expanded={menu} onClick={() => setMenu(!menu)}><IconMore /></button>
      </div>
      {menu && (
        <div className="card trip-menu" role="menu">
          <button role="menuitem" className="btn ghost" onClick={() => { setMenu(false); setRenaming(true); }}>Rename trip</button>
          <button role="menuitem" className="btn ghost" onClick={() => { setMenu(false); setSharing(true); }}>{trip.shared ? 'Who is in' : 'Share with friends'}</button>
          <button role="menuitem" className="btn ghost" onClick={() => {
            if (!confirm(`Delete "${trip.title}"? This removes it from every device.`)) return;
            deleteTrip(trip.id); toast('Trip deleted'); navigate('/board');
          }} style={{ color: 'var(--red)' }}>Delete trip</button>
        </div>
      )}
      {renaming && <RenameSheet trip={trip} onClose={() => setRenaming(false)} />}
      {sharing && <ShareSheet trip={trip} onClose={() => setSharing(false)} />}
      <TripAi trip={trip} tab={tab} />
      {picking && <CoverPicker trip={trip} onClose={() => setPicking(false)} />}
      <div className={`trip-scroll scroll${pull.open ? ' pulled' : ''}`} ref={scroller} onScroll={onScroll} {...(map ? pull.handlers : swipe.handlers)}
        onClick={(e) => {
          // A tap on the picture (above the page) shows the next one; on the map, it pulls the page down to show the map; with the
          // page pulled down, a tap on the page puts it back
          const t = e.target as HTMLElement;
          if (pull.open && t.closest('.trip-sheet')) { e.preventDefault(); pull.setOpen(false); return; }
          if (t !== e.currentTarget && t !== space.current) return;
          if (swipe.swiped.current) return;
          if (map) pull.setOpen(true);
          else setAt((n) => (n + 1) % deck.length);
        }}>
        <div className="hero-space trip-hero" ref={space}>
          {!map && (
            <div className="hero-tools">
              {deck.length > 1 && <span className="hero-dots" aria-hidden="true">{deck.map((_, i) => <i key={i} className={i === at % deck.length ? 'on' : ''} />)}</span>}
              <button className="hero-pen" aria-label="Choose the trip's pictures" onClick={(e) => { e.stopPropagation(); setPicking(true); }}><IconPencil /></button>
            </div>
          )}
        </div>
        <div className="trip-sheet" ref={sheet} style={wrapH ? { minHeight: wrapH - top.at } : undefined}>
          <span className="handle" aria-hidden="true" />
          <div className="trip-title">
            <h1>{trip.title}</h1>
            <p className="trip-country">
              {trip.destination ? <>
                <Flag code={trip.destination.countryCode} country={trip.destination.country} />
                <span>{[trip.destination.kind === 'city' ? trip.destination.country : `Around ${trip.destination.country}`, trip.dates ? rangeText(trip.dates.start, trip.dates.end) : 'No dates yet', going === 1 ? 'Just you' : `${going} going`].join(' · ')}</span>
              </> : <span>{ideaLine(trip)}</span>}
            </p>
          </div>
          {stops.length > 1 && <p className="trip-route">{stops.map((s) => `${s.name} · ${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`).join('  →  ')}</p>}
          <nav className="chips trip-chips" aria-label="Trip" ref={chips}>
            {(trip.explore && !trip.dates ? LIKED_TABS : trip.destination ? TRIP_TABS : IDEA_TABS).map((t: { to: string; label: string; ai?: boolean }) => <NavLink key={t.label} to={t.to ? `/trip/${trip.id}/${t.to}` : `/trip/${trip.id}`} end className={({ isActive }) => `${isActive ? 'active' : ''}${t.ai ? ' ai-tab' : ''}`}>{t.ai && <IconSpark size={14} />}{t.label}</NavLink>)}
          </nav>
          <div className="trip-body">
            {planning && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Planning your days and places from Detour's guides…</p>}
            <Outlet context={{ trip } satisfies TripContext} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Where the phone does not let the page draw under its clock (a browser tab, Android), the bar above the page takes the colour of
    the top of the trip's photo, darkened like the photo's top shade, so the photo seems to run up behind the clock. */
function useStatusBarFromPhoto(place: string, country?: string) {
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta || !place) return;
    const before = meta.getAttribute('content') || '#f2f2ef';
    let live = true;
    meta.setAttribute('content', '#2b2724');
    pictureOf(place, country).then((url) => {
      if (!url || !live) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 24; c.height = 4;
          const g = c.getContext('2d');
          if (!g) return;
          g.drawImage(img, 0, 0, img.naturalWidth, Math.max(1, img.naturalHeight * 0.12), 0, 0, 24, 4);
          const d = g.getImageData(0, 0, 24, 4).data;
          let r = 0, gr = 0, b = 0;
          for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
          const n = d.length / 4, dark = (v: number) => Math.round((v / n) * 0.58).toString(16).padStart(2, '0');
          if (live) meta.setAttribute('content', `#${dark(r)}${dark(gr)}${dark(b)}`);
        } catch { /* the picture's server did not allow reading it: keep the dark default */ }
      };
      img.src = url;
    });
    return () => { live = false; meta.setAttribute('content', before); };
  }, [place, country]);
}

