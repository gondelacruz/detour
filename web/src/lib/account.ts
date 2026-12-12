import { useSyncExternalStore } from 'react';
import { getMe, getMyData, searchPlaces } from './api';

// Who is using the app: their name, home city and the friends they travel with. Signed in, this comes from the account the current
// app keeps on the server (/api/me/data "account"); otherwise only "You", and the home country guessed from the browser's language.

export interface Friend { name: string; from?: string; passports?: string[] }
export interface Account {
  signedIn: boolean; name: string; email?: string; homeCity?: string; homeCountry: string; friends: Friend[]; passports: string[]; ready: boolean;
}

function guessCountry() {
  const region = (navigator.language || 'en-GB').split('-')[1];
  return region && /^[A-Z]{2}$/.test(region) ? region : 'GB';
}

type Saved = { profile?: { name?: string; city?: string; nationalities?: string[] }; travellers?: { name?: string; origin?: string | null; nationalities?: string[] }[] };

const friendsOf = (acc: Saved): Friend[] =>
  (acc.travellers || []).filter((t) => t.name).map((t) => ({ name: t.name!, from: t.origin || undefined, passports: (t.nationalities || []).filter(Boolean) }));

/** The account the current app keeps in this browser (the same site, so the same storage), for when the server cannot be asked. */
function localAccount(): Saved | null {
  try { const v = JSON.parse(localStorage.getItem('detour.account') || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

let account: Account = { signedIn: false, name: 'You', homeCountry: guessCountry(), friends: [], passports: [], ready: false };
const listeners = new Set<() => void>();
const set = (a: Account) => { account = a; listeners.forEach((l) => l()); };

export async function loadAccount() {
  try {
    const me = await getMe();
    const data = await getMyData();
    const acc = (data.account?.value || localAccount() || {}) as Saved;
    const homeCity = acc.profile?.city || undefined;
    let homeCountry = account.homeCountry;
    if (homeCity) {
      const hit = (await searchPlaces(homeCity).catch(() => []))[0];
      if (hit?.country_code) homeCountry = hit.country_code;
    }
    set({
      signedIn: true, ready: true, email: me.user.email, name: acc.profile?.name || me.user.name || 'You', homeCity, homeCountry,
      friends: friendsOf(acc), passports: acc.profile?.nationalities || [],
    });
  } catch {
    const acc = localAccount();
    set({ ...account, ready: true, friends: acc ? friendsOf(acc) : [], homeCity: acc?.profile?.city || undefined, passports: acc?.profile?.nationalities || [] });
  }
}

export function useAccount(): Account {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => account);
}
