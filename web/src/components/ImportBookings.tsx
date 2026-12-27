import { useRef, useState } from 'react';
import { ApiError, readBookings } from '../lib/api';
import { alreadyIn, toBooking } from '../lib/bookingImport';
import { longDate } from '../lib/dates';
import { euro } from '../lib/money';
import { withFlightsOnDays } from '../lib/flights';
import { Booking, Trip, updateTrip } from '../lib/trips';
import { IconBed, IconCheck, IconClose, IconPlane, IconTicket, IconTrain, IconUpload } from './Icons';
import { useToast } from './Toast';

// The top of the Bookings tab: paste a confirmation email, or add its PDF or a screenshot, and the bookings in it are read
// (server/bookingread.py) and shown to pick from before any is kept. Flights go on the schedule as they would typed in.

type Picked = { name: string; type: string; data: string };
const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const asDataUrl = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f); });
const asText = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsText(f); });

/** A big screenshot made smaller (at most 2000 px a side, as JPEG) so it sends quickly; small files go as they are. */
async function shrink(f: File): Promise<Picked> {
  const url = await asDataUrl(f);
  if (!f.type.startsWith('image/') || f.size < 1_500_000) return { name: f.name, type: f.type, data: url.split(',')[1] };
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { name: f.name, type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] };
}

const icon = (k: string) => (k === 'stay' ? <IconBed /> : k === 'flight' ? <IconPlane /> : k === 'train' || k === 'bus' ? <IconTrain /> : <IconTicket />);

export function ImportBookings({ trip }: { trip: Trip }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<Booking[] | null>(null);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);

  async function pick(list: FileList | null) {
    setError('');
    for (const f of [...(list || [])].slice(0, 4)) {
      if (/\.(eml|txt|html?)$/i.test(f.name) || f.type.startsWith('text/') || f.type === 'message/rfc822') {
        const words = (await asText(f)).replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').slice(0, 30000);
        setText((t) => (t ? `${t}\n\n${words}` : words));
        setOpen(true);
        continue;
      }
      if (!FILE_TYPES.includes(f.type)) { setError(`${f.name} is not a PDF or a picture.`); continue; }
      try {
        const got = await shrink(f);
        if (got.data.length > 7_000_000) { setError(`${f.name} is too big. Try a screenshot of it.`); continue; }
        setFiles((x) => [...x, got].slice(0, 4));
        setOpen(true);
      } catch { setError(`${f.name} could not be opened.`); }
    }
  }
  async function paste() {
    setOpen(true);
    try { const t = await navigator.clipboard.readText(); if (t) setText((x) => x || t); } catch { /* the box is there to paste into */ }
  }
  async function read() {
    setReading(true); setError(''); setFound(null);
    try {
      const got = await readBookings(text, files.map(({ type, data }) => ({ type, data })), { destination: trip.destination?.name, start: trip.dates?.start, end: trip.dates?.end });
      const list = got.bookings.map((r) => toBooking(r, trip));
      if (!list.length) setError('No booking found in that. Check it is the confirmation, or add it by hand below.');
      setFound(list);
      setKeep(new Set(list.filter((b) => !alreadyIn(trip, b)).map((b) => b.id)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That could not be read just now. Try again in a moment.');
    } finally {
      setReading(false);
    }
  }
  function add() {
    const chosen = (found || []).filter((b) => keep.has(b.id));
    updateTrip(trip.id, (t) => chosen.reduce((acc, b) => {
      const next = { ...acc, bookings: [...(acc.bookings || []), b] };
      return b.kind === 'flight' && b.legs?.length ? withFlightsOnDays(next, b) : next;
    }, t));
    const flights = chosen.some((b) => b.kind === 'flight' && b.legs?.length);
    toast(`${chosen.length} booking${chosen.length === 1 ? '' : 's'} added${flights && trip.schedule ? ', flights on the schedule' : ''}`);
    setFound(null); setText(''); setFiles([]); setOpen(false);
  }
  const who = (b: Booking) => (b.who || []).map((id) => trip.people.find((p) => p.id === id)).filter(Boolean).map((p) => (p!.me ? 'You' : p!.name));

  return (
    <section className="imp card">
      <input ref={input} type="file" hidden multiple accept="application/pdf,image/*,.eml,.txt,.html,message/rfc822" onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      <div className="imp-head">
        <span className="imp-ico" aria-hidden="true"><IconUpload /></span>
        <span className="imp-txt"><b>Already booked?</b><small>Paste the confirmation email, or add its PDF or a screenshot. Detour fills in the booking.</small></span>
      </div>
      {!open && !found && (
        <div className="imp-btns">
          <button className="btn" onClick={paste}>Paste the email</button>
          <button className="btn ghost" onClick={() => input.current?.click()}>Add a PDF or picture</button>
        </div>
      )}
      {open && !found && (
        <>
          <label className="sr" htmlFor="imp-text">The confirmation</label>
          <textarea id="imp-text" className="field imp-area" rows={5} placeholder="Paste the confirmation email here…" value={text} onChange={(e) => setText(e.target.value)} />
          {files.length > 0 && (
            <div className="imp-files">
              {files.map((f, i) => <span key={`${f.name}-${i}`} className="imp-file">{f.type === 'application/pdf' ? 'PDF' : 'Picture'} · {f.name}<button aria-label={`Take off ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><IconClose size={11} /></button></span>)}
            </div>
          )}
          <div className="imp-btns">
            <button className="btn" disabled={reading || (!text.trim() && !files.length)} onClick={read}>{reading ? 'Reading…' : 'Read it'}</button>
            <button className="btn ghost" disabled={reading} onClick={() => input.current?.click()}>Add a file</button>
            <button className="link-btn" disabled={reading} onClick={() => { setOpen(false); setText(''); setFiles([]); setError(''); }}>Cancel</button>
          </div>
          {reading && <p className="planning small" aria-live="polite"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Reading the booking…</p>}
        </>
      )}
      {error && <p className="small imp-err" role="alert">{error}</p>}
      {found && found.length > 0 && (
        <>
          <span className="k imp-k">Found {found.length} booking{found.length === 1 ? '' : 's'}</span>
          <ul className="imp-list">
            {found.map((b) => {
              const dup = alreadyIn(trip, b);
              const on = keep.has(b.id);
              const legs = (b.legs || []).map((l) => l.flightNo).filter(Boolean).join(' → ');
              return (
                <li key={b.id}>
                  <button className={`imp-row${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { const n = new Set(keep); if (on) n.delete(b.id); else n.add(b.id); setKeep(n); }}>
                    <span className="ico">{icon(b.kind)}</span>
                    <span className="imp-row-txt">
                      <b>{b.title}</b>
                      <small>{[b.date && `${longDate(b.date)}${b.until ? ` – ${longDate(b.until)}` : ''}`, b.time, legs, b.code].filter(Boolean).join(' · ')}</small>
                      <small>{[who(b).join(', '), b.price ? euro(b.price) : '', b.note].filter(Boolean).join(' · ')}{dup ? ' · Already in your bookings' : ''}</small>
                    </span>
                    <span className="tick" aria-hidden="true">{on && <IconCheck size={13} />}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="imp-btns">
            <button className="btn" disabled={!keep.size} onClick={add}>Add {keep.size} booking{keep.size === 1 ? '' : 's'}</button>
            <button className="link-btn" onClick={() => { setFound(null); setOpen(true); }}>Back</button>
          </div>
          <p className="small muted">Check the details: you can change any booking after it is added.</p>
        </>
      )}
    </section>
  );
}
