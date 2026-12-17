import { useState } from 'react';
import type { FlyInto } from '../lib/api';

/** For a trip that is a country so far: the airport flights go to, why it was picked, and the others to switch to. */
export function FlyIntoPick({ fly, city, chosen, onPick }: { fly: FlyInto; city: string; chosen?: boolean; onPick: (city: string) => void }) {
  const [open, setOpen] = useState(false);
  const code = fly.options.find((o) => o.city === city)?.code || (city === fly.city ? fly.code : '');
  return (
    <div className="fly-into">
      <p>
        <span className="fly-into-tag">{chosen ? 'Your pick' : fly.by === 'ai' ? 'AI pick' : 'Best fit'}</span>
        Flying into <b>{city}{code ? ` (${code})` : ''}</b>{!chosen && city === fly.city ? <>. {fly.why}</> : '.'}
        {' '}<button className="acc-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Done' : 'Change'}</button>
      </p>
      {open && (
        <div className="trk-chips">
          {fly.options.map((o) => (
            <button key={o.city} aria-pressed={o.city === city} onClick={() => { onPick(o.city); setOpen(false); }}>
              {o.city}{o.eur != null ? ` · €${Math.round(o.eur)}` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
