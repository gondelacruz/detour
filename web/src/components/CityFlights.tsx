import { useEffect, useState } from 'react';
import { ApiError, CheapDates, cheapestDates, liveFlights, LiveOption, PlacePrice, roamPlaces } from '../lib/api';
import { rangeText, shortDate } from '../lib/dates';
import { euros, LEN, useRoam, useRoamGroup, waysOf, whenText } from '../lib/roamState';
import { Sheet } from './Sheet';
import { WhenPicker } from './WhenPicker';

// Flights to one city for everyone going: the dates at the top of the card (tap to change them), then each person's round trip
// from their own city. With exact dates each route can be checked live (real flights, times and a link to book); with flexible
// dates the cheapest dates on your route come first, and tapping one makes them the dates.

const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hours = (m: number) => `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;

export function CityFlights({ city }: { city: string }) {
  const [s, set] = useRoam();
  const { me, people, flying, holidays, timing, group } = useRoamGroup();
  const [price, setPrice] = useState<PlacePrice | null>(null);
  const [loading, setLoading] = useState(false);
  const [changing, setChanging] = useState(false);
  const [cheap, setCheap] = useState<CheapDates | null>(null);
  const [live, setLive] = useState<Record<string, { options?: LiveOption[]; link?: string; problem?: string; busy?: boolean }>>({});
  const ask = JSON.stringify({ people: group, ...timing, places: [city] });
  useEffect(() => {
    let alive = true;
    setPrice(null); setLive({});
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
    if (!flexible || !me.from) return;
    // Look far enough ahead to reach the last month picked, then keep only the months picked
    const now = new Date();
    const ahead = chosen.length ? Math.max(...chosen.map((k) => (+k.slice(0, 4) - now.getFullYear()) * 12 + (+k.slice(5, 7) - 1 - now.getMonth()) + 1)) : 4;
    cheapestDates(me.from, city, Math.max(1, Math.min(21, nights)), ways.join() === 'weekends', Math.max(1, Math.min(11, ahead)))
      .then((r) => alive && setCheap({ ...r, items: r.items.filter((d) => (!chosen.length || chosen.includes(d.depart.slice(0, 7)))
        && (ways.join() !== 'nights' || [1, 2, 3, 4, 5].includes(new Date(`${d.depart}T12:00`).getDay()))) }))
      .catch(() => {});
    return () => { alive = false; };
  }, [flexible, me.from, city, nights, ways.join(), chosen.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const dates = s.when.kind === 'dates' ? s.when : null;
  const evening = s.when.kind === 'nights';
  const check = (from: string) => {
    if (!dates) return;
    setLive((l) => ({ ...l, [from]: { busy: true } }));
    liveFlights(from, city, dates.start, dates.end)
      .then((r) => {
        // Leaving after work: only flights that leave from 6 pm
        const options = (r.options || []).filter((o) => !evening || o.depart >= 18 * 60).sort((a, b) => a.price - b.price).slice(0, 3);
        setLive((l) => ({ ...l, [from]: { options, link: r.google_url } }));
      })
      .catch((e) => setLive((l) => ({ ...l, [from]: { problem: e instanceof ApiError ? e.message : 'Live prices could not be checked just now.' } })));
  };
  const parts = price?.people || [];
  return (
    <div className="card cf">
      <button className="cf-dates" onClick={() => setChanging(true)}>
        <span><small>Dates</small><b>{whenText(s.when)}</b></span><span className="cf-change">Change</span>
      </button>

      {!flying.length && <p className="small muted">Add the city you fly from (in the search bar, under Who) to see prices.</p>}
      {people.filter((p) => p.from).map((p, i) => {
        const part = parts.find((x) => x.name === (p.me ? 'You' : p.name)) || parts[i];
        const l = live[p.from!];
        return (
          <div key={p.id} className="cf-person">
            <div className="cf-row">
              <span className="roam-initial">{(p.me ? 'Y' : p.name[0] || '?').toUpperCase()}</span>
              <span className="cf-who"><b>{p.me ? 'You' : p.name}</b><small>{p.from} → {city} · round trip</small></span>
              <b className="cf-eur">{part ? euros(part.eur) : loading ? '…' : '—'}</b>
            </div>
            {dates && !l && <button className="cf-live" onClick={() => check(p.from!)}>Check live flights for {rangeText(dates.start, dates.end)}</button>}
            {l?.busy && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Looking for real flights…</p>}
            {l?.problem && <p className="small muted">{l.problem}</p>}
            {l?.options && (
              <div className="cf-options">
                {!l.options.length && <p className="small muted">{evening ? 'No flight that day leaves after 6 pm.' : 'No flights found for those dates.'}</p>}
                {l.options.map((o, k) => (
                  <a key={k} className="cf-opt" href={o.google_url || l.link || '#'} target="_blank" rel="noopener noreferrer">
                    <span><b>{clock(o.depart)} – {clock(o.arrive)}</b><small>{o.carrier} · {o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''}` : 'direct'} · {hours(o.minutes)}</small></span>
                    <b>{euros(o.price)}</b>
                  </a>
                ))}
              </div>
            )}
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
      <p className="small muted cf-note">Estimates per person from stored fares{dates ? '; live flights are real prices for one adult.' : '.'}</p>

      {changing && (
        <Sheet title="When?" onClose={() => setChanging(false)}>
          <WhenPicker when={s.when} holidays={holidays} onWhen={(when) => set({ when })} onDone={() => setChanging(false)} />
        </Sheet>
      )}
    </div>
  );
}
