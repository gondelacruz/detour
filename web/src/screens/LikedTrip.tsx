import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DayPlan, euros, monthsLine, NEXT_MONTH, picturesOf, routeLine, useDays, useFares, useLiked, usePlanTrip } from '../components/ExploreTrip';
import { Flag } from '../components/Flag';
import { IconBack, IconHeart } from '../components/Icons';
import { Picture } from '../components/Picture';
import { MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import { MONTHS } from '../lib/dates';
import { useTrips } from '../lib/trips';
import type { ExploreTrip } from '../lib/api';

// A liked trip, full screen like a trip of your own: its pictures across the top (swipe or tap for the next), then a rounded page
// with its name, its route and tabs: Overview, Days, Map and Costs. From here it becomes a trip of your own with "Plan this trip".

type Tab = 'overview' | 'days' | 'map' | 'costs';
const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'days', label: 'Days' }, { id: 'map', label: 'Map' }, { id: 'costs', label: 'Costs' }];

export default function LikedTrip() {
  const { id } = useParams();
  const { liked } = useLiked();
  const kept = useRef(liked.find((t) => t.id === id));       // still shown after an unlike, until they leave
  const trip = liked.find((t) => t.id === id) || kept.current;
  useEffect(() => { document.body.classList.add('map-open'); return () => document.body.classList.remove('map-open'); }, []);
  if (!trip) {
    return (
      <div className="screen" style={{ paddingTop: 60, textAlign: 'center' }}>
        <h1 className="serif" style={{ fontSize: 26 }}>This trip is not here</h1>
        <p className="muted" style={{ margin: '8px 20px 18px' }}>It may have been unliked, or liked on another device.</p>
        <Link to="/board" className="btn">Back to your trips</Link>
      </div>
    );
  }
  return <Page trip={trip} />;
}

function Page({ trip }: { trip: ExploreTrip }) {
  const { isLiked, toggle } = useLiked();
  const navigate = useNavigate();
  const account = useAccount();
  const trips = useTrips();
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const flightFor = useFares(home);
  const plan = usePlanTrip();
  const [tab, setTab] = useState<Tab>('overview');
  const [at, setAt] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const { days } = useDays(trip, home);
  const names = picturesOf(trip);
  const flight = flightFor(trip);
  const on = isLiked(trip);
  const pins: MapPin[] = trip.stops.filter((s) => s.lat != null && s.lon != null).map((s, i) => ({ key: `${s.name}-${i}`, lat: s.lat!, lon: s.lon!, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: trip.country }));
  const go = (i: number) => strip.current?.scrollTo({ left: i * strip.current.clientWidth, behavior: 'smooth' });
  return (
    <div className="lt scroll">
      <div className="lt-hero">
        <div className="lt-strip" ref={strip} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
          onClick={() => go((at + 1) % names.length)}>
          {names.map((n) => <Picture key={n} name={n} also={[trip.stops[0].name, trip.country]} country={trip.country} alt="" />)}
        </div>
        {names.length > 1 && <span className="hero-dots lt-dots" aria-hidden="true">{names.map((n, i) => <i key={n} className={i === at ? 'on' : ''} />)}</span>}
        <div className="lt-bar">
          <button className="round" aria-label="Back" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/board'))}><IconBack /></button>
          <button className={`round lt-heart${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Unlike' : 'Like'} onClick={() => toggle({ ...trip, plan: days || trip.plan })}><IconHeart on={on} /></button>
        </div>
      </div>
      <div className="lt-sheet">
        <span className="handle" aria-hidden="true" />
        <h1>{trip.title}</h1>
        <p className="trip-country"><Flag country={trip.country} /><span>{trip.country} · {trip.days} days · {monthsLine(trip.best)}</span></p>
        {trip.stops.length > 1 && <p className="trip-route">{trip.stops.map((s) => `${s.name} · ${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`).join('  →  ')}</p>}
        <nav className="chips trip-chips" aria-label="Trip">
          {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
        </nav>
        <div className="lt-body">
          {tab === 'overview' && (
            <>
              <p className="ex-sum">{trip.summary}</p>
              <div className="kpi-grid">
                <div><small>How long</small><b>{trip.days} days</b><small>{trip.stops.length === 1 ? trip.stops[0].name : `${trip.stops.length} stops`}</small></div>
                <div><small>There, each</small><b>about {euros(trip.total_each)}</b><small>without flights</small></div>
                <div><small>Best time</small><b>{monthsLine(trip.best)}</b><small>{trip.best.includes(NEXT_MONTH) ? `Good in ${MONTHS[NEXT_MONTH - 1]}` : 'Usually'}</small></div>
                <div><small>Flights</small><b>{flight != null ? `from ${euros(flight)}` : '—'}</b><small>{home ? `Return from ${home}` : 'Add your city to see prices'}</small></div>
              </div>
              <h3 className="ex-sub">The route</h3>
              <ol className="lt-stops">{trip.stops.map((s, i) => <li key={`${s.name}-${i}`}><Picture name={s.name} country={trip.country} alt="" /><span><b>{s.name}</b><small>{s.nights} night{s.nights === 1 ? '' : 's'}</small></span></li>)}</ol>
            </>
          )}
          {tab === 'days' && <DayPlan trip={trip} home={home} />}
          {tab === 'map' && (pins.length
            ? <div className="lt-map"><TripMap center={pins[0]} pins={pins} line={pins.length > 1} numbers={pins.length > 1} labels height={420} maxZoom={pins.length > 1 ? 9 : 7} gestures="cooperative" /></div>
            : <p className="small muted">No map for this trip.</p>)}
          {tab === 'costs' && (
            <div className="lt-costs">
              <div><span>Flights, return{home ? ` from ${home}` : ''}</span><b>{flight != null ? euros(flight) : '—'}</b></div>
              <div><span>A day there: stay, food and getting around</span><b>{euros(trip.day_each)}</b></div>
              <div><span>{trip.days} days there</span><b>{euros(trip.total_each)}</b></div>
              <div className="total"><span>About, each</span><b>{trip.total_each != null ? euros(trip.total_each + (flight || 0)) : '—'}</b></div>
              <p className="small muted">Estimates for one person, before any discounts. {routeLine(trip)}.</p>
            </div>
          )}
          <div className="ex-actions">
            <button className="btn big" onClick={() => plan({ ...trip, plan: days || [] })}>Plan this trip</button>
          </div>
        </div>
      </div>
    </div>
  );
}
