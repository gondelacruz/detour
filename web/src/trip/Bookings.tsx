import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { IconBed, IconBus, IconCheck, IconPlane, IconPlus, IconSearch, IconTicket, IconTrain } from '../components/Icons';
import { PersonForm } from '../components/PersonForm';
import { openLater, Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { flightLink, stayLink } from '../lib/api';
import { longDate } from '../lib/dates';
import { euro } from '../lib/money';
import { stopRanges } from '../lib/schedule';
import { Booking, BookingKind, Person, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

const KINDS: { id: BookingKind; label: string }[] = [
  { id: 'flight', label: 'Flight' }, { id: 'train', label: 'Train' }, { id: 'bus', label: 'Bus' }, { id: 'boat', label: 'Boat' },
  { id: 'car', label: 'Car' }, { id: 'stay', label: 'Stay' }, { id: 'other', label: 'Ticket or tour' },
];
const kindIcon = (k: BookingKind) => (k === 'stay' ? <IconBed /> : k === 'train' ? <IconTrain /> : k === 'bus' ? <IconBus /> : k === 'flight' ? <IconPlane /> : <IconTicket />);
const AVATARS = ['#1c1c1a', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];

/** Everything to book: each person's flights from home, getting between places, where everyone sleeps, and any other ticket. */
export default function Bookings() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const [form, setForm] = useState<Partial<Booking> | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const [flight, setFlight] = useState<Partial<Booking> | null>(null);
  const bookings = trip.bookings || [];
  const ranges = stopRanges(trip);
  const first = ranges[0]?.name, last = ranges[ranges.length - 1]?.name;
  const save = (b: Booking) => { updateTrip(trip.id, (t) => ({ ...t, bookings: (t.bookings || []).some((x) => x.id === b.id) ? t.bookings!.map((x) => (x.id === b.id ? b : x)) : [...(t.bookings || []), b] })); setForm(null); };
  const remove = (id: string) => { updateTrip(trip.id, (t) => ({ ...t, bookings: (t.bookings || []).filter((x) => x.id !== id) })); setForm(null); };
  const fail = (msg: string) => toast(msg);

  if (!trip.destination) return <div className="empty-board"><b className="serif" style={{ fontSize: 18 }}>Pick a destination first</b><p className="small muted" style={{ marginTop: 4 }}>Then flights and stays show here. <Link to={`/trip/${trip.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to the trip</Link></p></div>;

  const legs = ranges.slice(1).map((r, i) => ({ from: ranges[i].name, to: r.name, date: r.checkin }));
  const isLeg = (b: Booking) => b.kind !== 'stay' && b.kind !== 'other' && legs.some((l) => l.from === b.from && l.to === b.to);
  const flightsOf = (p: Person) => bookings.filter((b) => b.kind === 'flight' && !isLeg(b) && (b.who || []).includes(p.id));
  const booked = trip.people.filter((p) => flightsOf(p).length).length;
  const stayAt = (stop: string) => bookings.filter((b) => b.kind === 'stay' && b.to === stop);
  const legBookings = (from: string, to: string) => bookings.filter((b) => isLeg(b) && b.from === from && b.to === to);
  const other = bookings.filter((b) => b.kind !== 'stay' && !isLeg(b) && !(b.kind === 'flight' && (b.who || []).length));
  const spent = bookings.reduce((n, b) => n + (b.price || 0), 0);

  return (
    <>
      <section className="bk">
        <h2 className="serif">Where you sleep</h2>
        {ranges.map((r) => {
          const got = stayAt(r.name);
          const areas = (trip.schedule?.stay || []).filter((s) => s.stop === r.name).slice(0, 2);
          const add = () => setForm({ kind: 'stay', to: r.name, date: r.checkin, until: r.checkout, title: '', who: trip.people.map((p) => p.id) });
          return (
            <div key={r.name} className="card stay-card">
              <div className="stay-head">
                <b className="serif">{r.name}</b>
                <span className="small muted">{r.nights} night{r.nights === 1 ? '' : 's'}{r.checkin && r.checkout ? ` · ${longDate(r.checkin)} – ${longDate(r.checkout)}` : ''}</span>
              </div>
              {got.map((b) => (
                <button key={b.id} className="stay-got" onClick={() => setForm(b)}>
                  <span className="ico" style={{ background: '#fdebe3', color: 'var(--red)' }}><IconBed /></span>
                  <span style={{ flex: 1, minWidth: 0 }}><b>{b.title}</b><span className="small muted">{[b.code, b.price ? euro(b.price) : ''].filter(Boolean).join(' · ') || 'Booked'}</span></span>
                  <span className="muted">›</span>
                </button>
              ))}
              <button className="stay-add" onClick={add}>
                <span className="stay-plus"><IconPlus size={14} /></span>
                <span style={{ flex: 1, minWidth: 0 }}><b>{got.length ? 'Add another place' : 'Add where you stay'}</b><span className="small muted">Hotel, Airbnb, friends or anything else</span></span>
                <span className="muted">→</span>
              </button>
              {!got.length && areas.map((a) => <p key={a.area} className="small stay-area"><b>{a.area}</b>: {a.why}</p>)}
              <button className="link-btn stay-explore" onClick={() => openLater(async () => (await stayLink(r.name, r.checkin, r.checkout, trip.people.length)).url, fail)}>Explore hotels and areas</button>
            </div>
          );
        })}
      </section>

      <section className="bk">
        <div className="between"><h2 className="serif">Flights</h2><span className="small muted">{booked} of {trip.people.length} booked</span></div>
        {trip.people.map((p, i) => (
          <FlightCard key={p.id} trip={trip} person={p} color={AVATARS[i % AVATARS.length]} to={first!} home={last!} flights={flightsOf(p)}
            onFind={() => openLater(async () => (await flightLink(p.from!, first!, trip.dates?.start, trip.dates ? trip.dates.end : undefined)).url, fail)}
            onBooked={(b) => setFlight(b || { kind: 'flight', who: [p.id], from: p.from, to: first, date: trip.dates?.start, back: { date: trip.dates?.end } })}
            onHome={() => setPerson(p)} />
        ))}
      </section>

      {legs.length > 0 && (
        <section className="bk">
          <h2 className="serif">Getting between places</h2>
          {legs.map((l) => {
            const got = legBookings(l.from, l.to);
            return (
              <div key={`${l.from}-${l.to}`} className="card bk-row">
                <span className="ico" style={{ background: '#eef0fb', color: '#3a4790' }}><IconTrain /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: 'block', fontSize: 14 }}>{l.from} → {l.to}</b>
                  {got.length ? got.map((b) => <button key={b.id} className="bk-done" onClick={() => setForm(b)}>✓ {KINDS.find((k) => k.id === b.kind)?.label}{b.time ? ` at ${b.time}` : ''}{b.code ? ` · ${b.code}` : ''}</button>)
                    : <span className="small muted">{l.date ? longDate(l.date) : 'Not booked yet'}</span>}
                </span>
                <span className="bk-actions">
                  {!got.length && <button className="btn" style={{ padding: '8px 12px', fontSize: 12.5 }} onClick={() => openLater(async () => (await flightLink(l.from, l.to, l.date, undefined, trip.people.length)).url, fail)}>See flights</button>}
                  <button className="btn ghost small" style={{ padding: 0 }} onClick={() => setForm({ kind: 'train', from: l.from, to: l.to, date: l.date, title: `${l.from} → ${l.to}`, who: trip.people.map((p) => p.id) })}>{got.length ? '+ Another' : 'Add how you go'}</button>
                </span>
              </div>
            );
          })}
        </section>
      )}


      <section className="bk">
        <div className="between"><h2 className="serif">Tickets and tours</h2><button className="btn ghost small" style={{ padding: 0, color: 'var(--accent)' }} onClick={() => setForm({ kind: 'other', title: '', who: trip.people.map((p) => p.id) })}>+ Add</button></div>
        {other.map((b) => (
          <button key={b.id} className="card bk-row" style={{ width: '100%', textAlign: 'left' }} onClick={() => setForm(b)}>
            <span className="ico" style={{ background: '#f1efe8' }}>{kindIcon(b.kind)}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 14 }}>{b.title}</b><span className="small muted">{[b.date && longDate(b.date), b.time, b.code].filter(Boolean).join(' · ') || 'No date yet'}</span></span>
            {b.price ? <b className="small">{euro(b.price)}</b> : null}
          </button>
        ))}
        {!other.length && <p className="small muted" style={{ margin: '0 2px' }}>Museum tickets, tours, a rental car: keep the booking codes here.</p>}
      </section>
      {spent > 0 && <p className="small muted" style={{ textAlign: 'center', marginTop: 10 }}>{euro(spent)} booked so far.</p>}

      {flight && <FlightForm value={flight} trip={trip} onSave={(b) => { save(b); setFlight(null); }} onRemove={flight.id ? () => { remove(flight.id!); setFlight(null); } : undefined} onClose={() => setFlight(null)} />}
      {form && <BookingForm value={form} trip={trip} onSave={save} onRemove={form.id ? () => remove(form.id!) : undefined} onClose={() => setForm(null)} />}
      {person && (
        <Sheet title={`Where ${person.me ? 'do you' : `does ${person.name}`} fly from?`} onClose={() => setPerson(null)}>
          <PersonForm person={person} nameLocked onSave={(p) => { updateTrip(trip.id, (t) => ({ ...t, people: t.people.map((x) => (x.id === p.id ? p : x)) })); setPerson(null); }} onCancel={() => setPerson(null)} />
        </Sheet>
      )}
    </>
  );
}

function BookingForm({ value, trip, onSave, onRemove, onClose }: {
  value: Partial<Booking>; trip: TripContext['trip']; onSave: (b: Booking) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [b, setB] = useState<Partial<Booking>>(value);
  const set = (patch: Partial<Booking>) => setB({ ...b, ...patch });
  const transport = b.kind !== 'stay' && b.kind !== 'other';
  const title = b.title?.trim() || (transport && b.from && b.to ? `${b.from} → ${b.to}` : '');
  return (
    <Sheet title={value.id ? 'The booking' : 'Add a booking'} onClose={onClose}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {KINDS.map((k) => <button key={k.id} className={`chip${b.kind === k.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={b.kind === k.id} onClick={() => set({ kind: k.id })}>{k.label}</button>)}
      </div>
      <div className="form-grid">
        <label className="span2">{b.kind === 'stay' ? 'Name of the place' : 'What'}<input className="field" value={b.title || ''} placeholder={b.kind === 'stay' ? 'Hotel, hostel, Airbnb, a friend…' : transport ? 'e.g. TAP TP1023' : 'e.g. Sagrada Família tickets'} onChange={(e) => set({ title: e.target.value })} /></label>
        {transport && <label>From<input className="field" value={b.from || ''} onChange={(e) => set({ from: e.target.value })} /></label>}
        {transport && <label>To<input className="field" value={b.to || ''} onChange={(e) => set({ to: e.target.value })} /></label>}
        <label>{b.kind === 'stay' ? 'Check-in' : 'Date'}<input type="date" className="field" value={b.date || ''} onChange={(e) => set({ date: e.target.value })} /></label>
        {b.kind === 'stay' ? <label>Check-out<input type="date" className="field" value={b.until || ''} onChange={(e) => set({ until: e.target.value })} /></label>
          : <label>Time<input type="time" className="field" value={b.time || ''} onChange={(e) => set({ time: e.target.value })} /></label>}
        <label>Booking code<input className="field" value={b.code || ''} onChange={(e) => set({ code: e.target.value })} /></label>
        <label>Price (€, total)<input type="number" inputMode="decimal" min="0" step="0.01" className="field" value={b.price ?? ''} onChange={(e) => set({ price: e.target.value ? Number(e.target.value) : undefined })} /></label>
        <label className="span2">Link<input className="field" inputMode="url" value={b.link || ''} placeholder="The confirmation or the listing" onChange={(e) => set({ link: e.target.value })} /></label>
      </div>
      <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>For</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {trip.people.map((p) => {
          const on = (b.who || []).includes(p.id);
          return <button key={p.id} className={`chip${on ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={on} onClick={() => set({ who: on ? (b.who || []).filter((x) => x !== p.id) : [...(b.who || []), p.id] })}>{p.me && p.name === 'You' ? 'You' : p.name}</button>;
        })}
      </div>
      {b.link && /^https:\/\//.test(b.link) && <a className="small" href={b.link} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 10, color: 'var(--accent)', fontWeight: 600 }}>Open the link</a>}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
        {onRemove ? <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={onRemove}>Remove</button> : <span />}
        <button className="btn" disabled={!title} onClick={() => onSave({ id: b.id || uid(), kind: b.kind || 'other', ...b, title } as Booking)}><IconPlus size={14} />{value.id ? 'Save' : 'Add'}</button>
      </div>
    </Sheet>
  );
}

/** One person's flights, drawn like a boarding pass: home to the trip and back. Booked, the pass shows the flights and the code. */
function FlightCard({ trip, person, color, to, home, flights, onFind, onBooked, onHome }: {
  trip: TripContext['trip']; person: Person; color: string; to: string; home: string; flights: Booking[];
  onFind: () => void; onBooked: (b?: Booking) => void; onHome: () => void;
}) {
  const name = person.me ? (person.name === 'You' ? 'You' : `${person.name} (you)`) : person.name;
  const b = flights[0];
  const out = b?.date || trip.dates?.start, back = b?.back?.date || trip.dates?.end;
  return (
    <div className={`fl-card${b ? ' booked' : ''}`}>
      <div className="fl-who">
        <span className="avatar" style={{ background: color, width: 32, height: 32, fontSize: 12.5 }}>{person.name[0]?.toUpperCase()}</span>
        <b>{name}</b>
        <span className={`fl-status${b ? ' ok' : ''}`}>{b ? 'Booked' : person.from ? 'To book' : 'Home city?'}</span>
      </div>
      {person.from ? (
        <>
          <div className="fl-route">
            <span><small>From</small><b>{person.from}</b><small>{out ? longDate(out) : 'Date to pick'}</small></span>
            <span className="fl-line" aria-hidden="true"><i /><IconPlane /><i /></span>
            <span className="end"><small>To</small><b>{to}</b><small>{back ? `back ${longDate(back)}${home !== to ? ` from ${home}` : ''}` : ''}</small></span>
          </div>
          {b ? (
            <button className="fl-ticket" onClick={() => onBooked(b)} aria-label={`${name}'s flights: change`}>
              <span className="fl-leg"><small>Out</small><b>{[b.flightNo, b.time].filter(Boolean).join(' · ') || longDate(b.date || '') || 'Booked'}</b></span>
              {(b.back?.flightNo || b.back?.time || b.back?.date) && <span className="fl-leg"><small>Back</small><b>{[b.back.flightNo, b.back.time].filter(Boolean).join(' · ') || (b.back.date ? longDate(b.back.date) : '')}</b></span>}
              <span className="fl-leg ref"><small>Booking</small><b>{b.code || '—'}</b></span>
              {b.price ? <span className="fl-leg"><small>Paid</small><b>{euro(b.price)}</b></span> : null}
            </button>
          ) : (
            <div className="fl-actions">
              <button className="btn" onClick={onFind}><IconSearch size={16} />Find flights</button>
              <button className="btn line" onClick={() => onBooked()}>I've booked</button>
            </div>
          )}
        </>
      ) : (
        <div className="fl-actions"><button className="btn line" onClick={onHome}>Add {person.me ? 'your' : 'their'} home city</button></div>
      )}
    </div>
  );
}

/** Booked flights: the way out and the way back, the booking code and what it cost, and who it is for. */
function FlightForm({ value, trip, onSave, onRemove, onClose }: {
  value: Partial<Booking>; trip: TripContext['trip']; onSave: (b: Booking) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [b, setB] = useState<Partial<Booking>>(value);
  const [oneWay, setOneWay] = useState(!!value.id && !value.back);
  const set = (patch: Partial<Booking>) => setB({ ...b, ...patch });
  const setBack = (patch: NonNullable<Booking['back']>) => setB({ ...b, back: { ...(b.back || {}), ...patch } });
  const who = (b.who || []).map((id) => trip.people.find((p) => p.id === id)).filter(Boolean) as Person[];
  return (
    <Sheet title={who.length === 1 ? (who[0].me ? 'Your flights' : `${who[0].name}'s flights`) : 'The flights'} onClose={onClose}>
      <div className="ff-leg">
        <div className="ff-head"><span className="ff-k">Out</span><b>{b.from || 'Home'} → {b.to || 'There'}</b></div>
        <div className="ff-grid">
          <label>Date<input type="date" className="field" value={b.date || ''} onChange={(e) => set({ date: e.target.value })} /></label>
          <label>Time<input type="time" className="field" value={b.time || ''} onChange={(e) => set({ time: e.target.value })} /></label>
          <label className="wide">Flight<input className="field" value={b.flightNo || ''} placeholder="e.g. TP 1023" onChange={(e) => set({ flightNo: e.target.value.toUpperCase() })} /></label>
        </div>
      </div>
      <div className="ff-leg">
        <div className="ff-head"><span className="ff-k">Back</span><b>{b.to || 'There'} → {b.from || 'Home'}</b>
          <label className="ff-oneway"><input type="checkbox" checked={oneWay} onChange={(e) => setOneWay(e.target.checked)} /> One way</label>
        </div>
        {!oneWay && (
          <div className="ff-grid">
            <label>Date<input type="date" className="field" value={b.back?.date || ''} onChange={(e) => setBack({ date: e.target.value })} /></label>
            <label>Time<input type="time" className="field" value={b.back?.time || ''} onChange={(e) => setBack({ time: e.target.value })} /></label>
            <label className="wide">Flight<input className="field" value={b.back?.flightNo || ''} placeholder="e.g. TP 1026" onChange={(e) => setBack({ flightNo: e.target.value.toUpperCase() })} /></label>
          </div>
        )}
      </div>
      <div className="ff-grid" style={{ marginTop: 4 }}>
        <label>Booking code<input className="field" value={b.code || ''} placeholder="ABC123" onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></label>
        <label>Price (€, total)<input type="number" inputMode="decimal" min="0" step="0.01" className="field" value={b.price ?? ''} onChange={(e) => set({ price: e.target.value ? Number(e.target.value) : undefined })} /></label>
      </div>
      <span className="k" style={{ display: 'block', margin: '14px 0 6px' }}>On this booking</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {trip.people.map((p) => {
          const on = (b.who || []).includes(p.id);
          return <button key={p.id} className={`chip${on ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={on} onClick={() => set({ who: on ? (b.who || []).filter((x) => x !== p.id) : [...(b.who || []), p.id] })}>{p.me && p.name === 'You' ? 'You' : p.name}</button>;
        })}
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 18 }}>
        {onRemove ? <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={onRemove}>Remove</button> : <span />}
        <button className="btn" onClick={() => onSave({
          id: b.id || uid(), kind: 'flight', ...b, back: oneWay ? undefined : b.back,
          title: b.flightNo || `${b.from || ''} → ${b.to || ''}`,
        } as Booking)}><IconCheck size={15} />Save</button>
      </div>
    </Sheet>
  );
}
