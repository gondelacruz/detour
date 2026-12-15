import { useSyncExternalStore } from 'react';

// Which day the Schedule page has open, by trip, so the map at the top of the trip shows that day's spots (null: all the days).

const days = new Map<string, number | null>();
const listeners = new Set<() => void>();

export function setOpenDay(tripId: string, day: number | null) {
  if (days.get(tripId) === day) return;
  days.set(tripId, day);
  listeners.forEach((l) => l());
}

export function useOpenDay(tripId: string): number | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => days.get(tripId) ?? null);
}
