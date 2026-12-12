import { useEffect, useState } from 'react';
import { PlaceHit, searchPlaces } from '../lib/api';

/** A box that finds a city or a country as it is typed, and gives the one tapped. */
export function PlaceSearch({ id, label, placeholder, kind, onPick, autoFocus }: {
  id: string; label: string; placeholder: string; kind?: 'city' | 'country'; onPick: (hit: PlaceHit) => void; autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => searchPlaces(q).then((h) => live && setHits(h.filter((x) => !kind || x.kind === kind).slice(0, 5))).catch(() => live && setHits([])), 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, kind]);
  return (
    <div style={{ position: 'relative' }}>
      <label htmlFor={id} className="sr">{label}</label>
      <input id={id} className="field" style={{ padding: '11px 13px', fontSize: 15 }} placeholder={placeholder} value={q} autoComplete="off" autoFocus={autoFocus} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && (
        <div className="drop" role="listbox" aria-label={label}>
          {hits.map((h) => (
            <button key={`${h.kind}-${h.name}-${h.country_code}`} role="option" aria-selected="false" onClick={() => { onPick(h); setQ(''); setHits([]); }}>
              <b>{h.name}</b><span className="small muted">{h.kind === 'country' ? 'Country' : h.country}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
