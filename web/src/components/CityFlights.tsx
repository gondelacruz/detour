import { sameCity } from '../lib/trips';
import { useEffect, useState } from 'react';
import { CheapDates, cheapestDates, PlacePrice, roamPlaces } from '../lib/api';
import { FlightOptions } from './FlightOptions';
import { addDays, shortDate, todayIso as today } from '../lib/dates';
import { euros, LEN, useRoam, useRoamGroup, waysOf, whenText } from '../lib/roamState';
import { Sheet } from './Sheet';
import { WhenPicker } from './WhenPicker';

// Flights to one city for everyone going: the dates at the top of the card (tap to change them), then each person's round trip
// from their own city. With exact dates each route can be checked live (real flights, times and a link to book); with flexible
// dates the cheapest dates on your route come first, and tapping one makes them the dates.


export function CityFlights({ city }: { city: string }) {
  const [s, set] = useRoam();
  const { people, flying, holidays, timing, group } = useRoamGroup();
  const lead = flying[0]?.from;   // the dates are found on the first flyer's route (yours unless you are not flying)
  const [price, setPrice] = useState<PlacePrice | null>(null);
  const [loading, setLoading] = useState(false);
  const [changing, setChanging] = useState(false);
  const [cheap, setCheap] = useState<CheapDates | null>(null);
  const ask = JSON.stringify({ people: group, ...timing, places: [city] });
  useEffect(() => {
    let alive = true;
    setPrice(null);
    if (!flying.length) return;
    setLoading(true);
    roamPlaces(JSON.parse(ask)).then((r) => alive && setPrice(r.places[city] || null)).catch(() => {}).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  // Flexible dates: the cheapest dates on your own route
  const flexible = s.when.kind !== 'dates';
  const nights = timing.nights || (s.when.kind === 'weekends' ? 2 : LEN.short.nights);
  const ways = waysOf(s.when);
  const chosen = 'months' in s.when && s.when.months ? s.when.months : [];
  useEffect(() => {
    let alive = true;
    setCheap(null);
    if (!flexible || !lead) return;
    // Look far enough ahead to reach the last month picked, then keep only the months picked
    const now = new Date();
    const ahead = chosen.length ? Math.max(...chosen.map((k) => (+k.slice(0, 4) - now.getFullYear()) * 12 + (+k.slice(5, 7) - 1 - now.getMonth()) + 1)) : 4;
    cheapestDates(lead, city, Math.max(1, Math.min(21, nights)), ways.join() === 'weekends', Math.max(1, Math.min(11, ahead)))
      .then((r) => alive && setCheap({ ...r, items: r.items.filter((d) => (!chosen.length || chosen.includes(d.depart.slice(0, 7)))
        && (ways.join() !== 'nights' || [1, 2, 3, 4, 5].includes(new Date(`${d.depart}T12:00`).getDay()))) }))
      .catch(() => {});
    return () => { alive = false; };
  }, [flexible, lead, city, nights, ways.join(), chosen.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const dates = s.when.kind === 'dates' ? s.when : null;
  const evening = s.when.kind === 'nights';
  const parts = price?.people || [];
  // The dates the real flights are for: yours, or with flexible dates the cheapest found on your route (else three weeks from now)
  const [cheapDone, setCheapDone] = useState(false);
  useEffect(() => { setCheapDone(false); const t = setTimeout(() => setCheapDone(true), 8000); return () => clearTimeout(t); }, [flexible, lead, city]);
  const firstCheap = cheap?.items.find((d) => d.depart >= today());
  const fallback = addDays(today(), 21);
  const flightDates = dates ? { depart: dates.start, ret: dates.end }
    : firstCheap ? { depart: firstCheap.depart, ret: firstCheap.return }
      : (cheap || cheapDone) ? { depart: fallback, ret: addDays(fallback, nights) } : null;
  return (
    <div className="card cf">
      <button className="cf-dates" onClick={() => setChanging(true)}>
        <span><small>Dates</small><b>{whenText(s.when)}</b></span><span className="cf-change">Change</span>
      </button>

      {!flying.length && <p className="small muted">Add the city you fly from (in the search bar, under Who) to see prices.</p>}
      {people.filter((p) => p.from && !sameCity(p.from, city)).map((p, i) => {
        const part = parts.find((x) => x.name === (p.me ? 'You' : p.name)) || parts[i];
        return (
          <div key={p.id} className="cf-person">
            <div className="cf-row">
              <span className="roam-initial">{(p.me ? 'Y' : p.name[0] || '?').toUpperCase()}</span>
              <span className="cf-who"><b>{p.me ? 'You' : p.name}</b><small>{p.from} → {city} · round trip</small></span>
              <b className="cf-eur">{part ? euros(part.eur) : loading ? '…' : '—'}</b>
            </div>
            {flightDates && <FlightOptions from={p.from!} to={city} depart={flightDates.depart} ret={flightDates.ret} auto={i === 0} evening={evening} />}
          </div>
        );
      })}
      {price && flying.length > 1 && <div className="cf-total"><span>{flying.length} of you, flights in all</span><b>{euros(price.total)}</b></div>}

      {flexible && cheap && cheap.items.length > 0 && (
        <div className="cf-cheap">
          <small>Cheapest dates from {cheap.origin}{cheap.live ? '' : ' (usual fare)'}</small>
          {cheap.items.map((it) => (
            <button key={it.depart} onClick={() => set({ when: { kind: 'dates', start: it.depart, end: it.return } })}>
              <span>{shortDate(it.depart)} – {shortDate(it.return)}{it.carrier ? ` · ${it.carrier}` : ''}</span><b>{it.price != null ? euros(it.price) : '—'}</b>
            </button>
          ))}
          {cheap.note && <p className="small muted">{cheap.note.replace(' Press a date to check it live.', ' Tap a date to use it, then check it live.')}</p>}
        </div>
      )}
      <p className="small muted cf-note">The big number is a usual fare per person; the flights listed are real prices for one adult{flexible ? ', on the cheapest dates found (tap other dates below to see theirs)' : ''}.</p>

      {changing && (
        <Sheet title="When?" onClose={() => setChanging(false)}>
          <WhenPicker when={s.when} holidays={holidays} onWhen={(when) => set({ when })} onDone={() => setChanging(false)} />
        </Sheet>
      )}
    </div>
  );
}
