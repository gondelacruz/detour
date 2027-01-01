import type { Trip } from './trips';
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
      try { const j = await res.json(); if (typeof j.detail === 'string') detail = j.detail; else if (typeof j.detail?.message === 'string') detail = j.detail.message; } catch { /* not JSON */ }
      throw new ApiError(res.status, detail);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const apiGet = <T>(path: string, params?: Record<string, string | number | boolean>, timeoutMs?: number) =>
  call<T>('GET', params ? `${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}` : path, undefined, timeoutMs);
export const apiPut = <T>(path: string, body: unknown, timeoutMs?: number) => call<T>('PUT', path, body, timeoutMs);
export const apiPost = <T>(path: string, body: unknown, timeoutMs?: number) => call<T>('POST', path, body, timeoutMs);
export const apiPatch = <T>(path: string, body: unknown) => call<T>('PATCH', path, body);
export const apiDelete = <T>(path: string, body?: unknown) => call<T>('DELETE', path, body);

// ---- What the screens use ----

export interface PlaceHit {
  name: string; kind: 'city' | 'country'; country: string; country_code: string; lat: number; lon: number;
  region: string | null; iata: string | null; is_airport: boolean;
}
export const searchPlaces = async (q: string) =>
  q.trim().length < 2 ? [] : (await apiGet<{ results: PlaceHit[] }>('places/search', { q: q.trim(), limit: 8, countries: true })).results
    .filter((p) => !p.is_airport || p.kind === 'country' || p.name.toLowerCase().startsWith(q.trim().toLowerCase().slice(0, 3)));

export interface CountryInfo {
  country: string; code: string; cities: string[];
  dots: { name: string; lat: number; lon: number; curated: number | boolean }[];
  places?: { name: string; wiki?: string; highlights: string[] }[];
  best_place?: { name: string; lat: number; lon: number; curated: boolean } | null;
  costs?: { stay: number; food: number; transport: number };
  facts?: { capital: string; currency: string; languages: string; plugs?: string; drives?: string };
  safety?: { level: number; label: string; advice_url?: string };
  climate?: CityInfo['climate'];
}
export const countryInfo = (name: string, month?: number) => apiGet<CountryInfo>('explore/country', month ? { name, month } : { name });

export interface CityInfo {
  name: string; country: string; lat: number; lon: number; curated: boolean; wiki?: string; highlights: string[];
  costs?: { stay: number; food: number; transport: number };
  safety?: { level: number; label: string } | null;
  /** Typical weather (averages, never a forecast); month is there when one was asked for */
  climate?: { place?: string; rough?: boolean; month?: ClimateMonth | null; best_months?: string[]; months?: ClimateMonth[] } | null;
  airports?: string[];
  nearby_ground?: { name: string; country: string; km: number; day_trip: boolean; best: { name: string; hours: number; price: { low: number; high: number } } }[];
}
export interface ClimateMonth { name: string; high: number; low: number; rain_mm: number }
export const cityInfo = (name: string, month?: number) => apiGet<CityInfo>('explore/city', month ? { name, month } : { name });

/** Explore's questions ("a beach in March"): the countries that fit, a sentence, and the month it is about */
export interface ExploreAnswer { say: string; countries: string[]; cities: string[]; month: number | null; by_ai: boolean }
export const exploreAsk = (text: string, origins: string[] = [], month?: number) =>
  apiPost<ExploreAnswer>('explore/ask', { text, origins, month }, 35000);

/** A sample trip on Explore: a route with nights per stop and an outline of what to do (server/exploretrips.py) */
export interface ExploreTrip {
  id: string; title: string; country: string; code: string | null; themes: string[]; best: number[]; summary: string; picture?: string;
  stops: { name: string; nights: number; lat: number | null; lon: number | null }[];
  plan: { days: string; place: string; text: string }[];
  days: number; day_each: number | null; total_each: number | null;
}
export type ExploreReply = { say: string; trips: ExploreTrip[]; by_ai: boolean; ask?: undefined } | { ask: { question: string; choices: string[] }; by_ai: boolean; trips?: undefined; say?: undefined };
export const exploreSearch = (body: { text: string; messages?: { role: 'assistant' | 'user'; text: string }[]; origins?: string[]; friends?: { name: string; from?: string }[]; exclude?: string[] }) =>
  apiPost<ExploreReply>('explore/trips', body, 70000);
export const exploreShelves = (limit = 10) => apiGet<{ month: number; shelves: Record<string, ExploreTrip[]> }>('explore/shelves', { limit });
export const explorePlan = (t: ExploreTrip, origin?: string) =>
  apiPost<{ plan: ExploreTrip['plan'] }>('explore/plan', { title: t.title, country: t.country, summary: t.summary, stops: t.stops.map((s) => ({ name: s.name, nights: s.nights })), origin }, 55000);

/** Things to do for a day's empty slots, written by the AI (the day editor's "Fill with AI"). */
export interface DayFillItem { slot: string; name: string; kind: string; area?: string | null; note?: string | null; hours?: number | null }
export interface ActivityBrief { about: string; highlights: string[]; tips: string[]; how_long: string; best_time: string; cost: string; good_for: string[]; nearby: { name: string; why: string }[] }
/** The page about one thing to do on a trip, written by the AI */
export const activityBrief = (q: { name: string; city: string; country?: string; kind?: string; area?: string; note?: string }) =>
  apiGet<ActivityBrief>('activity/brief', Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, string>, 45000);
export const dayFill = (body: { place: string; country?: string; title?: string; date?: string; slots: string[]; day: { slot: string; name: string }[]; avoid: string[] }) =>
  apiPost<{ items: DayFillItem[] }>('day/fill', body, 45000);

/** The AI chat (the same planner as the first app): {say, cards, choices}. Cards are built by the server from its own tools. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AiCard = { type: string } & Record<string, any>;
export interface AiTurn { role: 'user' | 'assistant'; text: string; shown?: string[] }
export const aiChat = (body: { messages: AiTurn[]; travellers: { name?: string; origin?: string; passports?: string[]; you?: boolean }[] }) =>
  apiPost<{ say: string; cards?: AiCard[]; choices?: string[] }>('planner/chat', body, 110000);

// ---- Flights, visas and price tracking ----
export interface Fare { flight: number; stay: number; kind: string; link?: string; departs_on?: string; transfers?: number }
/** Return fares (when nights > 0) from one city to every destination, per person */
export const faresFrom = (origin: string, nights: number, depart?: string) =>
  apiGet<{ origin: string; fares: Record<string, Fare> }>('fares', depart ? { origin, nights, depart } : { origin, nights });
export interface VisaCheck { label: string; group: 'free' | 'electronic' | 'visa' | 'banned'; days?: number | null }
export const visaFor = (passport: string, destination: string) => apiGet<VisaCheck>(`visa/${encodeURIComponent(passport)}/${encodeURIComponent(destination)}`);
export interface RoamCountry { name: string; visa: { group: VisaCheck['group']; label: string } | null; price: number | null; city?: string; city_price?: number; city_lat?: number; city_lon?: number }
export interface RoamWorld { people: number; priced: number; with_passports: number; countries: Record<string, RoamCountry> }
/** Roam's map: what the group needs to get into every country, and what flying there costs each person */
export const roamWorld = (body: RoamAsk) => apiPost<RoamWorld>('roam/world', body, 20000);
type RoamAsk = { people: { from?: string; passports?: string[]; visas?: { zone: string; until?: string }[]; name?: string }[]; depart?: string; nights?: number };
/** What the group pays to fly to a few places (a country's city dots): the average each, and the total */
export interface PlacePrice { each: number; total: number; people?: { name: string; from: string; eur: number }[] }
export const roamPlaces = (body: RoamAsk & { places: string[] }) => apiPost<{ priced: number; places: Record<string, PlacePrice> }>('roam/places', body, 20000);

/** The cheapest dates on one route over the coming months (live when live prices are set up, else the usual fare) */
export interface CheapDates { origin: string; destination: string; nights: number; live: boolean; note?: string; items: { depart: string; return: string; price: number | null; carrier: string | null; stops: number | null; google_url: string | null }[] }
export const cheapestDates = (origin: string, destination: string, nights: number, weekend: boolean, months = 3) =>
  apiGet<CheapDates>('dashboard/cheapest-dates', { origin, destination, nights, weekend, months }, 30000);
/** Real flights for one route and dates, for one adult (503 when live prices are not set up) */
/** One flight of an option: airports, minutes from the first departure day's midnight, its number, and the wait after it */
export interface LiveSegment { from: string; from_name?: string; to: string; to_name?: string; depart: number; arrive: number; number: string; airline: string; logo?: string; length: number; layover: number }
export interface LiveOption { price: number; carrier: string; stops: number; minutes: number; depart: number; arrive: number; hubs: string[]; google_url?: string | null; segments?: LiveSegment[]; details?: string[]; co2_kg?: number | null }
/** A booked flight looked up by its number(s) on its date and route */
/** A booking as read from a confirmation (server/bookingread.py): every field may be missing */
export interface ReadBooking {
  kind: string; title: string; from?: string; to?: string; date?: string; time?: string; until?: string; code?: string;
  price?: number; currency?: string; who?: string[]; address?: string; note?: string;
  legs?: { dir: 'out' | 'back'; date?: string; flightNo?: string; from?: string; to?: string; dep?: string; arr?: string }[];
}
export const readBookings = (text: string, files: { type: string; data: string }[], trip: { destination?: string; start?: string; end?: string }) =>
  apiPost<{ bookings: ReadBooking[] }>('bookings/read', { text, files, trip }, 100000);
/** The trip as the AI reads it, for its picks and its advice (server/tripadvice.py) */
export interface AdviceRequest {
  title: string; destination: string; country: string; start: string; end: string; people: number; home: string;
  stops: { name: string; nights: number }[]; days: { title: string; stop?: string; items: string[] }[]; places: string[]; booked: string[];
  liked: { title: string; lines: string[] }[];
}
export const tripPicks = (body: AdviceRequest) =>
  apiPost<{ line: string; picks: import('./trips').AiPick[] }>('trip/picks', body, 60000);
export interface ArrangeThing { name: string; place: string; kind: string; note: string }
export const tripArrange = (body: AdviceRequest & { things: ArrangeThing[] }) =>
  apiPost<{ placed: { n: number; day: number; when: string; why: string }[] }>('trip/arrange', body, 60000);
export const tripAdvice = (body: AdviceRequest) =>
  apiPost<{ tips: import('./trips').AiTip[]; picks: import('./trips').AiPick[] }>('trip/advice', body, 60000);
export const flightLookup = (origin: string, destination: string, date: string, numbers: string[]) =>
  apiGet<{ found: boolean; minutes?: number; segments?: LiveSegment[]; details?: string[] }>('flights/lookup', { origin, destination, date, numbers: numbers.join(',') }, 30000);
export const liveFlights = (origin: string, destination: string, depart: string, ret?: string) =>
  apiGet<{ options: LiveOption[]; google_url?: string }>('flights/live', { origin, destination, depart, ...(ret ? { return: ret } : {}) }, 70000);
export interface MeetCity { name: string; country: string; lat: number; lon: number; total: number; each: number; spread: number; parts: { name: string; from: string; eur: number }[] }
/** Meet in the middle: where the group gets together for the least */
export const roamMeet = (body: RoamAsk & { country?: string }) => apiPost<{ people: number; cities: MeetCity[] }>('roam/meet', body, 20000);
export interface PairCity { name: string; country: string; lat: number; lon: number; km: number; each: number; extra_each: number; between: { by: string; hours: number | null; eur: number } }
/** A second city to go with a first one: in to one, home from the other */
export const roamPair = (body: RoamAsk & { first: string }) => apiPost<{ first: string; base_each: number; cities: PairCity[] }>('roam/pair', body, 20000);
export interface LayoverFare { flight: number; kind: string; link?: string }
export interface LayoverHub {
  inbound: LayoverFare; outbound: LayoverFare; flights_eur: number; vs_direct_eur: number | null; nights: number;
  time_there: { eur: number }; extra_eur: number | null; risk: string; risks: { text: string; level: string }[];
  visa: { fee_eur?: number | null; people?: { name: string; status: string | null }[] } | null;
}
export interface Layovers { origin: string; destination: string; nights: number; direct: LayoverFare | null; hubs: Record<string, LayoverHub>; notes: string[] }
/** Find me a layover: every city worth a stop on the way, as two tickets */
export const layovers = (origin: string, destination: string, nights: number, depart?: string, passports: string[] = []) => {
  const q = new URLSearchParams({ origin, destination, nights: String(nights) });
  if (depart) q.set('depart', depart);
  passports.forEach((p) => q.append('passport', p));
  return apiGet<Layovers>(`layover?${q}`, undefined, 30000);
};
export interface TrackedRoute {
  id: number; origin: string; destination: string; month: string; target_eur: number | null;
  latest: { price_eur: number; day: string; departs_on: string; link: string | null } | null;
  change_week_eur: number | null; lowest_eur: number | null; below_target: boolean;
}
/** The airport to fly into for a trip that is a country so far, and why: the AI's pick when it is set up, else Detour's rules */
export interface FlyInto { country: string; city: string; code: string; why: string; by: 'ai' | 'rules'; options: { city: string; code: string; eur: number | null }[] }
const flyCache = new Map<string, Promise<FlyInto>>();
export function flyInto(country: string, origins: string[], month?: string, context?: string) {
  const key = JSON.stringify([country, [...origins].sort(), month, context]);
  if (!flyCache.has(key)) flyCache.set(key, apiPost<FlyInto>('fly-into', { country, origins, month, context: (context || '').slice(0, 600) }, 30000).catch((e) => { flyCache.delete(key); throw e; }));
  return flyCache.get(key)!;
}
/** The best day (from 1) and part of the day in a trip for one place, and why */
export interface BestTime { day: number; when: 'Breakfast' | 'Morning' | 'Lunch' | 'Afternoon' | 'Dinner' | 'Night'; why: string; by: 'ai' | 'rules' }
export const bestTime = (days: { stop: string; date?: string; weekday?: string; items: { when: string; name: string }[] }[], place: { name: string; kind?: string; area?: string; stop?: string; note?: string }) =>
  apiPost<BestTime>('schedule/best-time', { days, place }, 30000);
export const trackedRoutes = () => apiGet<{ limit: number; routes: TrackedRoute[] }>('tracking');
export const trackRoute = (body: { origin: string; destination: string; month: string; target_eur?: number }) => apiPost<{ id: number }>('tracking', body);

export interface HolidayList { country: string; code: string; holidays: { start: string; end: string; name: string; estimated: boolean }[] }
export const holidaysFor = (country: string) => apiGet<HolidayList>('holidays', { country, months: 18, limit: 20 });

export interface Me { user: { id: number; email: string; name?: string } }
export const getMe = () => apiGet<Me>('me');

export type UserData = Record<string, { value: unknown; updated_at: string }>;
export const getMyData = () => apiGet<UserData>('me/data');
export const putMyData = (key: string, value: unknown) => apiPut<{ updated_at: string }>(`me/data/${key}`, { value });
/** The v2 app's trips, one each: the copy edited last wins (server/usertrips.py) */
export const getMyTrips = () => apiGet<{ trips: Trip[] }>('me/trips', undefined, 20000);
export const putMyTrip = (t: Trip) => apiPut<{ stored: boolean; trip: Trip }>(`me/trips/${encodeURIComponent(t.id)}`, { value: t }, 30000);

// ---- Finding a destination (server/tripideas.py) ----
export interface IdeasAnswer {
  ask?: { question: string; choices: string[] };
  say?: string; title?: string; by_ai: boolean;
  ideas?: { place: string; country: string; kind: 'city' | 'country'; why: string; tags: string[] }[];
}
export const tripIdeas = (body: {
  messages: { role: 'assistant' | 'user'; text: string }[]; months?: number[]; start?: string; end?: string;
  origins?: string[]; people?: number; ideas_now?: boolean;
  /** Places already shown or turned down, for different ones; the others' names and the occasion, for the trip's name */
  exclude?: string[]; names?: string[]; occasion?: string;
}) => apiPost<IdeasAnswer>('trip-ideas', body, 62000);

// ---- Explore's search for places, not trips (server/explorespots.py) ----
export interface ExploreSpot { name: string; kind: string; area: string; why: string; rating?: number | null; reviews?: number | null; price?: string; photo?: string; maps_url?: string; lat?: number | null; lon?: number | null; place_id?: string }
export interface ExploreSpots { places: true; title: string; city: string; country: string; food: boolean; spots: ExploreSpot[]; from_maps: boolean }
export const exploreSpots = (text: string) => apiPost<ExploreSpots | { places: false }>('explore/spots', { text }, 40000);
/** More about one place found (server/spotdetail.py): its Google Maps listing, and what the AI made of its reviews */
export interface SpotInfo {
  name: string;
  google: { name: string; address: string; phone: string; website: string; menu: string; hours: [string, string][]; rating: number | null; reviews: number | null;
    price: string; category: string; tags: string[]; review_list: { name: string; rating: number | null; text: string; when: string }[]; said: string[]; place_id: string } | null;
  summary: string; loved: string[]; watch: string[]; picks: { name: string; why: string }[]; menu: { name: string; price: string; note: string }[];
  tips: string[]; best_time: string; known: boolean; from_reviews: boolean; written: boolean;
}
export const exploreSpot = (spot: ExploreSpot, city: string, country: string) => apiPost<SpotInfo>('explore/spot', {
  name: spot.name, city, country, kind: spot.kind, area: spot.area, place_id: spot.place_id || '', lat: spot.lat ?? null, lon: spot.lon ?? null,
}, 45000);

// ---- A pasted link's places (server/linkread.py) ----
export interface LinkPlaces {
  source: 'tiktok' | 'instagram' | 'youtube' | 'pinterest' | 'maps' | 'web'; title: string; text: string; author: string; url: string;
  places: { name: string; area: string; note: string; kind?: string }[]; by_ai: boolean;
  /** The post's own picture (a video's cover, a page's preview picture), "" when it has none */
  image?: string; video?: boolean; embed?: string;
}
export const linkPlaces = (url: string, cities: string[]) => apiPost<LinkPlaces>('link/places', { url, cities }, 40000);
export interface LinkPreview { source: LinkPlaces['source']; title: string; author: string; image: string; video: boolean; embed?: string; url: string }
/** How a saved link looks on its card; `fresh` reads it again (the kept picture stopped loading) */
export const linkPreview = (url: string, fresh = false) => apiPost<LinkPreview>('link/preview', { url, fresh }, 20000);
/** The photo on a place's Google Maps listing ("" when none fits) */
export const placePhoto = (name: string, city: string, at?: { lat: number; lon: number } | null) =>
  apiGet<{ photo: string; name: string; maps_url: string; lat?: number | null; lon?: number | null }>('find/photo', { name, city, ...(at ? { lat: String(at.lat), lon: String(at.lon) } : {}) }, 25000);

// ---- The day-by-day plan (server/itinerary.py, the same planner as the current app) ----
export interface ItineraryDoc {
  days: { id: string; stop: string; title: string; items: { id: string; when: string; time?: string; kind: string; name: string; area?: string; hours?: number; note?: string; lat?: number; lon?: number }[] }[];
  pool: Record<string, { name: string; area?: string; kind?: string; hours?: number; note?: string }[]>;
  stay: { stop: string; area: string; why: string }[];
  tips: { stop: string; text: string }[];
  guide: { ai: string[] };
}
export const itineraryDocument = (body: { trip_id: string; title: string; stops: { name: string; nights: number }[]; depart?: string; people: number }) =>
  apiPost<ItineraryDoc>('itinerary/document', body, 90000);

// ---- Where to book (server/links.py): partner links to Aviasales and Booking.com ----
export const flightLink = (origin: string, destination: string, depart?: string, ret?: string, adults = 1) =>
  apiGet<{ url: string }>('book/flight', { origin, destination, adults, ...(depart ? { depart } : {}), ...(ret ? { return: ret } : {}) });
export const stayLink = (city: string, checkin?: string, checkout?: string, adults = 1) =>
  apiGet<{ url: string }>('book/stay', { city, adults, ...(checkin ? { checkin } : {}), ...(checkout ? { checkout } : {}) });
