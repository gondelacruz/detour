import { useEffect, useState } from 'react';
import { itineraryDocument } from './api';
import { fromDoc, NOT_A_SPOT } from './schedule';
import { SavedPlace, Trip, uid, updateTrip } from './trips';

// A trip with a place starts full: Detour plans the days from its city guides, fills Places with the spots in that plan and the
// guide's other ideas, and writes the board's first line. Each is done once; the group can change or clear any of it after.

/** The places a trip starts with: every spot in the plan, then the guide's other ideas, then its highlights. */
export function seedPlaces(t: Trip): SavedPlace[] {
  const now = new Date().toISOString();
  const out: SavedPlace[] = [];
  const seen = new Set((t.places || []).map((p) => p.name.toLowerCase()));
  const add = (p: Omit<SavedPlace, 'id' | 'source' | 'addedAt'>) => {
    const k = p.name.trim().toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ ...p, id: uid(), source: 'guide', addedAt: now });
  };
  for (const d of t.schedule?.days || []) for (const i of d.items) if (!NOT_A_SPOT.has(i.kind)) add({ name: i.name, stop: d.stop, area: i.area, kind: i.kind, note: i.note });
  for (const [stop, list] of Object.entries(t.schedule?.pool || {})) list.slice(0, 5).forEach((p) => add({ name: p.name, stop, area: p.area, kind: p.kind, note: p.note }));
  (t.highlights || []).forEach((h) => add({ name: h, stop: t.plan?.stops.length === 1 ? t.plan.stops[0].name : undefined }));
  return out.slice(0, 30);
}

/** The board's quote, until the group writes their own. */
export function firstLine(t: Trip): string {
  const h = (t.highlights || []).slice(0, 3);
  const place = t.destination?.name || t.title;
  if (h.length >= 3) return `${h[0]}, ${h[1]} and ${h[2]}. ${place}, here we come.`;
  if (h.length) return `${h.join(' and ')}, and everything in between. ${place}, here we come.`;
  return `${place}, here we come.`;
}

/** Fills the empty note blocks of the board with its first line. */
const withLine = (t: Trip): Trip => ({ ...t, board: { ...t.board, blocks: t.board.blocks.map((b) => (b.type === 'note' && !b.text ? { ...b, text: firstLine(t) } : b)) } });

const running = new Set<string>();

/** Plans the days and fills the places of a trip that has a place but no plan yet. Returns true while it works. */
export function useAutoFill(trip?: Trip): boolean {
  const [busy, setBusy] = useState(false);
  const needsPlan = !!trip && !trip.deleted && !!trip.destination && !!trip.plan?.stops.length && !trip.schedule && !trip.auto?.schedule;
  const needsPlaces = !!trip && !!trip.destination && !trip.auto?.places && !(trip.places || []).length && (!!trip.schedule || !!trip.auto?.schedule);
  const needsLine = !!trip?.destination && trip.board.blocks.some((b) => b.type === 'note' && !b.text) && !trip.auto?.places;
  useEffect(() => {
    if (!trip) return;
    if (needsPlaces) updateTrip(trip.id, (t) => withLine({ ...t, places: [...seedPlaces(t), ...(t.places || [])], auto: { ...t.auto, places: true } }));
    if (!needsPlan || running.has(trip.id)) return;
    running.add(trip.id);
    setBusy(true);
    itineraryDocument({ trip_id: trip.id, title: trip.title, stops: trip.plan!.stops.map((s) => ({ name: s.name, nights: s.nights })), depart: trip.dates?.start, people: trip.people.length })
      .then((doc) => updateTrip(trip.id, (t) => {
        const next: Trip = { ...t, schedule: t.schedule || fromDoc(doc), auto: { ...t.auto, schedule: true } };
        return (t.places || []).length || t.auto?.places ? next : withLine({ ...next, places: seedPlaces(next), auto: { ...next.auto, places: true } });
      }))
      // No guide for it (or no connection): the places still start with the highlights, and the Schedule tab can try again
      .catch(() => updateTrip(trip.id, (t) => withLine({ ...t, auto: { ...t.auto, schedule: true, places: true }, places: (t.places || []).length ? t.places : seedPlaces(t) })))
      .finally(() => { running.delete(trip.id); setBusy(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id, needsPlan, needsPlaces, needsLine]);
  return busy;
}
