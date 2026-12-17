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

