import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { IconBed, IconBus, IconCheck, IconClose, IconPlane, IconPlus, IconSearch, IconTicket, IconTrain } from '../components/Icons';
import { PersonForm } from '../components/PersonForm';
import { FlightOptions } from '../components/FlightOptions';
import { ImportBookings } from '../components/ImportBookings';
import { openLater, Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { flightLink, stayLink } from '../lib/api';
import { length, logoOf, lookUp, withFlightsOnDays } from '../lib/flights';
import { longDate } from '../lib/dates';
import { euro } from '../lib/money';
import { stopRanges } from '../lib/schedule';
import { Booking, BookingKind, FlightLeg, flyersOf, livesThere, Person, uid, updateTrip } from '../lib/trips';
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
  const [finding, setFinding] = useState<Person | null>(null);
  // Bookings are only looked at until Edit is pressed: then the add buttons, the import box and changing a booking appear
  const [editing, setEditing] = useState(false);
  const bookings = trip.bookings || [];
  const ranges = stopRanges(trip);
  const first = ranges[0]?.name, last = ranges[ranges.length - 1]?.name;
  const save = (b: Booking) => { updateTrip(trip.id, (t) => ({ ...t, bookings: (t.bookings || []).some((x) => x.id === b.id) ? t.bookings!.map((x) => (x.id === b.id ? b : x)) : [...(t.bookings || []), b] })); setForm(null); };
  // A flight taken away also takes its landing and flight home off the schedule
  const remove = (id: string) => { updateTrip(trip.id, (t) => { const gone = (t.bookings || []).find((x) => x.id === id); const next = { ...t, bookings: (t.bookings || []).filter((x) => x.id !== id) }; return gone?.kind === 'flight' ? withFlightsOnDays(next, { ...gone, legs: [] }) : next; }); setForm(null); };
  const fail = (msg: string) => toast(msg);

  if (!trip.destination) return <div className="empty-board"><b className="serif" style={{ fontSize: 18 }}>Pick a destination first</b><p className="small muted" style={{ marginTop: 4 }}>Then flights and stays show here. <Link to={`/trip/${trip.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>Back to the trip</Link></p></div>;

  const legs = ranges.slice(1).map((r, i) => ({ from: ranges[i].name, to: r.name, date: r.checkin }));
  const isLeg = (b: Booking) => b.kind !== 'stay' && b.kind !== 'other' && legs.some((l) => l.from === b.from && l.to === b.to);
  const flightsOf = (p: Person) => bookings.filter((b) => b.kind === 'flight' && !isLeg(b) && (b.who || []).includes(p.id));
  const flyers = flyersOf(trip);
  const booked = flyers.filter((p) => flightsOf(p).length).length;
  const stayAt = (stop: string) => bookings.filter((b) => b.kind === 'stay' && b.to === stop);
  const legBookings = (from: string, to: string) => bookings.filter((b) => isLeg(b) && b.from === from && b.to === to);
  const other = bookings.filter((b) => b.kind !== 'stay' && !isLeg(b) && !(b.kind === 'flight' && (b.who || []).length));
  const spent = bookings.reduce((n, b) => n + (b.price || 0), 0);

  return (
    <>
      <div className="bk-top">
        <span className="small muted">{editing ? 'Add bookings or tap one to change it' : bookings.length ? `${bookings.length} booking${bookings.length === 1 ? '' : 's'}${spent ? ` · ${euro(spent)}` : ''}` : 'Nothing booked yet'}</span>
        <button className={`btn small bk-edit${editing ? ' on' : ' line'}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? <><IconCheck size={14} />Done</> : 'Edit'}
        </button>
      </div>
      {editing && <ImportBookings trip={trip} />}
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
                editing ? (
                  <button key={b.id} className="stay-got" onClick={() => setForm(b)}>
                    <span className="ico" style={{ background: '#fdebe3', color: 'var(--red)' }}><IconBed /></span>
                    <span style={{ flex: 1, minWidth: 0 }}><b>{b.title}</b><span className="small muted">{[b.code, b.price ? euro(b.price) : ''].filter(Boolean).join(' · ') || 'Booked'}</span></span>
                    <span className="bk-change">Change</span>
                  </button>
                ) : (
                  <div key={b.id} className="stay-got">
                    <span className="ico" style={{ background: '#fdebe3', color: 'var(--red)' }}><IconBed /></span>
                    <span style={{ flex: 1, minWidth: 0 }}><b>{b.title}</b><span className="small muted">{[b.code, b.price ? euro(b.price) : ''].filter(Boolean).join(' · ') || 'Booked'}</span></span>
                    {b.link && /^https:\/\//.test(b.link) && <a className="bk-open" href={b.link} target="_blank" rel="noreferrer">Open</a>}
                  </div>
                )
              ))}
              {editing ? (
                <button className="stay-add" onClick={add}>
                  <span className="stay-plus"><IconPlus size={14} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}><b>{got.length ? 'Add another place' : 'Add where you stay'}</b><span className="small muted">Hotel, Airbnb, friends or anything else</span></span>
                  <span className="muted">→</span>
                </button>
              ) : !got.length && <p className="small muted bk-none">Not booked yet</p>}
              {!got.length && areas.map((a) => <p key={a.area} className="small stay-area"><b>{a.area}</b>: {a.why}</p>)}
              <button className="link-btn stay-explore" onClick={() => openLater(async () => (await stayLink(r.name, r.checkin, r.checkout, trip.people.length)).url, fail)}>Explore hotels and areas</button>
            </div>
          );
        })}
      </section>

      <section className="bk">
        <div className="between"><h2 className="serif">Flights</h2><span className="small muted">{flyers.length ? `${booked} of ${flyers.length} booked` : 'Nobody flies'}</span></div>
        {trip.people.map((p, i) => (
          <FlightCard key={p.id} editing={editing} trip={trip} person={p} color={AVATARS[i % AVATARS.length]} to={first!} home={last!} flights={flightsOf(p)}
            onFind={() => (trip.dates ? setFinding(p) : openLater(async () => (await flightLink(p.from!, first!)).url, fail))}
            onBooked={(b) => setFlight(b || { kind: 'flight', who: [p.id], from: p.from, to: first, date: trip.dates?.start, back: { date: trip.dates?.end } })}
            onHome={() => setPerson(p)}
            onLocal={(local) => updateTrip(trip.id, (t) => ({ ...t, people: t.people.map((x) => (x.id === p.id ? { ...x, local } : x)) }))} />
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
                  {got.length ? got.map((b) => editing
                    ? <button key={b.id} className="bk-done" onClick={() => setForm(b)}>✓ {KINDS.find((k) => k.id === b.kind)?.label}{b.time ? ` at ${b.time}` : ''}{b.code ? ` · ${b.code}` : ''}</button>
                    : <span key={b.id} className="bk-done">✓ {KINDS.find((k) => k.id === b.kind)?.label}{b.time ? ` at ${b.time}` : ''}{b.code ? ` · ${b.code}` : ''}</span>)
                    : <span className="small muted">{l.date ? longDate(l.date) : 'Not booked yet'}</span>}
                </span>
                <span className="bk-actions">
                  {!got.length && <button className="btn" style={{ padding: '8px 12px', fontSize: 12.5 }} onClick={() => openLater(async () => (await flightLink(l.from, l.to, l.date, undefined, trip.people.length)).url, fail)}>See flights</button>}
                  {editing && <button className="btn ghost small" style={{ padding: 0 }} onClick={() => setForm({ kind: 'train', from: l.from, to: l.to, date: l.date, title: `${l.from} → ${l.to}`, who: trip.people.map((p) => p.id) })}>{got.length ? '+ Another' : 'Add how you go'}</button>}
                </span>
              </div>
            );
          })}
        </section>
      )}


      <section className="bk">
        <div className="between"><h2 className="serif">Tickets and tours</h2>{editing && <button className="btn ghost small" style={{ padding: 0, color: 'var(--accent)' }} onClick={() => setForm({ kind: 'other', title: '', who: trip.people.map((p) => p.id) })}>+ Add</button>}</div>
        {other.map((b) => (
          <button key={b.id} className="card bk-row" style={{ width: '100%', textAlign: 'left' }} disabled={!editing} onClick={() => setForm(b)}>
            <span className="ico" style={{ background: '#f1efe8' }}>{kindIcon(b.kind)}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 14 }}>{b.title}</b><span className="small muted">{[b.date && longDate(b.date), b.time, b.code].filter(Boolean).join(' · ') || 'No date yet'}</span></span>
            {b.price ? <b className="small">{euro(b.price)}</b> : null}
          </button>
        ))}
        {!other.length && <p className="small muted" style={{ margin: '0 2px' }}>{editing ? 'Museum tickets, tours, a rental car: keep the booking codes here.' : 'None yet. Tap Edit to add museum tickets, tours or a rental car.'}</p>}
      </section>
      {spent > 0 && <p className="small muted" style={{ textAlign: 'center', marginTop: 10 }}>{euro(spent)} booked so far.</p>}

      {flight && <FlightForm value={flight} trip={trip} home={last} onSave={(b) => {
        const mine = !trip.people.some((p) => p.me) || trip.people.some((p) => p.me && (b.who || []).includes(p.id));
        updateTrip(trip.id, (t) => {
          const next = { ...t, bookings: (t.bookings || []).some((x) => x.id === b.id) ? t.bookings!.map((x) => (x.id === b.id ? b : x)) : [...(t.bookings || []), b] };
          return withFlightsOnDays(next, b);
        });
        if (trip.schedule && (b.legs || []).length) toast(mine ? 'Your flights are on the schedule' : 'Their flights are on the schedule');
        setFlight(null);
      }} onRemove={flight.id ? () => { remove(flight.id!); setFlight(null); } : undefined} onClose={() => setFlight(null)} />}
      {form && <BookingForm value={form} trip={trip} onSave={save} onRemove={form.id ? () => remove(form.id!) : undefined} onClose={() => setForm(null)} />}
      {finding && trip.dates && (
        <Sheet title={`Flights for ${finding.me ? 'you' : finding.name}`} onClose={() => setFinding(null)}>
          <p className="small muted" style={{ margin: '-4px 0 4px' }}>{finding.from} → {first}{last !== first ? `, home from ${last}` : ''}</p>
          <FlightOptions from={finding.from!} to={first!} depart={trip.dates.start} ret={last === first ? trip.dates.end : undefined} max={8} />
          <button className="btn ghost" style={{ marginTop: 10, width: '100%', justifyContent: 'center' }} onClick={() => { const p = finding; setFinding(null); setFlight({ kind: 'flight', who: [p.id], from: p.from, to: first, date: trip.dates?.start, back: { date: trip.dates?.end } }); }}>I've booked: add my flights</button>
        </Sheet>
      )}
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
    <Sheet title={value.kind === 'stay' ? (value.id ? 'Where you stay' : `Where you stay${value.to ? ` in ${value.to}` : ''}`) : value.id ? 'The booking' : 'Add a booking'} onClose={onClose}>
      {value.kind !== 'stay' && <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {KINDS.map((k) => <button key={k.id} className={`chip${b.kind === k.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={b.kind === k.id} onClick={() => set({ kind: k.id })}>{k.label}</button>)}
      </div>}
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
function FlightCard({ editing, trip, person, color, to, home, flights, onFind, onBooked, onHome, onLocal }: {
  editing: boolean; trip: TripContext['trip']; person: Person; color: string; to: string; home: string; flights: Booking[];
  onFind: () => void; onBooked: (b?: Booking) => void; onHome: () => void; onLocal: (local: boolean) => void;
}) {
  const name = person.me ? (person.name === 'You' ? 'You' : `${person.name} (you)`) : person.name;
  if (livesThere(trip, person) && !flights.length) {
    return (
      <div className="fl-card local">
        <div className="fl-who">
          <span className="avatar" style={{ background: color, width: 32, height: 32, fontSize: 12.5 }}>{person.name[0]?.toUpperCase()}</span>
          <b>{name}</b>
          <span className="fl-status ok">No flights</span>
        </div>
        <p className="small muted fl-local">{person.me ? 'You live' : 'Lives'} {person.from ? `in ${person.from}` : 'there'}, so no flights to book.
          {editing && <button className="link-btn" onClick={() => onLocal(false)}>{person.me ? 'I need' : 'Needs'} flights after all</button>}</p>
      </div>
    );
  }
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
            <button className="fl-ticket" disabled={!editing} onClick={() => onBooked(b)} aria-label={editing ? `${name}'s flights: change` : `${name}'s flights`}>
              {(['out', 'back'] as const).map((dir) => <Journey key={dir} dir={dir} legs={legsOf(b).filter((l) => l.dir === dir)} />)}
              <span className="tk-foot">
                <span><small>Booking</small><b className="mono">{b.code || '—'}</b></span>
                {b.price ? <span><small>Paid</small><b>{euro(b.price)}</b></span> : null}
                {editing && <span className="tk-edit">Change</span>}
              </span>
            </button>
          ) : (
            <>
              <div className="fl-actions">
                <button className="btn" onClick={onFind}><IconSearch size={16} />Find flights</button>
                {editing && <button className="btn line" onClick={() => onBooked()}>I've booked</button>}
              </div>
              {editing && <button className="link-btn fl-lives" onClick={() => onLocal(true)}>{person.me ? 'I live' : `${person.name} lives`} there: no flights</button>}
            </>
          )}
        </>
      ) : editing ? (
        <div className="fl-actions">
          <button className="btn line" onClick={onHome}>Add {person.me ? 'your' : 'their'} home city</button>
          <button className="btn ghost" onClick={() => onLocal(true)}>{person.me ? 'I live' : 'Lives'} there</button>
        </div>
      ) : <p className="small muted bk-none">No home city yet</p>}
    </div>
  );
}

/** One way of a booked trip as on a boarding pass: the airline and its logo, the times and airports of each flight, how long each
    flight is and where and how long you wait between them. Flights not looked up show what was typed. */
function Journey({ dir, legs }: { dir: FlightLeg['dir']; legs: FlightLeg[] }) {
  if (!legs.length) return null;
  const first = legs[0], last = legs[legs.length - 1];
  const looked = legs.some((l) => l.dep);
  return (
    <span className="tk">
      <span className="tk-top">
        <small>{dir === 'out' ? 'There' : 'Home'}{first.date ? ` · ${longDate(first.date)}` : ''}</small>
        {legs.length > 1 ? <small className="tk-stops">{legs.length - 1} stop{legs.length > 2 ? 's' : ''}</small> : looked ? <small className="tk-stops direct">Direct</small> : null}
      </span>
      {looked && (
        <span className="tk-main">
          <span><b>{first.dep}</b><small>{first.from}</small></span>
          <span className="tk-line"><i /><small>{first.minutes || last.minutes ? length(legs.reduce((n, l) => n + (l.minutes || 0) + (l.layover || 0), 0)) : ''}</small><i /></span>
          <span className="end"><b>{last.arr}{last.nextDay ? <sup>+{last.nextDay}</sup> : null}</b><small>{last.to}</small></span>
        </span>
      )}
      {legs.map((l, i) => (
        <span key={i} className="tk-seg">
          <span className="tk-logo">{logoOf(l) ? <img src={logoOf(l)} alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} /> : null}<i>{(l.airline || l.flightNo || '?').slice(0, 2)}</i></span>
          <span className="tk-what">
            <b>{l.airline || 'Flight'} · {l.flightNo || '—'}</b>
            {l.dep ? <small>{l.dep} {l.fromName || l.from} → {l.arr}{l.nextDay ? ' (+1)' : ''} {l.toName || l.to}{l.minutes ? ` · ${length(l.minutes)}` : ''}</small> : <small>{l.date ? longDate(l.date) : ''}</small>}
            {l.layover && i < legs.length - 1 ? <span className="tk-wait">{length(l.layover)} stop in {legs[i + 1].fromName || l.to}</span> : null}
          </span>
        </span>
      ))}
    </span>
  );
}

/** A booking's flights one by one, from its legs or, for older bookings, from its way out and way back. */
export function legsOf(b: Partial<Booking>): FlightLeg[] {
  if (b.legs?.length) return b.legs;
  const out: FlightLeg[] = [{ dir: 'out', date: b.date, flightNo: b.flightNo }];
  if (b.back) out.push({ dir: 'back', date: b.back.date, flightNo: b.back.flightNo });
  return out;
}
const legLine = (ls: FlightLeg[]) => ls.map((l) => l.flightNo).filter(Boolean).join(' → ');

/** Booked flights: for the way there and the way home, each flight's date and number (two or more with a connection), then the
    booking code, what it cost and who is on it. */
function FlightForm({ value, trip, home, onSave, onRemove, onClose }: {
  value: Partial<Booking>; trip: TripContext['trip']; home?: string; onSave: (b: Booking) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [b, setB] = useState<Partial<Booking>>(value);
  const [looking, setLooking] = useState(false);
  const toast = useToast();
  const [legs, setLegs] = useState<FlightLeg[]>(() => {
    const got = value.id ? legsOf(value) : [{ dir: 'out' as const, date: value.date }, { dir: 'back' as const, date: value.back?.date }];
    return got.some((l) => l.dir === 'back') || value.id ? got : [...got, { dir: 'back', date: value.back?.date }];
  });
  const [oneWay, setOneWay] = useState(!!value.id && !legsOf(value).some((l) => l.dir === 'back'));
  const set = (patch: Partial<Booking>) => setB({ ...b, ...patch });
  const who = (b.who || []).map((id) => trip.people.find((p) => p.id === id)).filter(Boolean) as Person[];
  const setLeg = (i: number, patch: Partial<FlightLeg>) => setLegs(legs.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const addLeg = (dir: FlightLeg['dir']) => {
    const last = [...legs].reverse().find((l) => l.dir === dir);
    const at = dir === 'out' ? legs.filter((l) => l.dir === 'out').length : legs.length;
    setLegs([...legs.slice(0, at), { dir, date: last?.date }, ...legs.slice(at)]);
  };
  const part = (dir: FlightLeg['dir'], title: string, route: string) => {
    const mine = legs.map((l, i) => ({ l, i })).filter((x) => x.l.dir === dir);
    return (
      <div className="ff-leg">
        <div className="ff-head"><span className="ff-k">{title}</span><b>{route}</b>
          {dir === 'back' && <label className="ff-oneway"><input type="checkbox" checked={oneWay} onChange={(e) => setOneWay(e.target.checked)} /> No flight home</label>}
        </div>
        {!(dir === 'back' && oneWay) && (
          <>
            {mine.map(({ l, i }, n) => (
              <div key={i} className={`ff-flight${mine.length > 1 ? ' many' : ''}`}>
                <label><span>Date</span><input type="date" className="field" value={l.date || ''} onChange={(e) => setLeg(i, { date: e.target.value })} /></label>
                <label><span>{mine.length > 1 ? `Flight ${n + 1}` : 'Flight'}</span><input className="field" value={l.flightNo || ''} placeholder={n ? 'e.g. Turkish 1858' : 'e.g. Emirates 201'} autoCapitalize="words" onChange={(e) => setLeg(i, { flightNo: e.target.value })} /></label>
                {mine.length > 1 && <button type="button" className="ff-x" aria-label="Remove this flight" onClick={() => setLegs(legs.filter((_, k) => k !== i))}><IconClose size={13} /></button>}
              </div>
            ))}
            <button type="button" className="ff-more" onClick={() => addLeg(dir)}><IconPlus size={13} />Add a connecting flight</button>
          </>
        )}
      </div>
    );
  };
  return (
    <Sheet title={who.length === 1 ? (who[0].me ? 'Your flights' : `${who[0].name}'s flights`) : 'The flights'} onClose={onClose}>
      {part('out', 'There', `${b.from || 'Home'} → ${b.to || 'There'}`)}
      {part('back', 'Home', `${b.to || 'There'} → ${b.from || 'Home'}`)}
      <div className="ff-grid" style={{ marginTop: 4 }}>
        <label>Booking code<input className="field" value={b.code || ''} placeholder="ABC123" autoCapitalize="characters" onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></label>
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
        <button className="btn" disabled={looking} onClick={async () => {
          const typed = legs.filter((l) => l.dir === 'out' || !oneWay);
          // Each flight looked up by its number: the airline, the times, the airports and the stops
          setLooking(true);
          const { legs: kept, found } = await lookUp(typed, b.from, b.to, home);
          setLooking(false);
          if (typed.some((l) => l.flightNo) && !found) toast('Couldn’t find those flights to fill in. Saved as typed.');
          const out = kept.filter((l) => l.dir === 'out'), back = kept.filter((l) => l.dir === 'back');
          onSave({
            id: b.id || uid(), kind: 'flight', ...b, legs: kept,
            date: out[0]?.date, time: out[0]?.dep, flightNo: legLine(out) || undefined,
            back: back.length ? { date: back[0].date, time: back[0].dep, flightNo: legLine(back) || undefined } : undefined,
            title: legLine(out) || `${b.from || ''} → ${b.to || ''}`,
          } as Booking);
        }}><IconCheck size={15} />{looking ? 'Finding your flights…' : 'Save'}</button>
      </div>
    </Sheet>
  );
}
