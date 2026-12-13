import { useState } from 'react';
import { countries } from '../lib/countries';

/** A country's real flag, cropped to a small circle (picture from flagcdn.com), found by its two-letter code or its name. */
export function Flag({ code, country, size = 20 }: { code?: string; country?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const cc = (code || countries().find((c) => c.name.toLowerCase() === country?.toLowerCase())?.code || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(cc) || broken) return null;
  return (
    <span className="flag" style={{ width: size, height: size }}>
      <img src={`https://flagcdn.com/${cc}.svg`} alt="" onError={() => setBroken(true)} />
    </span>
  );
}
