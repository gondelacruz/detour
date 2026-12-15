import { useEffect, useState } from 'react';
import { feelingOf, keepPhoto, srcOf } from '../lib/cover';
import { pictureOf, picturesOf } from '../lib/pictures';
import { Trip, updateTrip } from '../lib/trips';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

// Choosing the pictures at the top of a trip: pictures of the place and of what the group will do there, or photos of their own.
// Tapped in order; the first is the one on the trip's card.

const MAX = 8;

export function CoverPicker({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const toast = useToast();
  const [chosen, setChosen] = useState<string[]>(() => (trip.cover || []).filter((e) => srcOf(e)));
  const [found, setFound] = useState<string[]>(() => (trip.cover || []).filter((e) => srcOf(e)));
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    const add = (urls: (string | null)[]) => live && setFound((now) => [...new Set([...now, ...(urls.filter(Boolean) as string[])])]);
    const place = trip.destination?.name;
    const country = trip.destination?.kind === 'city' ? trip.destination.country : trip.destination?.name;
    const names = [...new Set([...(trip.plan?.stops || []).map((s) => s.name), ...(trip.highlights || []), ...(trip.places || []).map((p) => p.name)])].slice(0, 12);
    (async () => {
      if (place) { add([await pictureOf(place, country)]); add(await picturesOf(place, 16)); }
      for (const n of names) add([await pictureOf(n, country)]);
      if (country && country !== place) add(await picturesOf(country, 8));
      // A trip still looking for its place: the feeling it is after, and the places in the running
      const feeling = feelingOf(trip);
      if (feeling) add([await pictureOf(feeling)]);
      for (const i of trip.destination ? [] : trip.vibe?.ideas || []) { add([await pictureOf(i.place, i.kind === 'city' ? i.country : undefined)]); add(await picturesOf(i.place, 3)); }
      if (live) setBusy(false);
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (e: string) => setChosen((now) => (now.includes(e) ? now.filter((x) => x !== e) : now.length >= MAX ? now : [...now, e]));
  async function upload(files: FileList | null) {
    for (const f of Array.from(files || []).slice(0, 4)) {
      const e = await keepPhoto(f).catch(() => null);
      if (!e) { toast('There is no more room for photos on this device'); return; }
      setFound((now) => [e, ...now]);
      setChosen((now) => (now.length >= MAX ? now : [...now, e]));
    }
  }
  const save = (cover?: string[]) => { updateTrip(trip.id, (t) => ({ ...t, cover })); onClose(); };

  return (
    <Sheet title="Pictures for this trip" onClose={onClose}>
      <div className="cp">
      <p className="small muted" style={{ margin: '-4px 0 12px' }}>Tap the ones that feel like your trip, in order. The first goes on its card.</p>
      <div className="cp-grid">
        <label className="cp-up">
          <input type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          <span aria-hidden="true">+</span>Your photos
        </label>
        {found.map((e) => {
          const i = chosen.indexOf(e);
          return (
            <button key={e} className={`cp-pic${i >= 0 ? ' on' : ''}`} aria-pressed={i >= 0} onClick={() => toggle(e)}>
              <img src={srcOf(e)!} alt="" loading="lazy" onError={(ev) => { (ev.currentTarget.parentElement as HTMLElement).style.display = 'none'; }} />
              {i >= 0 && <i>{i + 1}</i>}
            </button>
          );
        })}
        {busy && [0, 1, 2].map((k) => <span key={k} className="cp-pic cp-wait" aria-hidden="true" />)}
      </div>
      {!busy && !found.length && <p className="small muted" style={{ marginTop: 12 }}>No pictures of this place came up just now. Add your own, or try again later.</p>}
      <div className="cp-foot">
        {trip.cover?.length ? <button className="btn ghost" onClick={() => save(undefined)}>Let Detour choose</button> : <span />}
        <button className="btn" disabled={!chosen.length} onClick={() => save(chosen)}>{chosen.length ? `Use ${chosen.length} picture${chosen.length === 1 ? '' : 's'}` : 'Pick some'}</button>
      </div>
      </div>
    </Sheet>
  );
}
