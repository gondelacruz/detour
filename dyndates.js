/* Dynamic dates and group flights: the thinking, kept apart from the screens so it can be tested on its own.

   Dynamic dates: the person gives a window ("any time between Jan 28 and Feb 8"), a least number of nights, the days of the week
   they would leave and come back on, and the hours they would fly. This file lists every pair of dates that fits and picks a few,
   spread over the window, to check with live prices (a live search costs money, so not every pair is checked).

   Group flights: each person flies from somewhere else to the same place. Everyone lands within 24 hours of each other. The
   cheapest option is the lowest total; the best option trades a little price for landing closer together. */

const DYN_DAYS = ['M', 'T', 'W', 'Th', 'F', 'Sa', 'Su'];          // Monday first
const DYN_DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function dynNewLeg() {
  return { days: DYN_DAYS.map(() => true), from: DYN_DAYS.map(() => 0), to: DYN_DAYS.map(() => 24) };
}

// 0 = Monday ... 6 = Sunday, for a YYYY-MM-DD day
function dynWeekday(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function dynAddDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function dynDaysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

// The least nights to start with: a week, or two nights less than the longest stay the window allows
function dynDefaultNights(window) {
  const longest = Math.max(1, dynDaysBetween(window.from, window.to));
  return Math.max(1, Math.min(7, longest - 2));
}

// Every pair of dates that fits: a leaving day and a coming-back day the person allows, at least `minNights` apart
function dynCandidates({ window, minNights, out, back, maxNights = Infinity }) {
  const pairs = [];
  const span = dynDaysBetween(window.from, window.to);
  for (let i = 0; i <= span; i += 1) {
    const depart = dynAddDays(window.from, i);
    if (!out.days[dynWeekday(depart)]) continue;
    for (let j = i + Math.max(1, minNights); j <= span && j - i <= maxNights; j += 1) {
      const ret = dynAddDays(window.from, j);
      if (!back.days[dynWeekday(ret)]) continue;
      pairs.push({ depart, ret, nights: j - i });
    }
  }
  return pairs;
}

// `count` pairs spread over the whole list (earliest to latest), leaving out the ones already checked
function dynSample(pairs, count, checked = []) {
  const done = new Set(checked.map((p) => `${p.depart}|${p.ret}`));
  const left = pairs.filter((p) => !done.has(`${p.depart}|${p.ret}`));
  if (left.length <= count) return left;
  const picked = [];
  for (let k = 0; k < count; k += 1) picked.push(left[Math.round((k * (left.length - 1)) / (count - 1 || 1))]);
  return picked.filter((p, i) => picked.indexOf(p) === i);
}

// Does a flight leave in the hours the person allows on that day? minutes: from midnight of the departure day
function dynTimeOK(leg, depart, minutes) {
  const day = dynWeekday(depart);
  const clock = ((minutes % 1440) + 1440) % 1440;
  return clock >= leg.from[day] * 60 && clock <= leg.to[day] * 60;
}

// The hours the flight back may leave in on that day, for the live search ({from, to}; the whole day when none were set)
function dynBackHours(leg, ret) {
  if (!leg || !ret) return null;
  const day = dynWeekday(ret);
  return { from: leg.from[day], to: leg.to[day] };
}

// What the window is called on the bar
function dynWindowText(window, text) {
  return window ? `Any day · ${text(window.from)} – ${text(window.to)}` : 'Any day in the next two months';
}

/* ---------- a date pair's results, cheapest and best ---------- */

// Among the pairs checked: the cheapest of all, and the cheapest stay close to the length asked for (up to 2 nights longer),
// so a very long stay is not called "best" only because it is cheap for each night
function dynPick(results, minNights = 1) {
  const priced = results.filter((r) => r.price !== null);
  if (!priced.length) return { cheapest: null, best: null };
  const lowest = (list) => list.reduce((a, b) => (b.price < a.price ? b : a));
  const cheapest = lowest(priced);
  const near = priced.filter((r) => r.nights <= minNights + 2);
  return { cheapest, best: near.length ? lowest(near) : cheapest };
}

/* ---------- group: everyone lands within a day of each other ---------- */

const GROUP_WINDOW_HOURS = 24;
const GROUP_HOUR_COST = 12;       // euros one hour of landing apart counts for, when picking the best option

// When a flight lands there, in the destination's clock, as minutes since 1970 (all that matters is comparing flights)
function groupArrival(depart, minutes) {
  const [y, m, d] = depart.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 60000 + minutes;
}

/* lists[i] = the options of passenger i, each { price, arrival } (arrival from groupArrival). Returns { cheapest, best } where
   each is { picks: [option index per passenger], total, spreadHours } or null when nobody lands together. */
function groupPlan(lists, windowHours = GROUP_WINDOW_HOURS) {
  if (!lists.length || lists.some((l) => !l.length)) return { cheapest: null, best: null };
  const options = [];
  lists.forEach((list, who) => list.forEach((o, index) => options.push({ who, index, o })));
  const combos = [];
  options.forEach(({ o: anchor }) => {
    const low = anchor.arrival;
    const high = low + windowHours * 60;
    const picks = [];
    for (const list of lists) {
      let bestIndex = -1;
      list.forEach((o, index) => {
        if (o.arrival < low || o.arrival > high) return;
        if (bestIndex === -1 || o.price < list[bestIndex].price) bestIndex = index;
      });
      if (bestIndex === -1) return;
      picks.push(bestIndex);
    }
    if (picks.length !== lists.length) return;
    const arrivals = picks.map((index, who) => lists[who][index].arrival);
    combos.push({
      picks,
      total: picks.reduce((sum, index, who) => sum + lists[who][index].price, 0),
      spreadHours: (Math.max(...arrivals) - Math.min(...arrivals)) / 60,
    });
  });
  if (!combos.length) return { cheapest: null, best: null };
  const cheapest = combos.reduce((a, b) => (b.total < a.total || (b.total === a.total && b.spreadHours < a.spreadHours) ? b : a));
  const cost = (c) => c.total + c.spreadHours * GROUP_HOUR_COST;
  const best = combos.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return { cheapest, best };
}
