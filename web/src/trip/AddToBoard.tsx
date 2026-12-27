import { useEffect, useState } from 'react';
import { IconLink } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ApiError, LinkPlaces, linkPlaces } from '../lib/api';
import { SavedPlace, Trip, uid, updateTrip } from '../lib/trips';

// The Vision board's +: paste a link (a TikTok, an Instagram post, a Pinterest pin, a Google Maps place, any page) and the places in it
// are found and added, each keeping the post's look; or type a place by name. A link shared into Detour from another app opens here.

const SOURCE: Record<LinkPlaces['source'], string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', pinterest: 'Pinterest', maps: 'Google Maps', web: 'Website' };

export function AddToBoard({ trip, shared, onClose }: { trip: Trip; shared?: string; onClose: () => void }) {
  const toast = useToast();
  const stops = (trip.plan?.stops || []).map((s) => s.name);
  const places = trip.places || [];
  const [url, setUrl] = useState(shared || '');
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState<LinkPlaces | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [stop, setStop] = useState(stops[0] || '');
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => { if (shared) read(shared); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function read(link: string) {
    if (!link.trim()) return;
    setReading(true); setError(''); setFound(null);
    try {
      const got = await linkPlaces(link.trim(), stops);
      if (!got.places.length) setError(`No place is named in that ${SOURCE[got.source]} link. Type the place below instead.`);
      setFound(got);
      setPicked(new Set(got.places.map((_, i) => i)));
      const guess = stops.find((s) => got.places.some((p) => p.area.toLowerCase().includes(s.toLowerCase())) || `${got.title} ${got.text}`.toLowerCase().includes(s.toLowerCase()));
      if (guess) setStop(guess);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That link could not be read just now.');
    } finally {
      setReading(false);
    }
  }
  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { setUrl(text); read(text); return; }
    } catch { /* the browser said no: the box is there to paste into */ }
    document.getElementById('board-link')?.focus();
  }
  function addFound() {
    if (!found) return;
    const via = `${SOURCE[found.source]}${found.author ? ` · ${found.author}` : ''}`;
    const now = new Date().toISOString();
    const known = new Set(places.map((p) => p.name.toLowerCase()));
    const fresh = found.places.filter((p, i) => picked.has(i) && !known.has(p.name.toLowerCase()))
      .map((p): SavedPlace => ({ id: uid(), name: p.name, area: p.area || undefined, note: p.note || undefined, kind: p.kind && p.kind !== 'other' ? p.kind : undefined, stop: stop || undefined, source: 'link', link: found.url, via, addedAt: now,
        post: { image: found.image || undefined, video: found.video || undefined, author: found.author || undefined, caption: found.title || undefined, embed: found.embed || undefined, at: now } }));
    updateTrip(trip.id, (t) => ({ ...t, places: [...fresh, ...(t.places || [])] }));
    toast(fresh.length ? `${fresh.length} added to the board` : 'Those are on the board already');
    onClose();
  }
  function addTyped() {
    const name = typed.trim();
    if (!name) return;
    if (places.some((p) => p.name.toLowerCase() === name.toLowerCase())) { toast(`${name} is on the board already`); return; }
    updateTrip(trip.id, (t) => ({ ...t, places: [{ id: uid(), name, stop: stop || undefined, source: 'typed', addedAt: new Date().toISOString() }, ...(t.places || [])] }));
    toast(`${name} added to the board`);
    onClose();
  }

  const cityChips = stops.length > 1 && (
    <div className="ab-cities">{stops.map((s) => <button key={s} className={`vb3-tag${stop === s ? ' on' : ''}`} aria-pressed={stop === s} onClick={() => setStop(s)}>{s}</button>)}</div>
  );
  return (
    <Sheet title="Add to the board" onClose={onClose}>
      <div className="ab">
        <section className="ab-link">
          <b>Paste a link</b>
          <small>A TikTok, an Instagram post, a Pinterest pin, a Google Maps place or any website. The places in it are added.</small>
          <form className="ab-row" onSubmit={(e) => { e.preventDefault(); read(url); }}>
            <label htmlFor="board-link" className="sr">Link</label>
            <input id="board-link" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" inputMode="url" />
            {url.trim() ? <button type="submit" className="btn" disabled={reading}>{reading ? 'Reading…' : 'Read'}</button>
              : <button type="button" className="btn line" onClick={paste}><IconLink />Paste</button>}
          </form>
          {reading && <p className="small muted" aria-live="polite">Reading the link and finding the places…</p>}
          {error && <p className="small" role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
        </section>

        {found && found.places.length > 0 ? (
          <section className="ab-found">
            <span className="k" style={{ color: 'var(--accent)' }}>{SOURCE[found.source]} · found {found.places.length} place{found.places.length > 1 ? 's' : ''}</span>
            <div className="pick-list">
              {found.places.map((p, i) => (
                <button key={p.name} aria-pressed={picked.has(i)} onClick={() => { const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setPicked(n); }}>
                  <Picture name={p.name} country={stop || trip.destination?.name} place={!!stop} kind={p.kind} alt="" style={{ width: 52, height: 52, borderRadius: 12, flex: 'none' }} />
                  <span><b>{p.name}</b><span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ') || ' '}</span></span>
                  <span className={`tick${picked.has(i) ? ' on' : ''}`} aria-hidden="true">{picked.has(i) ? '✓' : ''}</span>
                </button>
              ))}
            </div>
            {cityChips && <><span className="small ab-in">In which city?</span>{cityChips}</>}
            <button className="btn big" disabled={!picked.size} onClick={addFound}>Add {picked.size} to the board</button>
          </section>
        ) : (
          <section className="ab-typed">
            <b>Or type a place</b>
            <form className="ab-row" onSubmit={(e) => { e.preventDefault(); addTyped(); }}>
              <label htmlFor="board-typed" className="sr">A place by name</label>
              <input id="board-typed" placeholder="A restaurant, a museum, a viewpoint…" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              <button type="submit" className="btn" disabled={!typed.trim()}>Add</button>
            </form>
            {cityChips}
          </section>
        )}
      </div>
    </Sheet>
  );
}
