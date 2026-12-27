import { Link } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { IconBed, IconNext, IconPlus, IconSpark } from '../components/Icons';
import { useAccount } from '../lib/account';
import { daysBetween, longDate, parse, todayIso } from '../lib/dates';
import { euro } from '../lib/money';
import { readiness } from '../lib/readiness';
import { NOT_A_SPOT, sortItems, stopRanges } from '../lib/schedule';
import { daysOf, Trip, useTrips } from '../lib/trips';
import { boardThings, dayOfThing } from '../lib/vision';
import { feel, Sky, usePlaceInfo } from './BoardBlocks';
import { AVATARS, useCostsFor } from './VisionBoard';

// The trip at a glance: how long until it starts, the weather then, what it costs each and who is going; how ready it is; the
// route with where everyone sleeps; the days in pictures; and the way into the Vision board and For you.

export function Overview({ trip, onPickDates }: { trip: Trip; onPickDates: () => void }) {
  const account = useAccount();
  const ready = readiness(trip, account.homeCountry);
  return (
    <div className="ov">
      <Glance trip={trip} onPickDates={onPickDates} />
      {ready.parts.length > 0 && <Ready trip={trip} ready={ready} />}
      <Route trip={trip} />
      <Days trip={trip} />
      <Doors trip={trip} />
    </div>
  );
}

// ---- At a glance ----

function Glance({ trip, onPickDates }: { trip: Trip; onPickDates: () => void }) {
  const info = usePlaceInfo(trip);
  useCostsFor(trip);
  const days = daysOf(trip);
  const n = trip.dates ? daysBetween(todayIso(), trip.dates.start) : null;
  const on = trip.dates && n !== null && n <= 0 && trip.dates.end >= todayIso();
  const month = trip.dates ? parse(trip.dates.start).getMonth() : -1;
  const m = info?.climate?.month || (month >= 0 ? info?.climate?.months?.[month] : undefined);
  const each = trip.costs && days ? trip.costs.stay * Math.max(1, days - 1) + (trip.costs.food + trip.costs.transport) * days : 0;
  const booked = (trip.bookings || []).reduce((s, b) => s + (b.price || 0), 0) / Math.max(1, trip.people.length);
  return (
    <div className="ov-glance">
      <div className="ov-count">
        {trip.dates ? (
          <>
            <span className="ov-big serif">{on ? `Day ${daysBetween(trip.dates.start, todayIso()) + 1}` : n! > 0 ? n : '✓'}</span>
            <span className="ov-count-txt">
              <b>{on ? `of ${days}, enjoy it` : n! > 0 ? `day${n === 1 ? '' : 's'} to go` : 'Been and done'}</b>
              <small>{longDate(trip.dates.start)} – {longDate(trip.dates.end)}</small>
            </span>
          </>
        ) : (
          <>
            <span className="ov-count-txt"><b>No dates yet</b><small>{days ? `${days} days in mind` : 'Pick them to plan the days'}</small></span>
            <button className="btn ov-dates" onClick={onPickDates}>Pick dates</button>
          </>
        )}
        <span className="ov-faces" aria-label={`${trip.people.length} going: ${trip.people.map((p) => p.name).join(', ')}`}>
          {trip.people.slice(0, 4).map((p, i) => <i key={p.id} style={{ background: AVATARS[(i + 1) % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</i>)}
          {trip.people.length > 4 && <i className="more">+{trip.people.length - 4}</i>}
        </span>
      </div>
      <div className="ov-tile ov-wx">
        {m ? <>
          <Sky m={m} size={44} />
          <span><b>{m.high}°<small> / {m.low}°</small></b><small>{feel(m)}</small></span>
        </> : <span><b className="ov-dim">{info === undefined ? '…' : '—'}</b><small>{trip.dates ? 'Weather then' : 'Pick dates for the weather'}</small></span>}
      </div>
      <div className="ov-tile ov-money">
        <span><b>{each ? `≈ ${euro(each)}` : '—'}</b><small>{each ? `each, ${days} days without flights` : 'Working out the cost'}</small></span>
        {booked > 0 && <span className="ov-booked">{euro(Math.round(booked))} booked each</span>}
      </div>
    </div>
  );
}

// ---- Ready to go ----

function Ready({ trip, ready }: { trip: Trip; ready: ReturnType<typeof readiness> }) {
  const pct = Math.round(ready.share * 100);
  return (
    <section className="ov-card ov-ready">
      <div className="ov-ready-top">
        <svg width="58" height="58" viewBox="0 0 36 36" role="img" aria-label={`${pct}% ready`}>
          <circle cx="18" cy="18" r="15" fill="none" stroke="#eceae3" strokeWidth="3.6" />
          <circle cx="18" cy="18" r="15" fill="none" stroke={pct >= 100 ? '#2f9e6f' : 'var(--accent)'} strokeWidth="3.6" strokeDasharray={`${ready.share * 94.2} 100`} strokeLinecap="round" transform="rotate(-90 18 18)" />
          <text x="18" y="21" textAnchor="middle" fontSize="9" fontWeight="700" fill="currentColor">{pct}%</text>
        </svg>
        <span><b className="serif">{pct >= 100 ? 'Ready to go' : pct >= 60 ? 'Nearly there' : 'Getting ready'}</b><small>{ready.parts.filter((p) => p.done < p.of).map((p) => p.label.toLowerCase()).join(', ') || 'Everything is sorted'}{pct < 100 ? ' to sort' : ''}</small></span>
      </div>
      <div className="ov-parts">
        {ready.parts.map((p) => (
          <Link key={p.key} to={`/trip/${trip.id}/${p.to}`} className={`ov-part${p.done >= p.of ? ' ok' : ''}`}>
            <span className="ov-part-top"><b>{p.label}</b><small>{p.done}/{p.of}</small></span>
            <span className="ov-bar"><i style={{ width: `${p.of ? (p.done / p.of) * 100 : 100}%` }} /></span>
            <small className="ov-part-line">{p.line}</small>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ---- The route, with where everyone sleeps ----

function Route({ trip }: { trip: Trip }) {
  const ranges = stopRanges(trip);
  if (!ranges.length) return null;
  const stays = (trip.bookings || []).filter((b) => b.kind === 'stay');
  return (
    <section className="ov-sec">
      <div className="ov-h"><h2 className="serif">{ranges.length > 1 ? 'The route' : 'Where you stay'}</h2><Link to={`/trip/${trip.id}/bookings`}>Bookings <IconNext /></Link></div>
      <div className="ov-route">
        {ranges.map((r, i) => {
          const bed = stays.find((b) => (b.to || '').toLowerCase() === r.name.toLowerCase());
          return (
            <Link key={r.name} to={`/trip/${trip.id}/${bed ? 'bookings' : 'bookings'}`} className="ov-stop">
              <Picture name={r.name} country={trip.destination?.country} alt="" />
              <span className="ov-stop-n">{i + 1}</span>
              <span className="ov-stop-txt">
                <small>{r.checkin ? `${longDate(r.checkin)} · ` : ''}{r.nights} night{r.nights === 1 ? '' : 's'}</small>
                <b>{r.name}</b>
                <span className={`ov-bed${bed ? '' : ' none'}`}>{bed ? <><IconBed />{bed.title}</> : <><IconPlus size={11} />Add where you sleep</>}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

// ---- The days ----

function Days({ trip }: { trip: Trip }) {
  const days = trip.schedule?.days || [];
  if (!days.length) return null;
  const today = todayIso();
  return (
    <section className="ov-sec">
      <div className="ov-h"><h2 className="serif">Your days</h2><Link to={`/trip/${trip.id}/schedule`}>Schedule <IconNext /></Link></div>
      <div className="ov-days">
        {days.map((d, i) => {
          const things = sortItems(d.items).filter((x) => !NOT_A_SPOT.has(x.kind));
          const spot = things.find((x) => x.kind !== 'food') || things[0];
          const date = trip.dates ? parse(trip.dates.start) : null;
          if (date) date.setDate(date.getDate() + i);
          const iso = date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : '';
          return (
            <Link key={d.id} to={`/trip/${trip.id}/schedule`} className={`ov-day${iso === today ? ' now' : ''}`}>
              <Picture name={spot?.name || d.stop} country={d.stop || trip.destination?.country} spot={!!spot && !!d.stop} alt="" />
              <span className="ov-day-n">{iso === today ? 'Today' : `Day ${i + 1}`}</span>
              <span className="ov-day-txt">
                {date && <small>{date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</small>}
                <b>{d.title}</b>
                <small>{things.length ? `${things.length} thing${things.length === 1 ? '' : 's'}` : 'Nothing yet'}</small>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

// ---- Into the Vision board and For you ----

function Doors({ trip }: { trip: Trip }) {
  const things = boardThings(trip, useTrips());
  const names = things.slice(0, 4).map((x) => ({ name: x.name, city: x.city }));
  while (names.length < 4) names.push({ name: [...(trip.highlights || []), trip.destination?.name || trip.title][names.length % Math.max(1, (trip.highlights || []).length + 1)] || trip.title, city: '' });
  const waiting = things.filter((x) => dayOfThing(trip, x) < 0).length;
  const tips = trip.ai?.advice?.tips || [];
  const recs = trip.ai?.advice?.picks || [];
  return (
    <section className="ov-doors">
      <Link to={`/trip/${trip.id}/board`} className="ov-door ov-vb">
        <span className="ov-collage">{names.map((n, i) => <Picture key={`${n.name}-${i}`} name={n.name} country={n.city || trip.destination?.country} place={!!n.city} alt="" />)}</span>
        <span className="ov-door-txt"><b className="serif">Vision board</b><small>{things.length ? `${things.length} saved${waiting ? ` · ${waiting} not on a day` : ''}` : 'Save things from Explore or a link'}</small></span>
      </Link>
      <Link to={`/trip/${trip.id}/foryou`} className="ov-door ov-fy">
        <span className="ai-ico" aria-hidden="true"><IconSpark size={16} /></span>
        <b className="serif">For you</b>
        <small>{tips[0] ? tips[0].title : 'Tips, picks and your to do list'}</small>
        <span className="ov-fy-n">{recs.length ? `${recs.length} recommended` : 'Ask the AI'}<IconNext /></span>
      </Link>
    </section>
  );
}
