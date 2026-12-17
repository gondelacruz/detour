import { sortItems } from './schedule';
import { Day, StopPlan } from './trips';

/* Helpers for changes the AI makes to a trip (trip/TripAi.tsx). */

/** The trip's places from its days, as the first app does: each run of days in one place, its nights the days in it (the last place
    one less), with the trip's nights kept */
export function stopsFromDays(before: StopPlan[], days: Day[]): StopPlan[] {
  const runs: { stop: string; n: number }[] = [];
  for (const d of days) { const last = runs[runs.length - 1]; if (last && last.stop === d.stop) last.n++; else runs.push({ stop: d.stop, n: 1 }); }
  const total = before.reduce((n, s) => n + (s.nights || 0), 0);
  const stops = runs.map((r, k) => ({ ...(before.find((s) => s.name === r.stop) || { name: r.stop }), nights: k === runs.length - 1 ? r.n - 1 : r.n }));
  let diff = total - stops.reduce((n, s) => n + s.nights, 0);
  for (let k = stops.length - 1; k >= 0 && diff !== 0; k--) { const c = diff > 0 ? diff : Math.max(diff, -stops[k].nights); stops[k].nights += c; diff -= c; }
  return stops;
}


const MINOR = new Set(['food', 'free', 'travel', 'note', 'flight', 'relax']);
const shortName = (n: string) => n.split(/\s[(–-]\s?|,\s|\s\(/)[0].trim();

/** A day's title from what is in it: its main sights ("Prado and Retiro"), the place when the day moved there ("Toledo: Cathedral"),
    or a free day. */
export function titleFor(d: Day, moved = false): string {
  const main = sortItems(d.items).filter((it) => !MINOR.has(it.kind)).map((it) => shortName(it.name)).filter(Boolean);
  const two = main.length > 1 && `${main[0]} and ${main[1]}`.length <= 42 ? `${main[0]} and ${main[1]}` : main[0];
  if (!d.items.length) return `Free day in ${d.stop}`;
  if (!two) return moved ? d.stop : `${d.stop} at your pace`;
  return moved ? `${d.stop}: ${two}` : two;
}

/** After the AI changed the days: every day whose plans or place changed gets a title that fits, unless the AI gave it one itself. */
export function retitle(before: Day[], after: Day[]): Day[] {
  const key = (d?: Day) => (d ? `${d.stop}|${d.items.map((it) => `${it.id}:${it.name}`).sort().join(',')}` : '');
  return after.map((d, i) => {
    const was = before[i];
    if (was && key(was) === key(d)) return d;
    if (was && was.title !== d.title) return d;          // renamed in this turn
    return { ...d, title: titleFor(d, !!was && was.stop !== d.stop) };
  });
}
