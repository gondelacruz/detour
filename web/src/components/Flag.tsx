import { countries } from '../lib/countries';

/** A country's flag in a small circle, drawn from its two-letter code (or found by its name). */
export function Flag({ code, country, size = 20 }: { code?: string; country?: string; size?: number }) {
  const cc = (code || countries().find((c) => c.name.toLowerCase() === country?.toLowerCase())?.code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return null;
  const emoji = String.fromCodePoint(...[...cc].map((ch) => 0x1f1a5 + ch.charCodeAt(0)));
  return <span className="flag" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 1.45 }}>{emoji}</span>;
}
