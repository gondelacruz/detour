import { useEffect, useState } from 'react';
import { CityInfo, cityInfo, ClimateMonth, CountryInfo, PlacePrice, RoamCountry, roamPlaces } from '../lib/api';
import { euros, getCountry, Mix, Place, Timing, VISA_COLOURS } from '../lib/roamState';
import { Picture } from './Picture';

// What Detour knows about a country or a city (v1's card on the map): its safety, a line that sells it, the flight, the visa and a
// day's costs for the group, when to go (the weather month by month), what to do, where to go in it, good to know, what is close
// by train or bus, and the ways to mix the trip. Shown in a country's sheet on Roam and on a city's own page.

export type PlaceData = { city: CityInfo | null; country: CountryInfo | null; failed: boolean };

/** The facts of a country or city, loaded once per place and month */
export function usePlaceData(place: Place, month?: number): PlaceData {
  const [d, setD] = useState<PlaceData>({ city: null, country: null, failed: false });
  useEffect(() => {
    let live = true;
    setD({ city: null, country: null, failed: false });
    if (place.kind === 'city') cityInfo(place.name, month).then((i) => live && setD({ city: i, country: null, failed: false })).catch(() => live && setD((x) => ({ ...x, failed: true })));
    else getCountry(place.name, month).then((i) => live && setD({ city: null, country: i, failed: false })).catch(() => live && setD((x) => ({ ...x, failed: true })));
    return () => { live = false; };
  }, [place.name, place.kind, month]);
  return d;
}

/** What flying there costs the group: the city itself, or a country's best destination */
export function usePlacePrice(name: string | null, ask: { people: { from?: string; passports?: string[] }[] } & Timing, known?: PlacePrice) {
  const [price, setPrice] = useState<PlacePrice | null>(known || null);
  const flying = ask.people.filter((p) => p.from).length;
  const sig = JSON.stringify(ask);
  useEffect(() => {
    let live = true;
    setPrice(known || null);
    if (!name || !flying || known) return;
    roamPlaces({ ...ask, places: [name] }).then((r) => live && setPrice(r.places[name] || null)).catch(() => {});
    return () => { live = false; };
  }, [name, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return price;
}

/** Twelve small bars, one per month: the height is the average daily temperature, the chosen month darker. */
export function WeatherStrip({ months, month }: { months: ClimateMonth[]; month?: number }) {
  const avg = months.map((m) => (m.high + m.low) / 2);
  const lo = Math.min(...avg), hi = Math.max(...avg);
  return (
    <div className="roam-weather" aria-label="Average daily temperature month by month">
      {months.map((m, i) => (
        <span key={m.name} className={month === i + 1 ? 'on' : ''} title={`${m.name}: ${Math.round(avg[i])}° on an average day, ${Math.round(m.rain_mm)} mm of rain`}>
          <b>{Math.round(avg[i])}°</b><i style={{ height: 8 + Math.round(((avg[i] - lo) / Math.max(1, hi - lo)) * 24) }} /><em>{m.name.slice(0, 1)}</em>
        </span>
      ))}
    </div>
  );
}

function punchline(name: string, h: string[]) {
  if (h.length >= 3) return `${h[0]}, ${h[1]} and ${h[2]} in ${name}`;
  if (h.length === 2) return `${h[0]} and ${h[1]} in ${name}`;
  if (h.length === 1) return `${h[0]} in ${name}`;
  return '';
}

export function MixIcon({ kind }: { kind: Mix['kind'] }) {
  const p = { viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, 'aria-hidden': true };
  if (kind === 'layover') return <svg {...p}><circle cx="5" cy="17" r="2" /><circle cx="19" cy="7" r="2" /><circle cx="12" cy="12" r="1.6" /><path d="M6.6 15.6l3.9-2.6M13.6 11l3.8-2.6" /></svg>;
  if (kind === 'pair') return <svg {...p}><circle cx="7" cy="12" r="3" /><circle cx="17" cy="12" r="3" /><path d="M10 12h4" /></svg>;
  return <svg {...p}><circle cx="4.5" cy="6" r="2" /><circle cx="19.5" cy="6" r="2" /><circle cx="12" cy="19" r="2" /><circle cx="12" cy="11" r="2.4" /><path d="M6.2 7.2l3.8 2.6M17.8 7.2 14 9.8M12 17v-3.6" /></svg>;
}

export function PlaceOverview({ place, data, month, facts, price, cityPrices = {}, people, flying, apart, flights = true, onOpen, onMix }: {
  place: Place; data: PlaceData; month?: number; facts?: RoamCountry; price: PlacePrice | null; cityPrices?: Record<string, PlacePrice>;
  people: number; flying: number; apart: boolean; flights?: boolean;
  onOpen: (p: Place) => void; onMix: (m: Mix) => void;
}) {
  const { city, country, failed } = data;
  const where = place.kind === 'city' ? city?.country || place.country : place.name;
  const info = city || country;
  const best = country ? (country.best_place?.name || country.places?.[0]?.name || country.cities[0]) : null;
  const climate = info?.climate;
  const day = info?.costs ? info.costs.stay + info.costs.food + info.costs.transport : null;
  const spot = country?.places?.find((p) => p.highlights.length) || null;
  const highlights = city ? city.highlights : spot?.highlights || [];
  const sell = punchline(city ? place.name : spot?.name || '', highlights);
  const target = place.kind === 'city' ? place.name : best || facts?.city || '';
  const also = country ? country.dots.map((d) => d.name).filter((n) => n !== best && !country.cities.includes(n)).slice(0, 6) : [];
  const line = (label: string, text: string) => <p className="roam-line"><b>{label}</b> {text}</p>;
  const n = people;
  return (
    <>
      <div className="roam-sub">
        <span>{place.kind === 'city' ? where : 'Country'}</span>
        {info?.safety && (
          country?.safety?.advice_url
            ? <a className={`roam-safety is-${info.safety.level}`} href={country.safety.advice_url} target="_blank" rel="noopener noreferrer" title="A general guide only. Check your own government's advice before booking.">{info.safety.label}</a>
            : <span className={`roam-safety is-${info.safety.level}`}>{info.safety.label}</span>
        )}
      </div>
      {failed && <p className="small muted">No details for this place yet.</p>}
      {!info && !failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Getting what we know about this {place.kind}…</p>}
      {sell && <p className="roam-punch">{sell}</p>}

      <div className="roam-facts roam-group">
        {place.kind === 'country' && facts?.city_price != null && facts.city && <div><small>Cheapest flight</small><b>{euros(facts.city_price)}</b><span>to {facts.city}, {n > 1 ? 'each, ' : ''}round trip</span></div>}
        {place.kind === 'country' && best && best !== facts?.city && <div><small>Best destination</small><b>{price ? euros(price.each) : flying ? '…' : '—'}</b><span>{best}{price ? `, ${n > 1 ? 'each, ' : ''}round trip` : flying ? '' : ' · add where you fly from'}</span></div>}
        {place.kind === 'city' && flights && <div><small>Flight{n > 1 ? ', each' : ''}</small><b>{price ? euros(price.each) : flying ? '…' : '—'}</b><span>{flying ? 'round trip' : 'add where you fly from'}</span></div>}
        {facts?.visa && <div><small>Visa{n > 1 ? ', for everyone' : ''}</small><b><i className="roam-dot" style={{ background: VISA_COLOURS[facts.visa.group] }} />{facts.visa.label}</b></div>}
        {day != null && <div><small>A day there</small><b>{euros(day)}</b><span>each: {euros(info!.costs!.stay)} bed, {euros(info!.costs!.food)} food, {euros(info!.costs!.transport)} around</span></div>}
      </div>
      {n > 1 && flights && (place.kind === 'country' ? facts?.city_price != null : !!price) && (
        <p className="roam-line"><b>Group of {n}:</b> {euros(place.kind === 'country' ? facts!.city_price! * n : price!.total)} in all for the flights</p>
      )}

      {climate && (
        <div className="roam-block">
          <h3 className="ex-sub">When to go</h3>
          {climate.best_months?.length ? line('Best time to visit:', `${climate.best_months.join(', ')}${climate.rough ? ' (a rough guess)' : ''}`) : null}
          {climate.month && line(`${climate.month.name}:`, `${Math.round((climate.month.high + climate.month.low) / 2)}° on an average day, about ${Math.round(climate.month.rain_mm)} mm of rain${climate.place ? ` in ${climate.place}` : ''}`)}
          {climate.months && climate.months.length === 12 && <WeatherStrip months={climate.months} month={month} />}
          <small className="muted">{climate.rough ? 'Best months are a rough guess from the latitude' : 'Typical weather, not a forecast'}</small>
        </div>
      )}

      {highlights.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">{city ? 'What to do' : `A ${Math.min(3, highlights.length)}-day taste of ${spot?.name}`}</h3>
          <div className="roam-todo">{highlights.slice(0, city ? 6 : 4).map((h) => <figure key={h}><Picture name={h} country={where} alt="" /><figcaption>{h}</figcaption></figure>)}</div>
        </div>
      )}

      {country && country.cities.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">Where to go</h3>
          <div className="roam-cities">{country.cities.map((c) => (
            <button key={c} onClick={() => onOpen({ name: c, kind: 'city', country: country.country })}>
              <Picture name={c} country={country.country} alt="" /><span>{c}</span>{cityPrices[c] && <small>{euros(cityPrices[c].each)}</small>}
            </button>
          ))}</div>
        </div>
      )}

      {(country?.facts || also.length > 0 || (city?.airports && city.airports.length > 1)) && (
        <div className="roam-block">
          <h3 className="ex-sub">Good to know</h3>
          {country?.facts && line('Capital:', country.facts.capital)}
          {country?.facts && line('Money and language:', `${country.facts.currency} · ${country.facts.languages}`)}
          {country?.facts?.plugs && line('Plugs:', `type ${country.facts.plugs} · drives on the ${country.facts.drives}`)}
          {city?.airports && city.airports.length > 1 && line('Airports:', city.airports.join(', '))}
          {also.length > 0 && <p className="roam-line"><b>Also try:</b> {also.map((a, i) => <span key={a}>{i ? ', ' : ''}<button className="roam-inline" onClick={() => onOpen({ name: a, kind: 'city', country: country!.country })}>{a}</button></span>)}</p>}
          {info?.safety && <small className="muted">Safety is a general guide, not official advice</small>}
        </div>
      )}

      {city?.nearby_ground && city.nearby_ground.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">Close by, by train or bus</h3>
          <div className="roam-near">
            {city.nearby_ground.map((g) => (
              <button key={g.name} onClick={() => onOpen({ name: g.name, kind: 'city', country: g.country })}>
                <b>{g.name}</b><span>{g.best.name} · {g.best.hours} h · €{g.best.price.low}–{g.best.price.high}</span>{g.day_trip && <small>Day trip</small>}
              </button>
            ))}
          </div>
          <small className="muted">Times and prices are estimates.</small>
        </div>
      )}

      <div className="roam-block">
        <h3 className="ex-sub">Mix the trip</h3>
        <div className="roam-mix">
          <button disabled={!target} onClick={() => onMix({ kind: 'layover', target })}><MixIcon kind="layover" /><b>Find me a layover</b><span>A night or two somewhere on the way{target && place.kind === 'country' ? ` to ${target}` : ''}</span></button>
          <button disabled={!target} onClick={() => onMix({ kind: 'pair', target })}><MixIcon kind="pair" /><b>Combine with another city</b><span>Fly into {target || 'one city'}, home from another</span></button>
          {apart && <button onClick={() => onMix({ kind: 'meet', target: '', country: where })}><MixIcon kind="meet" /><b>Meet in the middle</b><span>Where in {where} is cheapest and fairest for everyone</span></button>}
        </div>
      </div>
    </>
  );
}
