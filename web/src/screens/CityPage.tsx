import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CityFlights } from '../components/CityFlights';
import { DayPlan, useLiked } from '../components/ExploreTrip';
import { ItinerariesLink } from '../components/UseOnTrip';
import { Flag } from '../components/Flag';
import { IconBack, IconHeart } from '../components/Icons';
import { Picture } from '../components/Picture';
import { PlaceOverview, usePlaceData, usePlacePrice } from '../components/PlaceOverview';
import { ExploreTrip } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { euros, LEN, Place, setRoam, tripsPrefix, useRoam, useRoamGroup, whenText } from '../lib/roamState';
import { useHeight, useSwipe } from '../trip/TripHero';

// A city from Roam, as a page of its own laid out like a trip: its pictures across the top (swipe or tap for the next) with the
// like button, then the rounded page with its name and four tabs. Overview is everything v1's card said; Flights is each person's
// flight there, with the dates at the top of the card to change; Itinerary is a few days there, written by the AI; Budget adds it
// up. At the bottom: plan a trip there, or explore trips around it.

type Tab = 'overview' | 'flights' | 'itinerary' | 'budget';
const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'flights', label: 'Flights' }, { id: 'itinerary', label: 'Itinerary' }, { id: 'budget', label: 'Budget' }];

export default function CityPage() {
  const { name = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [s] = useRoam();
  const { people, flying, apart, timing, month, group, me } = useRoamGroup();
  const place: Place = { name, kind: 'city', country: params.get('country') || undefined };
  const data = usePlaceData(place, month);
  const city = data.city;
  const country = city?.country || place.country || '';
  const price = usePlacePrice(name, { people: group, ...timing });
  const [tab, setTab] = useState<Tab>('overview');
  const nights = timing.nights || LEN.short.nights + 1;

  // The trip this page is, as Explore would show it: what is liked, and what the itinerary is written for
  const trip: ExploreTrip = useMemo(() => {
    const best = (city?.climate?.best_months || []).map((m) => MONTHS.indexOf(m) + 1).filter((m) => m > 0);
    const day = city?.costs ? city.costs.stay + city.costs.food + city.costs.transport : null;
    return {
      id: `city-${name.toLowerCase()}-${nights}`, title: nights > 2 ? `${nights} days in ${name}` : `A weekend in ${name}`, country, code: null,
      themes: ['city'], best, summary: city?.highlights.length ? `${city.highlights.slice(0, 3).join(', ')}.` : `A few days in ${name}.`,
      picture: name, stops: [{ name, nights, lat: city?.lat ?? null, lon: city?.lon ?? null }], plan: [], days: nights + 1,
      day_each: day, total_each: day != null ? day * nights : null,
    };
  }, [name, nights, country, city]);
  const { isLiked, toggle } = useLiked();
  const on = isLiked(trip);

  // Laid out like a trip of your own: the pictures behind, the page over them, and scrolled up, a band of the picture with the name
  const names = [name, ...(city?.highlights || []).slice(0, 4)];
  const [at, setAt] = useState(0);
  const [space, slot] = useHeight<HTMLDivElement>();
  const swipe = useSwipe(names.length, at % names.length, setAt, space);
  const [stuck, setStuck] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const lip = useRef<HTMLSpanElement>(null);
  const onScroll = () => {
    const el = sheet.current, l = lip.current;
    if (el && l) setStuck(el.getBoundingClientRect().top <= l.getBoundingClientRect().top + 0.5);
  };
  const i = at % names.length;
  const day = city?.costs ? city.costs.stay + city.costs.food + city.costs.transport : null;
  const n = people.length;
  return (
    <div className="trip-wrap city-page">
      <div className="hero-layer" style={{ height: slot + 40 }}>
        <div className="hero-strip" style={{ transform: `translateX(${-i * 100}%)` }}>
          {names.map((p, k) => (Math.abs(k - i) <= 1
            ? <Picture key={p} name={p} also={[name]} country={country} alt="" className="hero-pic" />
            : <span key={p} className="hero-pic" />))}
        </div>
      </div>
      <div className={`trip-bar${stuck ? ' stuck' : ''}`}>
        <div className="trip-bar-pic" aria-hidden="true">
          <span className="trip-bar-lip" ref={lip} />
          <Picture name={name} country={country} alt="" className="trip-hero" />
        </div>
        <button className="round" aria-label="Back" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/roam'))}><IconBack /></button>
        <b className="trip-bar-title" aria-hidden={!stuck}>{name}</b>
        <button className={`round lt-heart${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Unlike' : 'Like'} onClick={() => toggle(trip)}><IconHeart on={on} /></button>
      </div>
      <div className="trip-scroll scroll" onScroll={onScroll} {...swipe.handlers}
        onClick={(e) => {
          if (e.target !== e.currentTarget && e.target !== space.current) return;
          if (swipe.swiped.current) return;
          setAt((k) => (k + 1) % names.length);
        }}>
        <div className="hero-space trip-hero" ref={space}>
          {names.length > 1 && <div className="hero-tools"><span className="hero-dots" aria-hidden="true">{names.map((p, k) => <i key={p} className={k === i ? 'on' : ''} />)}</span></div>}
        </div>
        <div className="trip-sheet" ref={sheet}>
          <span className="handle" aria-hidden="true" />
          <div className="trip-title">
            <h1>{name}</h1>
            <p className="trip-country">{country && <Flag country={country} />}<span>{[country, whenText(s.when), n === 1 ? 'Just you' : `${n} going`].filter(Boolean).join(' · ')}</span></p>
          </div>
          <nav className="chips trip-chips" aria-label={name}>
            {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </nav>
          <div className="trip-body">
            {tab === 'overview' && (
              <PlaceOverview place={place} data={data} month={month} price={price} people={n} flying={flying.length} apart={apart}
                onOpen={(p) => {
                  if (p.kind === 'city') navigate(`/roam/city/${encodeURIComponent(p.name)}${p.country ? `?country=${encodeURIComponent(p.country)}` : ''}`);
                  else { setRoam({ where: { name: p.name, kind: 'country', lat: 0, lon: 0 }, mix: null }); navigate('/roam'); }
                }}
                onMix={(m) => { setRoam({ mix: m }); navigate('/roam'); }} />
            )}
            {tab === 'flights' && <CityFlights city={name} />}
            {tab === 'itinerary' && (
              <>
                <p className="small muted" style={{ margin: '0 0 12px' }}>{trip.days} days in {name}, written by Detour's AI. Change the dates under Flights for a longer or shorter stay.</p>
                <DayPlan trip={trip} home={me.from} />
                <ItinerariesLink q={`${trip.days}-day itineraries for ${name}: different styles of trip, same place`} sub={`Other ways to spend ${trip.days} days in ${name}`} />
              </>
            )}
            {tab === 'budget' && (
              <div className="lt-costs">
                <div><span>Flights, round trip{flying.length > 1 ? ', each' : ''}</span><b>{price ? euros(price.each) : '—'}</b></div>
                <div><span>A day there: stay, food and getting around</span><b>{day != null ? euros(day) : '—'}</b></div>
                <div><span>{nights} night{nights > 1 ? 's' : ''} there</span><b>{day != null ? euros(day * nights) : '—'}</b></div>
                <div className="total"><span>About, each</span><b>{day != null || price ? euros((day || 0) * nights + (price?.each || 0)) : '—'}</b></div>
                {n > 1 && day != null && price && <div><span>All {n} of you</span><b>{euros(day * nights * n + price.total)}</b></div>}
                <p className="small muted">Estimates before any discounts{!flying.length ? '. Add where you fly from to include flights' : ''}.</p>
              </div>
            )}
            <div className="ex-actions two">
              <button className="btn big" onClick={() => navigate(`/add?place=${encodeURIComponent(name)}`)}>Plan a trip</button>
              <button className="btn ghost big" onClick={() => navigate(`/explore?q=${encodeURIComponent(`${tripsPrefix(s.when)} around ${name}`)}`)}>Explore</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
