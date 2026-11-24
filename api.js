/* Talks to the Detour server (server/app.py).
   Every call falls back to the mock data when the server cannot be reached, so the site still works when it
   is opened without the server, for example with python3 -m http.server. */

const API_TIMEOUT_MS = 4000;

async function apiGet(path, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/${path}?${new URLSearchParams(params)}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/* Flight and nightly stay price for every destination from one origin.
   Returns { fares: Map(city name -> { flight, stay }), info } where info.source is 'api' or 'mock'.
   Real server prices come with isEstimate and snapshotAt; mock prices have neither. */
async function loadFares(origin, nights, depart = null) {
  try {
    const data = await apiGet('fares', depart ? { origin: origin.name, nights, depart } : { origin: origin.name, nights });
    const fares = new Map(Object.entries(data.fares));
    if (!fares.size) throw new Error('The server has no fares from here');
    return {
      fares,
      info: { source: 'api', isEstimate: data.prices.is_estimate, snapshotAt: data.prices.snapshot_at,
               realFares: data.prices.real_fares || 0, viaHubFares: data.prices.via_hub_fares || 0, onDatesFares: data.prices.on_dates_fares || 0, askedDate: depart,
               totalFares: data.prices.total_fares || 0 },
    };
  } catch (error) {
    console.warn(`Detour server not used, showing mock fares instead (${error.message})`);
    return { fares: randomFares(origin, CITIES), info: { source: 'mock' } };
  }
}

/* Fares per origin for the group maps, which read them without waiting. ensureFares fills the cache first
   (the map waits for it when a passenger is added); fares that came from the server are kept for the session. */
const apiFareCache = new Map();

async function ensureFares(origin, nights = 5) {
  if (apiFareCache.has(origin.name)) return apiFareCache.get(origin.name);
  const loaded = await loadFares(origin, nights);
  if (loaded.info.source === 'api') apiFareCache.set(origin.name, loaded);
  return loaded;
}

/* A short line saying where prices come from, or '' for mock prices. For example: "estimated fares, 23 Nov, 14:20". */
function fareLabel(info) {
  if (!info || info.source !== 'api') return '';
  let kind = info.isEstimate ? 'estimated fares' : 'fares';
  const live = (info.realFares || 0) + (info.viaHubFares || 0);
  const dates = info.askedDate && info.onDatesFares ? ` · ${info.onDatesFares} for your dates` : '';
  if (live > 0 && live < info.totalFares) kind = `${live} of ${info.totalFares} fares from real searches, rest estimated`;
  else if (live > 0) kind = 'fares from real searches';
  if (!info.snapshotAt) return kind;
  const when = new Date(info.snapshotAt);
  const day = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${kind}${dates}, ${day}, ${time}`;
}
