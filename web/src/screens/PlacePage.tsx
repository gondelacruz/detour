import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CityFlights } from '../components/CityFlights';
import { DayPlan, useLiked } from '../components/ExploreTrip';
import { ItinerariesLink } from '../components/UseOnTrip';
import { Flag } from '../components/Flag';
import { IconBack, IconHeart } from '../components/Icons';
import { Picture } from '../components/Picture';
import { PlaceOverview, usePlaceData, usePlacePrice } from '../components/PlaceOverview';
import { ExploreTrip, PlacePrice, roamPlaces } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { euros, LEN, Place, setRoam, tripsPrefix, useRoam, useRoamGroup, whenText } from '../lib/roamState';
import { useHeight, useSwipe } from '../trip/TripHero';
import { useScreenAi } from '../components/AiBar';
import { str } from '../lib/screenAi';

// A city or a country from Roam, as a page of its own laid out like a trip: its pictures across the top (swipe or tap for the
// next) with the like button, then the rounded page with its name and tabs. Overview is everything v1's card said; a country has
// its Cities, each with the group's price; Flights is each person's flight there (a country's: to the city picked), with the dates
// at the top of the card to change; Itinerary is a few days there, written by the AI; Budget adds it up. At the bottom: plan a
// trip there, or explore trips around it.

type Tab = 'overview' | 'cities' | 'flights' | 'itinerary' | 'budget';

export const placePath = (p: Place) => (p.kind === 'country'
  ? `/roam/country/${encodeURIComponent(p.name)}`
  : `/roam/city/${encodeURIComponent(p.name)}${p.country ? `?country=${encodeURIComponent(p.country)}` : ''}`);

export default function PlacePage({ kind }: { kind: 'city' | 'country' }) {
  const { name = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [s] = useRoam();
  const { people, flying, apart, timing, month, group, me } = useRoamGroup();
  const place: Place = { name, kind, country: kind === 'country' ? name : params.get('country') || undefined };
  const data = usePlaceData(place, month);
  const city = data.city;
  const land = data.country;
  const country = kind === 'country' ? name : city?.country || place.country || '';
  // A country: its cities, the group's price to each, and the one its flights are shown for (the cheapest, unless one is picked)
  const cityNames = useMemo(() => (land?.dots || []).map((d) => d.name).slice(0, 24), [land]);
  const [cityPrices, setCityPrices] = useState<Record<string, PlacePrice>>({});
  const ask = JSON.stringify({ people: group, ...timing });
  useEffect(() => {
    let live = true;
    setCityPrices({});
    if (!cityNames.length || !flying.length) return;
    roamPlaces({ ...JSON.parse(ask), places: cityNames }).then((r) => live && setCityPrices(r.places)).catch(() => {});
    return () => { live = false; };
  }, [cityNames.join('|'), ask]); // eslint-disable-line react-hooks/exhaustive-deps
  const byPrice = [...cityNames].sort((a, b) => (cityPrices[a]?.each ?? 1e9) - (cityPrices[b]?.each ?? 1e9));
  const [flyTo, setFlyTo] = useState('');
  const target = kind === 'city' ? name : flyTo || (Object.keys(cityPrices).length ? byPrice[0] : land?.best_place?.name || cityNames[0] || '');
  const price = usePlacePrice(target || null, { people: group, ...timing }, cityPrices[target]);
  const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, ...(kind === 'country' ? [{ id: 'cities' as Tab, label: 'Cities' }] : []),
    { id: 'flights', label: 'Flights' }, { id: 'itinerary', label: 'Itinerary' }, { id: 'budget', label: 'Budget' }];
  const [tab, setTab] = useState<Tab>('overview');
  const nights = timing.nights || (kind === 'country' ? 7 : LEN.short.nights + 1);
  const costs = kind === 'country' ? land?.costs : city?.costs;
  const highlights = kind === 'country' ? (land?.places || []).map((p) => p.name) : city?.highlights || [];

  // The trip this page is, as Explore would show it: what is liked, and what the itinerary is written for
  const trip: ExploreTrip = useMemo(() => {
    const climate = kind === 'country' ? land?.climate : city?.climate;
    const best = (climate?.best_months || []).map((m) => MONTHS.indexOf(m) + 1).filter((m) => m > 0);
    const day = costs ? costs.stay + costs.food + costs.transport : null;
    // A country: its best two or three places, the nights shared out between them
    const where = kind === 'country' ? (highlights.length ? highlights : cityNames).slice(0, nights >= 6 ? 3 : 2) : [name];
    const stops = where.length ? where.map((n, k) => {
      const dot = land?.dots.find((d) => d.name === n);
      const each = Math.floor(nights / where.length) + (k < nights % where.length ? 1 : 0);
      return { name: n, nights: Math.max(1, each), lat: dot?.lat ?? (kind === 'city' ? city?.lat ?? null : null), lon: dot?.lon ?? (kind === 'city' ? city?.lon ?? null : null) };
    }) : [{ name, nights, lat: null, lon: null }];
    return {
      id: `${kind}-${name.toLowerCase()}-${nights}`, title: nights > 2 ? `${nights} days in ${name}` : `A weekend in ${name}`, country, code: null,
      themes: [kind], best, summary: highlights.length ? `${highlights.slice(0, 3).join(', ')}.` : `A few days in ${name}.`,
      picture: name, stops, plan: [], days: nights + 1,
      day_each: day, total_each: day != null ? day * nights : null,
    };
  }, [name, kind, nights, country, city, land, costs, highlights.join('|'), cityNames.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const { isLiked, toggle } = useLiked();
  const on = isLiked(trip);

  useScreenAi({
    screen: `place/${kind}`, about: `The page of ${kind === 'city' ? 'a city' : 'a country'}, ${name}: an overview (what it is like, highlights, costs a day), ${kind === 'country' ? 'its cities with prices, ' : ''}flights there for the group, a few days' itinerary and a budget. It can be liked (kept as an idea on the Board).`,
    state: () => ({ name, kind, country, tab, liked: on, highlights: highlights.slice(0, 10), costs_per_day_eur: costs || undefined, flight_each_eur: price?.each ?? undefined, nights,
      cities: kind === 'country' ? byPrice.slice(0, 12).map((c) => ({ name: c, each_eur: cityPrices[c]?.each })) : undefined }),
    actions: {
      show_tab: { does: 'Shows a tab of this page.', args: `{tab: ${TABS.map((x) => x.id).join(', ')}}`, run: (a) => { const t = str(a.tab) as Tab; if (TABS.some((x) => x.id === t)) setTab(t); else return 'There is no such tab.'; } },
      like: { does: 'Likes this place (kept as an idea on the Board), or unlikes it.', args: '{liked: true or false}', run: (a) => { if ((a.liked !== false) !== on) toggle(trip); } },
      ...(kind === 'country' ? { fly_to_city: { does: 'Shows the flights to one of the country\'s cities.', args: '{city}', run: (a: Record<string, unknown>) => { const c = cityNames.find((x) => x.toLowerCase() === str(a.city).toLowerCase()); if (!c) return 'That city is not on the list.'; setFlyTo(c); setTab('flights'); } } } : {}),
    },
  });

  // Laid out like a trip of your own: the pictures behind, the page over them, and scrolled up, a band of the picture with the name
  const names = [name, ...(kind === 'country' ? cityNames : highlights).filter((x) => x !== name).slice(0, 4)];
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
  const day = costs ? costs.stay + costs.food + costs.transport : null;
  const n = people.length;
  return (
    <div className={`trip-wrap city-page is-${kind}`}>
      <div className="hero-layer" style={{ height: slot + 40 }}>
        <div className="hero-strip" style={{ transform: `translateX(${-i * 100}%)` }}>
          {names.map((p, k) => (Math.abs(k - i) <= 1
            ? <Picture key={p} name={p} also={[name]} country={country} wide={kind === 'country' && k === 0} alt="" className="hero-pic" />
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
            <p className="trip-country">{country && <Flag country={country} />}<span>{[kind === 'country' ? (cityNames.length ? `${cityNames.length} cities` : '') : country, whenText(s.when), n === 1 ? 'Just you' : `${n} going`].filter(Boolean).join(' · ')}</span></p>
          </div>
          <nav className="chips trip-chips" aria-label={name}>
            {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </nav>
          <div className="trip-body">
            {tab === 'overview' && (
              <PlaceOverview place={place} data={data} month={month} price={price} cityPrices={cityPrices} people={n} flying={flying.length} apart={apart}
                onOpen={(p) => navigate(placePath(p.kind === 'city' && !p.country && kind === 'country' ? { ...p, country: name } : p))}
                onMix={(m) => { setRoam({ mix: m }); navigate('/roam'); }} />
            )}
            {tab === 'cities' && (
              <>
                <div className="roam-rows">
                  {(Object.keys(cityPrices).length ? byPrice : cityNames).map((c) => (
                    <button key={c} className="roam-row" onClick={() => navigate(placePath({ name: c, kind: 'city', country: name }))}>
                      <Picture name={c} country={name} alt="" />
                      <span><b>{c}</b><small>{highlights.includes(c) ? 'A favourite' : name}</small></span>
                      <b className="roam-row-eur">{cityPrices[c] ? euros(cityPrices[c].each) : flying.length && cityNames.length ? '…' : ''}</b>
                    </button>
                  ))}
                </div>
                {!land && !data.failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the cities…</p>}
                {land && <button className="btn line big" style={{ marginTop: 12, width: '100%' }} onClick={() => { setRoam({ where: { name, kind: 'country', lat: 0, lon: 0 }, mix: null, view: 'map' }); navigate('/roam'); }}>See them on the map</button>}
              </>
            )}
            {tab === 'flights' && kind === 'country' && byPrice.length > 0 && (
              <div className="cf-to">
                <small>Flying to</small>
                <div className="chips">{byPrice.slice(0, 8).map((c) => <button key={c} className={c === target ? 'active' : ''} aria-pressed={c === target} onClick={() => setFlyTo(c)}>{c}{cityPrices[c] ? ` · ${euros(cityPrices[c].each)}` : ''}</button>)}</div>
              </div>
            )}
            {tab === 'flights' && (target ? <CityFlights city={target} /> : <p className="small muted">Finding where to fly to…</p>)}
            {tab === 'itinerary' && (
              <>
                <p className="small muted" style={{ margin: '0 0 12px' }}>{trip.days} days in {kind === 'country' ? trip.stops.map((x) => x.name).join(', ') : name}, written by Detour's AI. Change the dates under Flights for a longer or shorter stay.</p>
                <DayPlan trip={trip} home={me.from} />
                <ItinerariesLink q={`${trip.days}-day itineraries for ${name}: different styles of trip, same place`} sub={`Other ways to spend ${trip.days} days in ${name}`} />
              </>
            )}
            {tab === 'budget' && (
              <div className="lt-costs">
                <div><span>Flights, round trip{kind === 'country' && target ? ` to ${target}` : ''}{flying.length > 1 ? ', each' : ''}</span><b>{price ? euros(price.each) : '—'}</b></div>
                <div><span>A day there: stay, food and getting around</span><b>{day != null ? euros(day) : '—'}</b></div>
                <div><span>{nights} night{nights > 1 ? 's' : ''} there</span><b>{day != null ? euros(day * nights) : '—'}</b></div>
                <div className="total"><span>About, each</span><b>{day != null || price ? euros((day || 0) * nights + (price?.each || 0)) : '—'}</b></div>
                {n > 1 && day != null && price && <div><span>All {n} of you</span><b>{euros(day * nights * n + price.total)}</b></div>}
                <p className="small muted">Estimates before any discounts{!flying.length ? '. Add where you fly from to include flights' : ''}.</p>
              </div>
            )}
            <div className="ex-actions two">
              <button className="btn big" onClick={() => navigate(`/add?place=${encodeURIComponent(name)}`)}>Plan a trip</button>
              <button className="btn big" onClick={() => navigate(`/explore?q=${encodeURIComponent(`${tripsPrefix(s.when)} ${kind === 'country' ? 'in' : 'around'} ${name}`)}`)}>Explore</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
