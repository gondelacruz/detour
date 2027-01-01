import { countries } from './countries';

// Visas someone already holds ("a Schengen visa until December 2028", "a US visa until 2031"), kept on their profile or as one of
// their travellers. A valid one lets them into the countries it is for, whatever their passport needs: so an Ecuadorian with a
// Schengen visa can go to Spain or Italy. Only the countries the visa itself is for count; that some other countries let in
// holders of a US, UK or Schengen visa is not assumed.

export interface HeldVisa {
  /** "Schengen" or a country's name ("United States", "Japan") */
  zone: string;
  /** The last month it is valid, "2028-12"; empty when not given */
  until?: string;
}

/** The Schengen area, as the server's visa rules have it (server/visa.py), with the microstates reached only through it */
export const SCHENGEN = new Set(['AT', 'BE', 'BG', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IS', 'IT',
  'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'MC', 'SM', 'VA']);

/** The visas most held, first in the picker; any country can be typed as well */
export const COMMON_ZONES = ['Schengen', 'United States', 'United Kingdom', 'Canada', 'Australia', 'Japan', 'United Arab Emirates'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const codeOfName = (name: string) => countries().find((c) => c.name.toLowerCase() === name.toLowerCase())?.code;

/** What a visa is called: "Schengen visa", "United States visa" */
export const visaName = (v: HeldVisa) => `${v.zone} visa`;
/** "until Dec 2028", or "" */
export const untilText = (v: HeldVisa) => {
  const m = /^(\d{4})-(\d{2})$/.exec(v.until || '');
  return m ? `until ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
};
/** "Schengen visa until Dec 2028" */
export const visaLine = (v: HeldVisa) => [visaName(v), untilText(v)].filter(Boolean).join(' ');

/** Still valid on that day (today when none is given): the whole of its last month counts */
export const validOn = (v: HeldVisa, day?: string) => !v.until || v.until >= (day || new Date().toISOString()).slice(0, 7);

/** The countries a visa lets you into: country codes */
export function zoneCodes(zone: string): Set<string> {
  if (zone.toLowerCase() === 'schengen') return SCHENGEN;
  const code = codeOfName(zone);
  return new Set(code ? [code] : []);
}

/** The held visa, still valid on that day, that lets its holder into this country (a code such as "ES"); null when none does */
export function visaFor(visas: HeldVisa[] | undefined, countryCode: string | undefined, day?: string): HeldVisa | null {
  if (!countryCode || !visas?.length) return null;
  const code = countryCode.toUpperCase();
  return visas.find((v) => validOn(v, day) && zoneCodes(v.zone).has(code)) || null;
}

/** Only the well-formed visas, one per place: for saving */
export function cleanVisas(raw: unknown): HeldVisa[] {
  if (!Array.isArray(raw)) return [];
  const out: HeldVisa[] = [];
  for (const v of raw) {
    if (!v || typeof v !== 'object' || typeof (v as HeldVisa).zone !== 'string' || !(v as HeldVisa).zone.trim()) continue;
    const zone = (v as HeldVisa).zone.trim().slice(0, 60);
    const until = /^\d{4}-\d{2}$/.test(String((v as HeldVisa).until || '')) ? (v as HeldVisa).until : undefined;
    if (!out.some((x) => x.zone.toLowerCase() === zone.toLowerCase())) out.push({ zone, ...(until ? { until } : {}) });
  }
  return out.slice(0, 8);
}
