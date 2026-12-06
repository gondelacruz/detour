/* Detour: which places Find destinations offers, and in what order.
   The pool is every airport that flies abroad (about 1,300). Nobody wants all of them on a map, and nobody wants a trip to the next
   town, so a place is a candidate only when it is far enough from where the trip starts and from the other stops, and the ones shown are
   the best of the candidates: by "best" (price and what there is to do together), by price alone, or by how good a deal the fare is.
   What there is to do is not measured directly: it is how many countries the airport flies to (a big, much-visited place has many
   routes) with a bonus for the hand-written cities, which have a guide and photos. */

const DEST_MIN_KM = 500;       // a destination is at least this far from where the trip starts
const DEST_STOP_KM = 200;      // and the stops of one trip are at least this far from each other (Dubai and Abu Dhabi are one place)
const DEST_SORTS = [
  { key: 'best', label: 'Best' },
  { key: 'price', label: 'Cheapest' },
  { key: 'deals', label: 'Best deals' },
];

function kmBetween(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// 0..1: how much there is to choose from and do. Curated cities (guide, photos, highlights) get a bonus on top of their routes.
function destAppeal(city) {
  const reach = Number(city.reach) || 0;
  const routes = Math.log(1 + reach) / Math.log(1 + 110);
  return Math.min(1, routes * 0.8 + (city.wiki || (city.highlights && city.highlights.length) ? 0.25 : 0));
}

// Where in the list of values a value stands, 0 (the lowest) to 1 (the highest); ties share the same place
function destPercentiles(values) {
  const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j += 1;
    const share = order.length > 1 ? (i + j) / 2 / (order.length - 1) : 0.5;
    for (let k = i; k <= j; k += 1) out[order[k][1]] = share;
    i = j + 1;
  }
  return out;
}

/* How much cheaper each place is than places at the same distance usually are: the fares are fitted to the distance (a straight line
   through log price and log distance), and a deal is a fare below the line. Positive is cheaper than usual. */
function destDealScores(rows) {
  const xs = rows.map((r) => Math.log(Math.max(100, r.km)));
  const ys = rows.map((r) => Math.log(Math.max(10, r.price)));
  const n = rows.length;
  if (n < 3) return rows.map(() => 0);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  return rows.map((_, i) => (my + slope * (xs[i] - mx)) - ys[i]);
}

/* The candidates put in order. `rows` is [{ city, price }] (price in the screen's own terms), `from` the place the trip starts.
   Returns [{ city, price, km, appeal, score }] best first for the sort asked ('best' | 'price' | 'deals'). */
function destRank(rows, from, sort) {
  const list = rows.map((r) => ({ city: r.city, price: r.price, km: from ? kmBetween(from, r.city) : 1000, appeal: destAppeal(r.city) }));
  if (!list.length) return list;
  const priceP = destPercentiles(list.map((r) => -r.price));       // the cheapest is 1
  const appealP = destPercentiles(list.map((r) => r.appeal));
  const deals = destDealScores(list);
  const dealP = destPercentiles(deals);
  list.forEach((r, i) => {
    r.deal = deals[i];
    if (sort === 'price') r.score = priceP[i];
    else if (sort === 'deals') r.score = appealP[i] < 0.25 ? -1 + dealP[i] * 0.1 : dealP[i] * 0.75 + appealP[i] * 0.25;    // a deal at a place no one flies to is not a deal
    else r.score = appealP[i] * 0.65 + priceP[i] * 0.35;
  });
  return list.sort((a, b) => (b.score - a.score) || (a.price - b.price) || a.city.name.localeCompare(b.city.name));
}

// At most `perCountry` places of each country, in the order given (so the best list is not all one country)
function destSpread(ranked, perCountry) {
  if (!Number.isFinite(perCountry)) return ranked;
  const seen = new Map();
  return ranked.filter((r) => {
    const n = seen.get(r.city.country) || 0;
    seen.set(r.city.country, n + 1);
    return n < perCountry;
  });
}

/* What the map shows at this zoom and in this part of the world: the world view gets the best few (spread over the countries), and every
   step closer adds more of the best places in view. So the map is never a thousand dots, and zooming into a country always finds some.
   `view` is { zoom, south, north, west, east } or null (then the whole world). */
function destOnMap(ranked, view) {
  const zoom = view ? view.zoom : 3;
  const limit = zoom <= 3 ? 36 : zoom === 4 ? 44 : zoom === 5 ? 70 : zoom === 6 ? 110 : 180;
  const perCountry = zoom <= 3 ? 2 : zoom === 4 ? 3 : zoom === 5 ? 6 : Infinity;
  const inView = (c) => !view || (c.lat >= view.south && c.lat <= view.north
    && (view.west <= view.east ? c.lon >= view.west && c.lon <= view.east : c.lon >= view.west || c.lon <= view.east));
  return destSpread(ranked.filter((r) => inView(r.city)), perCountry).slice(0, limit);
}
