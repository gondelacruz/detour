import { useEffect, useState } from 'react';
import { apiGet, searchPlaces } from './api';

// Where a spot is (a museum, a viewpoint), looked up near its city by the server (/api/geocode, which asks OpenStreetMap at most
// once a second for the whole site and keeps the answers). Kept in this browser too, so a map is looked up once.

type Point = { lat: number; lon: number } | null;
const KEY = 'detour.v2.geo';
let saved: Record<string, Point> = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { saved = {}; }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* full: fine, it is a cache */ } };
const keyOf = (name: string, near: { lat: number; lon: number }) => `${name.toLowerCase()}|${near.lat.toFixed(2)},${near.lon.toFixed(2)}`;

let queue: Promise<unknown> = Promise.resolve();
function lookup(name: string, near: { lat: number; lon: number }): Promise<Point> {
  const k = keyOf(name, near);
  if (k in saved) return Promise.resolve(saved[k]);
  // One at a time: the server answers in turn anyway
  const next = queue.then(async () => {
    if (k in saved) return saved[k];
    const got = await apiGet<{ found: boolean; lat?: number; lon?: number }>('geocode', { q: name, lat: near.lat, lon: near.lon });
    saved[k] = got.found && got.lat != null && got.lon != null ? { lat: got.lat, lon: got.lon } : null;
    keep();
    return saved[k];
  });
  queue = next.catch(() => null);
  return next;
}

type Near = { lat: number; lon: number };

/** Where each name is, near a point; filled in as the answers come. A name not found stays off the map. */
export function useGeocoded(names: string[], near?: Near): Record<string, Point> {
  return useSpotsAt(near ? names.map((name) => ({ name, near })) : []);
}

/** The same, each name near its own point (a spot near the city of its day). */
export function useSpotsAt(list: { name: string; near: Near }[]): Record<string, Point> {
  const [found, setFound] = useState<Record<string, Point>>(() => Object.fromEntries(list.filter((q) => keyOf(q.name, q.near) in saved).map((q) => [q.name, saved[keyOf(q.name, q.near)]])));
  const sig = list.map((q) => keyOf(q.name, q.near)).join('|');
  useEffect(() => {
    let live = true;
    (async () => {
      for (const q of list) {
        try {
          const p = await lookup(q.name, q.near);
          if (!live) return;
          setFound((now) => (now[q.name] === p ? now : { ...now, [q.name]: p }));
        } catch { return; /* the server is busy or rate-limited: try again next time */ }
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return found;
}

// ---- Cities and countries anywhere (home cities, places in the running) ----

const cities = new Map<string, Promise<Point>>();
/** Where a city or country is, from the server's list of places. */
export function whereIs(name: string): Promise<Point> {
  if (!cities.has(name)) cities.set(name, searchPlaces(name).then((r) => (r[0] ? { lat: r[0].lat, lon: r[0].lon } : null)).catch(() => null));
  return cities.get(name)!;
}

/** Where each named city or country is, filled in as the answers come. */
export function useWhereIs(names: string[]): Record<string, Point> {
  const [found, setFound] = useState<Record<string, Point>>({});
  useEffect(() => {
    let live = true;
    names.forEach((n) => whereIs(n).then((p) => live && setFound((now) => ({ ...now, [n]: p }))));
    return () => { live = false; };
  }, [names.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return found;
}
