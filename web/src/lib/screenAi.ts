import { apiPost } from './api';
import { todayIso } from './dates';
import { Trip, updateTrip } from './trips';

/* The AI on every screen, as the first app's helper: what is typed in the AI bar goes to /api/screen/ask with what the screen shows
   and what it can do, and the answer comes back over the bar: a few words, and the changes it made (with an undo). Each screen says
   what it is (`ScreenSpec`) with useScreenAi (components/AiBar.tsx); the newest screen to say so is the one asked about. */

export interface ScreenAction {
  /** what it does, for the model */
  does: string;
  /** its arguments, in words, for the model ("{id, title}") */
  args?: string;
  /** runs it; a string back is a problem to tell the person (an id that is not there, say) */
  run: (args: Record<string, unknown>) => string | void | Promise<string | void>;
}
export interface ScreenSpec {
  screen: string;
  about: string;
  placeholder?: string;
  state: () => unknown;
  actions: Record<string, ScreenAction>;
  /** before anything is changed: gives back a way to put it all back */
  snapshot?: () => () => void;
  /** after a turn changed something: anything that should follow from the changes (a trip's day titles) */
  after?: () => void;
}
export interface HelperTurn { role: 'user' | 'assistant'; text: string; at: number }

export const screenAsk = (body: { screen: string; about: string; state: unknown; actions: { name: string; does: string; args: string }[]; history: { role: string; text: string }[]; text: string; today: string }) =>
  apiPost<{ say: string; actions: { name: string; args: Record<string, unknown> }[] }>('screen/ask', body, 70000);

// ---- small checks for an action's arguments ----
export const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : NaN);
export const isoDay = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : '');

/** The person's trips in a few words, for every screen: so "open my Lisbon trip" works anywhere */
export const tripsBrief = (trips: Trip[]) => trips.filter((t) => !t.deleted).slice(0, 30).map((t) => ({
  id: t.id, title: t.title, where: t.destination?.name, dates: t.dates ? `${t.dates.start} to ${t.dates.end}` : undefined, idea: !!t.explore || undefined,
}));

export const today = () => todayIso();

/** Words that mean a whole new trip: straight to the full-screen planner, without asking the screen first */
export const NEW_TRIP_WORDS = /\b(plan (me )?(a|an|my) (new )?(trip|holiday|vacation|getaway)|new trip|another trip)\b/i;

/** A way back for changes to any of these trips */
export const snapshotTrips = (trips: Trip[]) => () => { for (const t of trips) updateTrip(t.id, () => ({ ...t, updatedAt: new Date().toISOString() })); };
