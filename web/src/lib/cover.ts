import { Trip } from './trips';
import { themeOf } from './pictures';

// The pictures at the top of a trip. The group's own pick when there is one; else the place, then what there is to do there; and
// for a trip that is still a feeling ("Somewhere by the beach"), a plain picture of that feeling.
//
// Photos of the group's own stay on the device they were added from: the account keeps 1.5 MB for all of someone's trips, too
// little for photos. They are shrunk to 1280px and kept here by id.

const KEY = 'detour.v2.photos';
let photos: Record<string, string> = {};
try { photos = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { photos = {}; }

/** A picture's address: a web address as it is, an own photo from this device (or nothing on another device). */
export const srcOf = (entry: string): string | null => (entry.startsWith('local:') ? photos[entry.slice(6)] || null : entry);

/** Keeps a photo the person chose on this device; its entry for `cover`, or null when the device has no room left. */
export async function keepPhoto(file: File): Promise<string | null> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.8);
  const id = Math.random().toString(36).slice(2, 10);
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...photos, [id]: url }));
    photos = { ...photos, [id]: url };
    return `local:${id}`;
  } catch {
    return null;
  }
}

/** The trip's own picked pictures that this device can show. */
export const pickedOf = (t: Trip): string[] => (t.cover || []).map(srcOf).filter(Boolean) as string[];

/** A trip still looking for its place: the feeling it is after, as a Wikipedia page with a picture of just that. */
export const feelingOf = (t: Trip): string | null => (t.destination ? null : themeOf([t.title, ...(t.vibe?.feelings || []), ...(t.vibe?.regions || [])].join(' ')));

/** What the pictures at the top of the trip are of, when the group has not picked any. */
export function coverNames(t: Trip): string[] {
  const feeling = feelingOf(t);
  const place = t.destination?.name || feeling || t.vibe?.saved?.[0] || t.vibe?.ideas?.[0]?.place || t.title;
  return [...new Set([place, ...(t.highlights || []), ...(t.places || []).map((p) => p.name)])].slice(0, 7);
}
