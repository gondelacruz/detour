import { useState } from 'react';
import { countries } from '../lib/countries';

/** A country's real flag, cropped to a small circle (picture from flagcdn.com), found by its two-letter code or its name. */
export function Flag({ code, country, size = 20 }: { code?: string; country?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const cc = (code || countries().find((c) => c.name.toLowerCase() === country?.toLowerCase())?.code || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(cc)) return null;
  // Where the picture cannot load, the flag emoji (two regional letters) in the same circle
  if (broken) return <span className="flag is-emoji" style={{ width: size, height: size, fontSize: Math.round(size * 0.9) }} aria-hidden="true">{String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)))}</span>;
  return (
    <span className="flag" style={{ width: size, height: size }}>
      <img src={`https://flagcdn.com/${cc}.svg`} alt="" onError={() => setBroken(true)} />
    </span>
  );
}
