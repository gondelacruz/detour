import type { HeldVisa } from './visas';
import { apiDelete, apiGet, apiPost, apiPut, ApiError, getMe } from './api';
import { allTrips, putTrip, SharedMeta, ShareMember, subscribeTrips, Trip, uid } from './trips';

/* Trips planned together. A shared trip is kept on the server (server/shared.py) with the people who may edit it; everyone keeps
   their own copy on their devices, and changes go both ways: each change here is sent (the server merges it with what the others
   changed since, field by field), and the server's copy is asked for every little while and whenever the app comes back.
   On the server the trip has no "me": each person on it carries the account they are (`user`), and each phone marks its own. */

export interface ShareInfo { id: string; version: number; role: 'owner' | 'editor'; invite: string; members: ShareMember[];
  activity: { who: string; text: string; at: string }[]; changed?: boolean; doc?: Doc }
export interface InvitePreview { title: string; stops: string[]; depart?: string; owner: string; people: number; app?: string }
type Doc = Record<string, unknown> & { id: string; people: Trip['people']; updatedAt?: string };

const PULL_EVERY = 15000;
const PUSH_AFTER = 1200;
let myId: number | null = null;
let myName = '';
let started = false;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const busy = new Set<string>();

// ---- the shared copy and this phone's copy ----

/** The trip as it is kept on the server: without what is only this person's, and with "me" as their account */
export function toDoc(t: Trip, me: number | null): Doc {
  const { shared: _s, rank: _r, pinned: _p, deleted: _d, ...rest } = t;
  // "You" is only what your own phone calls you: the others see your account's name
  const people = t.people.map((p) => { const { me: isMe, ...r } = p; return isMe && me != null ? { ...r, user: me, ...(r.name === 'You' && myName ? { name: myName } : {}) } : r; });
  return { ...rest, people, app: 'trip' } as unknown as Doc;
}

/** This phone's copy from the server's: "me" is whoever is this account, and what is only this person's is kept */
export function fromDoc(doc: Doc, local: Trip | undefined, me: number | null, meta: SharedMeta): Trip {
  const { app: _a, ...rest } = doc;
  const people = (doc.people || []).map((p) => { const { me: _m, ...r } = p; return me != null && p.user === me ? { ...r, me: true } : r; });
  const t = { ...rest, people } as unknown as Trip;
  return { ...t, ...(local?.rank != null ? { rank: local.rank } : {}), ...(local?.pinned ? { pinned: local.pinned } : {}),
    shared: { ...meta, hash: fingerprint(toDoc(t, me)) } };
}

/** A short fingerprint of a document, to tell whether this copy has changes the server has not had */
export function fingerprint(doc: unknown): string {
  const s = JSON.stringify(doc);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}:${h.toString(36)}`;
}

const metaOf = (info: ShareInfo, hash?: string): SharedMeta => ({ id: info.id, version: info.version, role: info.role, invite: info.invite,
  members: info.members, activity: info.activity?.slice(0, 8), ...(hash ? { hash } : {}) });
const pending = (t: Trip) => !!t.shared && fingerprint(toDoc(t, myId)) !== t.shared.hash;
const find = (id: string) => allTrips().find((t) => t.id === id);

async function whoAmI() {
  const me = await getMe();
  myId = me.user.id;
  myName = me.user.name || '';
}

// ---- sending and asking ----

async function push(tripId: string) {
  const t = find(tripId);
  if (!t?.shared || busy.has(tripId) || !pending(t)) return;
  busy.add(tripId);
  const sent = toDoc(t, myId);
  const sentPrint = fingerprint(sent);
  try {
    const r = await apiPut<{ version: number; doc: Doc; merged: boolean }>(`shared/${t.shared.id}`, { doc: sent, base_version: t.shared.version });
    const now = find(tripId);
    if (!now?.shared) return;
    if (fingerprint(toDoc(now, myId)) === sentPrint) {
      // Nothing changed here meanwhile: this copy becomes the server's (with the others' changes merged in)
      putTrip(fromDoc(r.doc, now, myId, { ...now.shared, version: r.version }));
    } else {
      // Changed again while sending: keep the version the change started from, so the server merges the next send against it
      schedule(tripId);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) schedule(tripId, 1000);
    else if (err instanceof ApiError && (err.status === 404 || err.status === 403)) unshareHere(tripId);
  } finally {
    busy.delete(tripId);
  }
}

async function pull(tripId: string) {
  const t = find(tripId);
  if (!t?.shared || busy.has(tripId)) return;
  if (pending(t)) { await push(tripId); return; }
  busy.add(tripId);
  try {
    const info = await apiGet<ShareInfo>(`shared/${t.shared.id}`, { since: t.shared.version });
    const now = find(tripId);
    if (!now?.shared) return;
    if (info.changed && info.doc && !pending(now)) putTrip(fromDoc(info.doc, now, myId, metaOf(info)));
    else if (JSON.stringify(metaOf(info, now.shared.hash)) !== JSON.stringify({ ...now.shared, version: info.version })) {
      putTrip({ ...now, shared: { ...metaOf(info, now.shared.hash), version: now.shared.version } });
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) unshareHere(tripId);
  } finally {
    busy.delete(tripId);
  }
}

function schedule(tripId: string, wait = PUSH_AFTER) {
  clearTimeout(timers.get(tripId));
  timers.set(tripId, setTimeout(() => { push(tripId); }, wait));
}

/** No longer shared (stopped, or this person was taken off): the copy here stays, as their own */
function unshareHere(tripId: string) {
  const t = find(tripId);
  if (t?.shared) { const { shared: _s, ...own } = t; putTrip(own as Trip); }
}

export function pullAll() {
  allTrips().filter((t) => t.shared && !t.deleted).forEach((t) => { pull(t.id); });
}

/** Starts keeping shared trips in step: once the person is known to be signed in */
export async function startSharing() {
  try { await whoAmI(); } catch { return; }
  if (started) { pullAll(); return; }
  started = true;
  subscribeTrips(() => { allTrips().forEach((t) => { if (t.shared && !t.deleted && pending(t) && !busy.has(t.id)) schedule(t.id); }); });
  pullAll();
  setInterval(() => { if (document.visibilityState === 'visible') pullAll(); }, PULL_EVERY);
}

// ---- starting, joining and leaving ----

export const inviteLink = (invite: string) => `${location.origin}/join/${invite}`;

/** Shares one of your trips: it goes to the server, and the answer has the invitation */
export async function shareTrip(t: Trip): Promise<Trip> {
  await whoAmI();
  const doc = toDoc(t, myId);
  const info = await apiPost<ShareInfo>('shared', { doc });
  const next = { ...t, shared: { ...metaOf(info), hash: fingerprint(doc) } };
  putTrip(next);
  return next;
}

export const invitePreview = (invite: string) => apiGet<InvitePreview>(`shared/invite/${encodeURIComponent(invite)}`);

/** Joins a trip from its invitation: it is added to your trips, with you on it */
export async function joinTrip(invite: string, me: { name: string; from?: string; passports?: string[]; visas?: HeldVisa[] }): Promise<Trip> {
  await whoAmI();
  const info = await apiPost<ShareInfo>(`shared/invite/${encodeURIComponent(invite)}`, {});
  if (!info.doc) throw new Error('The trip did not come.');
  const local = allTrips().find((t) => t.id === info.doc!.id);
  let t = fromDoc(info.doc, local, myId, metaOf(info));
  if (!t.people.some((p) => p.me)) {
    // You on the trip: the person already added by your name (and no account yet) becomes you; else you are added. The others
    // see it on their next look.
    const first = (n: string) => n.trim().split(/\s+/)[0].toLowerCase();
    const yours = t.people.find((p) => p.user == null && !!me.name && me.name !== 'You' && first(p.name) === first(me.name));
    const people = yours
      ? t.people.map((p) => (p === yours ? { ...p, me: true, from: p.from || me.from, passports: p.passports?.length ? p.passports : me.passports?.length ? me.passports : undefined } : p))
      : [...t.people, { id: uid(), name: me.name, from: me.from, passports: me.passports?.length ? me.passports : undefined, visas: me.visas?.length ? me.visas : undefined, me: true }];
    t = { ...t, people, updatedAt: new Date().toISOString() };
  }
  putTrip({ ...t, deleted: undefined });
  if (pending(t)) schedule(t.id, 200);
  started || startSharing();
  return t;
}

export async function newInvite(t: Trip) {
  if (!t.shared) return;
  const r = await apiPost<{ invite: string }>(`shared/${t.shared.id}/invite`, {});
  const now = find(t.id);
  if (now?.shared) putTrip({ ...now, shared: { ...now.shared, invite: r.invite } });
}

export async function leaveTrip(t: Trip) {
  if (!t.shared) return;
  await apiPost(`shared/${t.shared.id}/leave`, {});
  unshareHere(t.id);
}

export async function stopSharing(t: Trip) {
  if (!t.shared) return;
  await apiDelete(`shared/${t.shared.id}`);
  unshareHere(t.id);
}

export async function removeMember(t: Trip, userId: number) {
  if (!t.shared) return;
  await apiDelete(`shared/${t.shared.id}/members/${userId}`);
  await pull(t.id);
}
