import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag } from '../components/Flag';
import { IconCheck } from '../components/Icons';
import { Picture } from '../components/Picture';
import { CityInfo, cityInfo, ClimateMonth, CountryInfo, countryInfo } from '../lib/api';
import { addDays, daysBetween, longDate, parse, todayIso } from '../lib/dates';
import { categoryOf } from '../lib/placeKinds';
import { countryPictures, pictureOf } from '../lib/pictures';
import { NOT_A_SPOT, slotOf, sortItems } from '../lib/schedule';
import { Block, Trip, updateTrip } from '../lib/trips';

// The vision board's picture-led cards: a postcard from the place, the days as a film strip, the weather then, where the group
// eats and sleeps, what is good to know there, and a packing list to tick.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---- What is known about the place: its weather by month, its facts (fetched once a session for each place and month) ----
type Info = Partial<CityInfo & CountryInfo>;
const infos = new Map<string, Promise<Info | null>>();
export function usePlaceInfo(trip: Trip): Info | null | undefined {
  const dest = trip.destination;
  const month = trip.dates ? Number(trip.dates.start.slice(5, 7)) : undefined;
  const key = dest ? `${dest.kind}|${dest.name}|${month || ''}` : '';
  const [got, setGot] = useState<Info | null | undefined>(undefined);
  useEffect(() => {
    if (!dest) { setGot(null); return; }
    let live = true;
    if (!infos.has(key)) {
      infos.set(key, (dest.kind === 'city' ? cityInfo(dest.name, month) : countryInfo(dest.country || dest.name, month))
        .then((x) => x as Info).catch(() => { infos.delete(key); return null; }));
    }
    infos.get(key)!.then((x) => live && setGot(x));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

const placeName = (t: Trip) => t.destination?.name || t.title;

// ---- Postcard ----

/** "Greetings from SPAIN", the big letters cut out of a picture of the place, on a picture of the place. Or three polaroids. */
export function Postcard({ trip, style, names }: { trip: Trip; style: string; names: string[] }) {
  const dest = trip.destination;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!dest) return;
    let live = true;
    (dest.kind === 'country' ? countryPictures(dest.name, 3).then((l) => l[1] || l[0] || pictureOf(dest.name, dest.country)) : pictureOf(dest.name, dest.country))
      .then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [dest?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = placeName(trip);
  if (style === 'polaroids') {
    const three = (names.length > 1 ? names.slice(1, 4) : [name, name, name]);
    return (
      <div className="pc-polas">
        {three.map((n, i) => (
          <figure key={`${n}-${i}`} className={`pola p${i}`}>
            <Picture name={n} country={dest?.country} alt="" />
            <figcaption>{n}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  const long = name.length > 9;
  return (
    <div className="postcard">
      {src ? <img className="pc-bg" src={src} alt="" /> : <Picture name={name} country={dest?.country} className="pc-bg" alt="" wide={dest?.kind === 'country'} />}
      <div className="pc-in">
        <span className="pc-hi">Greetings from</span>
        <b className={`pc-name${long ? ' long' : ''}`} style={src ? { backgroundImage: `url(${src})` } : undefined}>{name.toUpperCase()}</b>
      </div>
      <span className="pc-stamp" aria-hidden="true">{dest?.countryCode ? <Flag code={dest.countryCode} size={26} /> : '✈'}{trip.dates && <small>{longDate(trip.dates.start).replace(/^\w+ /, '')}</small>}</span>
    </div>
  );
}

// ---- The days, one picture each ----

/** Each day as a card: a picture of its main spot, its number and its name. A strip to swipe, or a grid. */
export function DayStrip({ trip, style }: { trip: Trip; style: string }) {
  const days = trip.schedule?.days || [];
  return (
    <div className={style === 'grid' ? 'ds-grid' : 'ds-strip'}>
      {days.map((d, i) => {
        const spot = sortItems(d.items).find((x) => !NOT_A_SPOT.has(x.kind) && x.kind !== 'food');
        const date = trip.dates ? addDays(trip.dates.start, i) : undefined;
        return (
          <Link key={d.id} to={`/trip/${trip.id}/schedule`} className="ds-day">
            <Picture name={spot?.name || d.stop} country={d.stop || trip.destination?.country} spot={!!spot && !!d.stop} alt="" />
            <span className="ds-num">{String(i + 1).padStart(2, '0')}</span>
            <span className="ds-txt">{date && <small>{parse(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</small>}<b>{d.title}</b></span>
          </Link>
        );
      })}
    </div>
  );
}

// ---- The weather then ----

export function Sky({ m, size = 54 }: { m: ClimateMonth; size?: number }) {
  const wet = m.rain_mm >= 90, some = m.rain_mm >= 45;
  const sun = <g><circle cx="24" cy="22" r="9" fill="#f2b33d" />{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <rect key={a} x="23" y="5" width="2" height="5" rx="1" fill="#f2b33d" transform={`rotate(${a} 24 22)`} />)}</g>;
  const cloud = <path d="M18 40h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3 7 7 0 0 0-1 13z" fill={wet ? '#9aa6b5' : '#d9dee5'} />;
  const rain = <g stroke="#5b8fd6" strokeWidth="2.2" strokeLinecap="round"><path d="M22 44l-2 5M30 44l-2 5M38 44l-2 5" /></g>;
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true">
      {!wet && sun}{(some || wet) && cloud}{wet && rain}
    </svg>
  );
}

export const feel = (m: ClimateMonth) => (m.high >= 30 ? 'Hot' : m.high >= 23 ? 'Warm' : m.high >= 16 ? 'Mild' : m.high >= 8 ? 'Cool' : 'Cold') + (m.rain_mm >= 90 ? ' and wet' : m.rain_mm >= 45 ? ', some rain' : ' and dry');

/** What the weather is usually like when the group goes (averages, never a forecast), or the whole year with their month marked. */
export function Weather({ trip, style, compact }: { trip: Trip; style: string; compact: boolean }) {
  const info = usePlaceInfo(trip);
  const c = info?.climate;
  if (info === undefined) return <p className="empty-block">Looking up the weather…</p>;
  const monthIdx = trip.dates ? parse(trip.dates.start).getMonth() : -1;
  const m = c?.month || (monthIdx >= 0 ? c?.months?.[monthIdx] : undefined);
  const best = c?.best_months || [];
  const where = c?.place && c.place !== placeName(trip) ? ` in ${c.place}` : '';
  if (style === 'months' && c?.months?.length === 12) {
    const hi = Math.max(...c.months.map((x) => x.high)), lo = Math.min(...c.months.map((x) => x.low));
    return (
      <div className="wx-year">
        <div className="wx-bars">
          {c.months.map((x, i) => (
            <span key={x.name} className={`${i === monthIdx ? 'on' : ''}${best.includes(MONTHS[i]) ? ' best' : ''}`} title={`${x.name}: ${x.high}° / ${x.low}°`}>
              <i style={{ height: `${18 + ((x.high - lo) / Math.max(1, hi - lo)) * 70}%` }}><em>{x.high}°</em></i>
              <small>{x.name[0]}</small>
            </span>
          ))}
        </div>
        <span className="small muted">Average highs{where}{best.length ? `. Best: ${best.join(', ')}` : ''}</span>
      </div>
    );
  }
  if (!m) {
    if (!best.length) return <p className="empty-block">No weather figures for this place yet.</p>;
    return (
      <div className="wx-best">
        <span className="wx-k">Best months to go</span>
        <div className="wx-dots">{MONTHS.map((n) => <span key={n} className={best.includes(n) ? 'on' : ''}>{n[0]}</span>)}</div>
        <span className="small muted">{best.join(', ')}{trip.dates ? '' : '. Pick dates to see the weather then.'}</span>
      </div>
    );
  }
  return (
    <div className={`wx-big${compact ? ' compact' : ''}`}>
      <Sky m={m} size={compact ? 46 : 62} />
      <span className="wx-t"><b>{m.high}°</b><small>{m.low}°</small></span>
      <span className="wx-say"><b>{feel(m)}</b><small>{m.name}{where} · {m.rain_mm} mm rain{c?.rough ? ' · a rough guess' : ''}</small></span>
    </div>
  );
}

// ---- Good to know ----

const MONEY: Record<string, string> = { EUR: '€', GBP: '£', USD: '$', JPY: '¥', CNY: '¥', THB: '฿', INR: '₹', KRW: '₩', TRY: '₺', ILS: '₪', VND: '₫', PHP: '₱', NGN: '₦', UAH: '₴', RUB: '₽', PLN: 'zł', CHF: 'Fr', AUD: 'A$', CAD: 'C$', NZD: 'NZ$', MXN: 'Mex$', BRL: 'R$', ZAR: 'R', AED: 'د.إ', JOD: 'JD', MAD: 'DH', EGP: 'E£' };

/** The currency, the language, the plugs, the side of the road and how safe it is, as coloured tiles or a list. */
export function Facts({ trip, style }: { trip: Trip; style: string }) {
  const info = usePlaceInfo(trip);
  if (info === undefined) return <p className="empty-block">Looking it up…</p>;
  const f = info?.facts;
  const tiles = [
    f?.currency && { k: 'Money', big: MONEY[f.currency] || f.currency, v: f.currency },
    f?.languages && { k: 'Language', big: f.languages.split(/,|\band\b/)[0].trim().slice(0, 14), v: f.languages.includes(',') ? f.languages : '' },
    f?.plugs && { k: 'Plugs', big: f.plugs.replace(/\s/g, '').split(',').slice(0, 3).join(' '), v: 'Type' },
    f?.drives && { k: 'Drives on the', big: f.drives === 'left' ? 'Left' : 'Right', v: '' },
    info?.safety && { k: 'Safety', big: info.safety.level <= 0 ? 'Safe' : info.safety.level === 1 ? 'Take care' : 'Check advice', v: info.safety.label },
  ].filter(Boolean) as { k: string; big: string; v: string }[];
  if (!tiles.length) return <p className="empty-block">Nothing to show for this place yet.</p>;
  if (style === 'list') {
    return <ul className="gk-list">{tiles.map((t) => <li key={t.k}><span>{t.k}</span><b>{t.big}{t.v && t.v !== t.big && t.v !== 'Type' ? ` · ${t.v}` : ''}</b></li>)}</ul>;
  }
  return (
    <div className="gk-tiles">
      {tiles.map((t, i) => <div key={t.k} className={`gk c${i}`}><small>{t.k}</small><b>{t.big}</b>{t.v && <span>{t.v}</span>}</div>)}
    </div>
  );
}

// ---- Where we eat, where we sleep ----

/** The places to eat in the plan and in the saved places, with when they are on. */
export function eatsOf(t: Trip): { name: string; when?: string; stop?: string }[] {
  const out: { name: string; when?: string; stop?: string }[] = [];
  (t.schedule?.days || []).forEach((d, i) => sortItems(d.items).forEach((x) => {
    if (x.kind === 'food' || categoryOf(x.kind, x.name) === 'restaurant' || categoryOf(x.kind, x.name) === 'cafe') out.push({ name: x.name, when: `Day ${i + 1} · ${slotOf(x).toLowerCase()}`, stop: d.stop });
  }));
  (t.places || []).forEach((p) => { const c = categoryOf(p.kind, p.name); if (c === 'restaurant' || c === 'cafe' || c === 'bar') out.push({ name: p.name, when: p.via ? `Saved from ${p.via.split(' · ')[0]}` : 'Saved', stop: p.stop }); });
  const seen = new Set<string>();
  return out.filter((x) => { const k = x.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

export function Eat({ trip, style }: { trip: Trip; style: string }) {
  const list = eatsOf(trip);
  const country = trip.destination?.country;
  if (style === 'list') {
    return <ol className="hl-list">{list.slice(0, 6).map((x, i) => <li key={x.name}><b>{i + 1}</b><Picture name={x.name} country={x.stop || country} alt="" className="hl-pic" /><span>{x.name}<small style={{ display: 'block', fontWeight: 400, color: 'var(--muted)', fontSize: 12 }}>{x.when}</small></span></li>)}</ol>;
  }
  return (
    <div className={`eat-grid n${Math.min(list.length, 5)}`}>
      {list.slice(0, 5).map((x, i) => (
        <div key={x.name} className={`eat e${i}`}>
          <Picture name={x.name} country={x.stop || country} alt="" />
          <span><b>{x.name}</b><small>{x.when}</small></span>
        </div>
      ))}
    </div>
  );
}

export const staysOf = (t: Trip) => (t.bookings || []).filter((b) => b.kind === 'stay');

export function Stay({ trip }: { trip: Trip }) {
  const stays = staysOf(trip);
  return (
    <div className="st-rail">
      {stays.map((b) => {
        const nights = b.date && b.until ? daysBetween(b.date, b.until) : 0;
        return (
          <Link key={b.id} to={`/trip/${trip.id}/bookings`} className="st-card">
            <Picture name={b.title} country={b.to || trip.destination?.country} alt="" also={b.to ? [b.to] : undefined} />
            <span className="st-txt">
              <small>{[b.to, nights ? `${nights} night${nights === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Where we stay'}</small>
              <b>{b.title}</b>
              {b.date && <span>{longDate(b.date)}{b.until ? ` – ${longDate(b.until)}` : ''}</span>}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

// ---- Packing ----

/** The list: the group's own, else one from the weather and the trip (sun cream for a hot month, an umbrella for a wet one). */
export function packingList(block: Block, trip: Trip, info: Info | null | undefined): string[] {
  if (block.items?.length) return block.items;
  const out = ['Passport', 'Phone charger', 'Comfy walking shoes'];
  const m = info?.climate?.month || (trip.dates ? info?.climate?.months?.[parse(trip.dates.start).getMonth()] : undefined);
  if (info?.facts?.plugs && !/\bG\b/.test(info.facts.plugs)) out.push(`Plug adapter (type ${info.facts.plugs.split(',')[0].trim()})`);
  if (m && m.high >= 24) out.push('Sun cream', 'Sunglasses');
  if (m && m.high >= 27) out.push('Swimwear');
  if (m && m.low <= 8) out.push('Warm jacket');
  if (m && m.rain_mm >= 60) out.push('Umbrella');
  if ((trip.schedule?.days.length || 0) > 5) out.push('Laundry bag');
  return out;
}

export function Packing({ trip, block }: { trip: Trip; block: Block }) {
  const info = usePlaceInfo(trip);
  const items = packingList(block, trip, info);
  const packed = new Set(trip.packed || []);
  const done = items.filter((x) => packed.has(x)).length;
  const toggle = (x: string) => updateTrip(trip.id, (t) => {
    const s = new Set(t.packed || []);
    if (s.has(x)) s.delete(x); else s.add(x);
    return { ...t, packed: [...s] };
  });
  return (
    <div className="pk">
      <span className="pk-bar" aria-hidden="true"><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></span>
      <ul className="pk-list">
        {items.map((x) => (
          <li key={x}>
            <button role="checkbox" aria-checked={packed.has(x)} className={packed.has(x) ? 'on' : ''} onClick={(e) => { e.stopPropagation(); toggle(x); }}>
              <i>{packed.has(x) && <IconCheck size={12} />}</i>{x}
            </button>
          </li>
        ))}
      </ul>
      <span className="small muted">{done} of {items.length} packed{trip.dates && daysBetween(todayIso(), trip.dates.start) > 0 ? ` · ${daysBetween(todayIso(), trip.dates.start)} days to go` : ''}</span>
    </div>
  );
}
