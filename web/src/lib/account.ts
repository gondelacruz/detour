import { useSyncExternalStore } from 'react';
import { getMe, getMyData, searchPlaces } from './api';

// Who is using the app: their name, home city and the friends they travel with. Signed in, this comes from the account the current
// app keeps on the server (/api/me/data "account"); otherwise only "You", and the home country guessed from the browser's language.

export interface Friend { name: string; from?: string }
export interface Account {
  signedIn: boolean; name: string; email?: string; homeCity?: string; homeCountry: string; friends: Friend[]; ready: boolean;
}

function guessCountry() {
  const region = (navigator.language || 'en-GB').split('-')[1];
  return region && /^[A-Z]{2}$/.test(region) ? region : 'GB';
}

let account: Account = { signedIn: false, name: 'You', homeCountry: guessCountry(), friends: [], ready: false };
const listeners = new Set<() => void>();
const set = (a: Account) => { account = a; listeners.forEach((l) => l()); };

export async function loadAccount() {
  try {
    const me = await getMe();
    const data = await getMyData();
    const acc = (data.account?.value || {}) as { profile?: { name?: string; city?: string }; travellers?: { name?: string; origin?: string | null }[] };
    const homeCity = acc.profile?.city || undefined;
    let homeCountry = account.homeCountry;
    if (homeCity) {
      const hit = (await searchPlaces(homeCity).catch(() => []))[0];
      if (hit?.country_code) homeCountry = hit.country_code;
    }
    set({
      signedIn: true, ready: true, email: me.user.email, name: acc.profile?.name || me.user.name || 'You', homeCity, homeCountry,
      friends: (acc.travellers || []).filter((t) => t.name).map((t) => ({ name: t.name!, from: t.origin || undefined })),
    });
  } catch {
    set({ ...account, ready: true });
  }
}

export function useAccount(): Account {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => account);
}
