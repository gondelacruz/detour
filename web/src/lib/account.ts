import { useSyncExternalStore } from 'react';
import { apiPost, getMe, getMyData, putMyData, searchPlaces } from './api';
import { stopSavingTrips, syncTrips } from './trips';
import { cleanVisas, HeldVisa } from './visas';

// Who is using the app: their name, home city, passports and the friends they travel with, and everything else their account keeps
// (loyalty programmes, discounts, where they have been). It is the same account the first app keeps: in this browser under
// "detour.account" and, signed in, on the server under the "account" item of /api/me/data. Signed out, only "You", and the home
// country guessed from the browser's language.

export interface Friend { name: string; from?: string; passports?: string[]; visas?: HeldVisa[] }
export interface Account {
  signedIn: boolean; name: string; email?: string; homeCity?: string; homeCountry: string; friends: Friend[]; passports: string[]; visas: HeldVisa[]; ready: boolean;
  picture?: string | null;
}

export interface Loyalty { kind: 'airline' | 'hotel'; programme: string; number?: string; balance: number }
export interface Discount { kind: 'airline' | 'hotel'; airline: string | null; percent: number | null; fixed: number | null; where: string; note?: string }
export interface Visit { been: boolean; pref: 'avoid' | 'again' | 'new' | null; areas: string[] }
/** The whole account, as both apps keep it */
export interface AccountDoc {
  profile: { name: string; email?: string; phone?: string; city?: string; picture?: string | null; nationalities?: string[]; visas?: HeldVisa[] };
  travellers: { name: string; origin: string | null; nationalities: string[]; visas?: HeldVisa[] }[];
  loyalty: Loyalty[];
  discounts: Discount[];
  places?: Record<string, unknown>;
  visited: Record<string, Visit>;
}

function guessCountry() {
  const region = (navigator.language || 'en-GB').split('-')[1];
  return region && /^[A-Z]{2}$/.test(region) ? region : 'GB';
}

const friendsOf = (acc: Partial<AccountDoc>): Friend[] =>
  (acc.travellers || []).filter((t) => t.name).map((t) => ({ name: t.name!, from: t.origin || undefined, passports: (t.nationalities || []).filter(Boolean), visas: cleanVisas(t.visas) }));

/** The account the first app keeps in this browser (the same site, so the same storage), for when the server cannot be asked. */
function localAccount(): Partial<AccountDoc> | null {
  try { const v = JSON.parse(localStorage.getItem('detour.account') || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

export function fullDoc(raw: Partial<AccountDoc> | null, name = 'You', email?: string): AccountDoc {
  const r = raw || {};
  const profile = { name, email, phone: '', city: '', picture: null, ...(r.profile || {}) };
  return {
    profile: { ...profile, nationalities: profile.nationalities || [], visas: cleanVisas(profile.visas) },
    travellers: (r.travellers || []).map((t) => ({ ...t, name: t.name || '', origin: t.origin || '', nationalities: t.nationalities || [], visas: cleanVisas(t.visas) })), loyalty: r.loyalty || [], discounts: r.discounts || [], places: r.places || {}, visited: r.visited || {},
  };
}

let account: Account = { signedIn: false, name: 'You', homeCountry: guessCountry(), friends: [], passports: [], visas: [], ready: false };
let doc: AccountDoc = fullDoc(localAccount());
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function derive(signedIn: boolean, email?: string, fallbackName?: string) {
  const homeCity = doc.profile.city || undefined;
  let homeCountry = account.homeCountry;
  if (homeCity) {
    const hit = (await searchPlaces(homeCity).catch(() => []))[0];
    if (hit?.country_code) homeCountry = hit.country_code;
  }
  account = {
    signedIn, ready: true, email, name: doc.profile.name || fallbackName || 'You', homeCity, homeCountry,
    friends: friendsOf(doc), passports: doc.profile.nationalities || [], visas: cleanVisas(doc.profile.visas), picture: doc.profile.picture || null,
  };
  emit();
}

export async function loadAccount() {
  try {
    const me = await getMe();
    const data = await getMyData();
    doc = fullDoc((data.account?.value as Partial<AccountDoc>) || localAccount(), me.user.name, me.user.email);
    try { localStorage.setItem('detour.session', JSON.stringify({ email: me.user.email, name: me.user.name })); } catch { /* fine */ }
    await derive(true, me.user.email, me.user.name);
  } catch {
    doc = fullDoc(localAccount());
    await derive(false);
  }
}

/** Saves the whole account: in this browser at once, and on the server while signed in */
export async function saveAccount(next: AccountDoc) {
  doc = next;
  try { localStorage.setItem('detour.account', JSON.stringify(next)); } catch { /* full: kept for this visit */ }
  await derive(account.signedIn, account.email);
  if (account.signedIn) await putMyData('account', next).catch(() => { /* kept here; sent again on the next save */ });
}

export async function logIn(email: string, password: string) {
  await apiPost<{ user: { email: string; name: string } }>('auth/login', { email: email.trim(), password }, 20000);
  await loadAccount();
  syncTrips();       // the trips made here before signing in go to the account, and the account's come here
}

export async function register(name: string, email: string, password: string) {
  await apiPost<{ user: { email: string; name: string } }>('auth/register', { name: name.trim(), email: email.trim(), password }, 20000);
  try { localStorage.removeItem('detour.account'); } catch { /* fine */ }
  await loadAccount();
  syncTrips();
}

export async function logOut() {
  await apiPost('auth/logout', {}).catch(() => { /* the cookie goes anyway */ });
  stopSavingTrips();
  try { localStorage.removeItem('detour.session'); localStorage.removeItem('detour.account'); } catch { /* fine */ }
  account = { signedIn: false, name: 'You', homeCountry: guessCountry(), friends: [], passports: [], visas: [], ready: true };
  doc = fullDoc(null);
  emit();
}

export function useAccount(): Account {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => account);
}

/** The whole account document, kept current */
export function useAccountDoc(): AccountDoc {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => doc);
}
