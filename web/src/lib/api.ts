// Talks to the Detour server (server/app.py). Every call is same-origin, so the session cookie of the current app signs it.

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(method: string, path: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`/api/${path}`, {
      method, signal: ctrl.signal, credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      let detail = `The server answered ${res.status}`;
      try { const j = await res.json(); if (typeof j.detail === 'string') detail = j.detail; } catch { /* not JSON */ }
      throw new ApiError(res.status, detail);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const apiGet = <T>(path: string, params?: Record<string, string | number | boolean>) =>
  call<T>('GET', params ? `${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}` : path);
export const apiPut = <T>(path: string, body: unknown) => call<T>('PUT', path, body);
export const apiPost = <T>(path: string, body: unknown, timeoutMs?: number) => call<T>('POST', path, body, timeoutMs);

// ---- What the screens use ----

export interface PlaceHit {
  name: string; kind: 'city' | 'country'; country: string; country_code: string; lat: number; lon: number;
  region: string | null; iata: string | null; is_airport: boolean;
}
export const searchPlaces = async (q: string) =>
  q.trim().length < 2 ? [] : (await apiGet<{ results: PlaceHit[] }>('places/search', { q: q.trim(), limit: 8 })).results
    .filter((p) => !p.is_airport || p.kind === 'country' || p.name.toLowerCase().startsWith(q.trim().toLowerCase().slice(0, 3)));

export interface CountryInfo {
  country: string; code: string; cities: string[];
  dots: { name: string; lat: number; lon: number; curated: number }[];
  places?: { name: string; wiki?: string; highlights: string[] }[];
  costs?: { stay: number; food: number; transport: number };
  facts?: { capital: string; currency: string; languages: string };
}
export const countryInfo = (name: string) => apiGet<CountryInfo>('explore/country', { name });

export interface CityInfo {
  name: string; country: string; lat: number; lon: number; curated: boolean; wiki?: string; highlights: string[];
  costs?: { stay: number; food: number; transport: number };
}
export const cityInfo = (name: string) => apiGet<CityInfo>('explore/city', { name });

export interface HolidayList { country: string; code: string; holidays: { start: string; end: string; name: string; estimated: boolean }[] }
export const holidaysFor = (country: string) => apiGet<HolidayList>('holidays', { country, months: 18, limit: 20 });

export interface Me { user: { id: number; email: string; name?: string } }
export const getMe = () => apiGet<Me>('me');

export type UserData = Record<string, { value: unknown; updated_at: string }>;
export const getMyData = () => apiGet<UserData>('me/data');
export const putMyData = (key: string, value: unknown) => apiPut<{ updated_at: string }>(`me/data/${key}`, { value });
