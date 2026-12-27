import { useNavigate } from 'react-router-dom';
import { dropTodo, tickTodo, todosOf } from '../lib/todos';
import { useScreenAi } from '../components/AiBar';
import { dateOfDay, SLOTS, slotOf, sortItems } from '../lib/schedule';
import { isoDay, num, ScreenAction, ScreenSpec, str } from '../lib/screenAi';
import { retitle, stopsFromDays } from '../lib/tripAi';
import { Block, Booking, BookingKind, Day, DayItem, PartOfDay, Trip, uid, updateTrip } from '../lib/trips';

/* The AI on a trip's pages: it sees the whole trip (its days and what is in them, its places, bookings, money and people) and can
   change any of it: "take out the touristy things, it's Christmas at home", "26 to 30 I'm in Galicia", "add dinner near the hotel on
   Friday", "Ana paid €40 for the taxi". Every change can be undone from the answer's bubble. */

const TABS: Record<string, string> = {
  '': 'the vision board (pictures, notes and highlights of the trip)', schedule: 'the schedule: the days of the trip and what is planned in each',
  board: 'the Vision board: every place saved for the trip (shared links, typed in, from Explore), each to put on a day', todo: 'the to do list: what is left to organise (dates, flights, stays, visas, tickets, places to fit in)', bookings: 'the bookings: flights, stays, trains and other tickets',
  expenses: 'the money: what each person paid and the budget',
};
const WHENS: PartOfDay[] = [...SLOTS, 'All day'];
const KINDS = ['sight', 'museum', 'walk', 'view', 'market', 'food', 'trip', 'relax', 'travel', 'free', 'note'];
const partOf = (v: unknown): PartOfDay | null => {
  const s = str(v).toLowerCase();
  if (s === 'evening') return 'Night';
  if (s === 'late afternoon') return 'Afternoon';
  return WHENS.find((w) => w.toLowerCase() === s) || null;
};
const time = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()) ? v.trim() : undefined);

/** What the trip page shows, for the AI: compact, with the real ids */
function tripState(t: Trip, tab: string, extra?: unknown) {
  const days = t.schedule?.days || [];
  return {
    tab: tab || 'vision',
    trip: { title: t.title, where: t.destination ? `${t.destination.name}${t.destination.kind === 'city' && t.destination.country ? `, ${t.destination.country}` : ''}` : 'not picked yet',
      dates: t.dates ? `${t.dates.start} to ${t.dates.end}` : 'no dates yet', stops: t.plan?.stops.map((s) => `${s.name} (${s.nights} nights)`) },
    people: t.people.map((p) => ({ id: p.id, name: p.name, from: p.from, me: p.me || undefined })),
    days: days.map((d, i) => ({
      day: i + 1, date: dateOfDay(t, i), place: d.stop, title: d.title,
      items: sortItems(d.items).map((it) => ({ id: it.id, slot: slotOf(it), time: it.time, name: it.name, kind: it.kind, area: it.area || undefined })),
    })),
    places: (t.places || []).slice(0, 40).map((p) => ({ id: p.id, name: p.name, area: p.area, city: p.stop, kind: p.kind, ticked: p.done || undefined })),
    to_do: todosOf(t).map((v) => ({ key: v.key, text: v.text, done: v.done || undefined })),
    budget_per_day: t.money?.daily,
    bookings: (t.bookings || []).map((b) => ({ id: b.id, kind: b.kind, title: b.title, date: b.date, until: b.until, from: b.from, to: b.to })),
    expenses: (t.expenses || []).slice(-40).map((e) => ({ id: e.id, what: e.what, amount: e.amount, paid_by: e.paidBy, date: e.date })),
    ...(extra ? { looking_at: extra } : {}),
  };
}

/** The trip's screen for the AI: its state and everything it can change. `extra` is what is open on top (an activity's page). */
export function tripSpec(trip: Trip, tab: string, navigate: (to: string) => void, extra?: { state: unknown; actions?: Record<string, ScreenAction> }): ScreenSpec {
  const id = trip.id;
  const change = (fn: (t: Trip) => Trip) => updateTrip(id, fn);
  const setDays = (fn: (days: Day[], t: Trip) => Day[]) => change((t) => (t.schedule ? { ...t, schedule: { ...t.schedule, days: fn(t.schedule.days.map((d) => ({ ...d, items: [...d.items] })), t) } } : t));
  const dayAt = (v: unknown, t: Trip) => { const n = num(v); return Number.isInteger(n) && n >= 1 && n <= (t.schedule?.days.length || 0) ? n - 1 : -1; };
  const actions: Record<string, ScreenAction> = {
    open_tab: { does: 'Shows a tab of this trip.', args: '{tab: "board", "todo", "schedule", "bookings" or "expenses"}',
      run: (a) => { const tb = str(a.tab) === 'places' ? 'board' : str(a.tab); navigate(`/trip/${id}${tb === 'vision' || !TABS[tb] ? '' : `/${tb}`}`); } },
    rename_trip: { does: 'Renames the trip.', args: '{title}', run: (a) => { const v = str(a.title, 80); if (v) change((t) => ({ ...t, title: v })); } },
    set_dates: { does: 'Sets the trip\'s dates (the schedule then has to follow).', args: '{start: "YYYY-MM-DD", end: "YYYY-MM-DD"}',
      run: (a) => { const s = isoDay(a.start), e = isoDay(a.end); if (!s || !e || e < s) return 'Those dates do not work.'; change((t) => ({ ...t, dates: { start: s, end: e, flexible: false } })); } },
    add_person: { does: 'Adds someone to the trip.', args: '{name, from?: their home city}',
      run: (a) => { const n = str(a.name, 40); if (n) change((t) => ({ ...t, people: [...t.people, { id: uid(), name: n, from: str(a.from, 60) || undefined }] })); } },
    remove_person: { does: 'Takes someone off the trip.', args: '{id}', run: (a) => change((t) => ({ ...t, people: t.people.filter((p) => p.id !== a.id || p.me) })) },
    // ---- the days ----
    add_item: { does: 'Adds something to a day: a place to see, a meal, a walk, free time.', args: `{day: number from 1, slot: ${WHENS.join(', ')}, name, kind: ${KINDS.join(', ')}, area?, note?: one short sentence, time?: "HH:MM", hours?}`,
      run: (a) => {
        const name = str(a.name, 80);
        if (!name) return 'That needs a name.';
        let bad = '';
        setDays((days, t) => {
          const i = dayAt(a.day, t);
          if (i < 0) { bad = `There is no day ${a.day}.`; return days; }
          const kind = KINDS.includes(str(a.kind)) ? str(a.kind) : 'sight';
          const item: DayItem = { id: uid(), when: partOf(a.slot) || (kind === 'food' ? 'Dinner' : 'Afternoon'), kind, name,
            ...(str(a.area, 60) ? { area: str(a.area, 60) } : {}), ...(str(a.note, 240) ? { note: str(a.note, 240) } : {}), ...(time(a.time) ? { time: time(a.time) } : {}),
            ...(num(a.hours) > 0 ? { hours: Math.min(12, num(a.hours)) } : {}) };
          days[i].items.push(item);
          return days;
        });
        return bad || undefined;
      } },
    remove_item: { does: 'Takes something out of the days.', args: '{id}',
      run: (a) => {
        let found = false;
        setDays((days) => days.map((d) => ({ ...d, items: d.items.filter((it) => { if (it.id === a.id) { found = true; return false; } return true; }) })));
        return found ? undefined : 'Something to remove was not there.';
      } },
    move_item: { does: 'Moves something to another day and/or part of the day, or gives it a time.', args: `{id, day?: number from 1, slot?: ${WHENS.join(', ')}, time?: "HH:MM"}`,
      run: (a) => {
        let bad = 'Something to move was not there.';
        setDays((days, t) => {
          const from = days.findIndex((d) => d.items.some((it) => it.id === a.id));
          if (from < 0) return days;
          const to = a.day == null ? from : dayAt(a.day, t);
          if (to < 0) { bad = `There is no day ${a.day}.`; return days; }
          const it = days[from].items.find((x) => x.id === a.id)!;
          const when = partOf(a.slot);
          const moved: DayItem = { ...it, ...(when ? { when } : {}), ...(a.time !== undefined ? { time: time(a.time) } : {}) };
          days[from].items = days[from].items.filter((x) => x.id !== a.id);
          days[to].items.push(moved);
          bad = '';
          return days;
        });
        return bad || undefined;
      } },
    edit_item: { does: 'Changes the name, note or area of something in the days.', args: '{id, name?, note?, area?}',
      run: (a) => setDays((days) => days.map((d) => ({ ...d, items: d.items.map((it) => (it.id === a.id ? { ...it, ...(str(a.name, 80) ? { name: str(a.name, 80) } : {}), ...(a.note !== undefined ? { note: str(a.note, 240) || undefined } : {}), ...(a.area !== undefined ? { area: str(a.area, 60) || undefined } : {}) } : it)) }))) },
    rename_day: { does: 'Gives a day a new title.', args: '{day: number from 1, title}',
      run: (a) => { const v = str(a.title, 80); if (v) setDays((days, t) => { const i = dayAt(a.day, t); if (i >= 0) days[i] = { ...days[i], title: v }; return days; }); } },
    set_days_place: { does: 'Spends some days of the trip in another place (a road trip, a few nights somewhere else, going home): those days move there; then fill them with add_item.', args: '{from: day number, to: day number, place}',
      run: (a) => {
        const place = str(a.place, 60);
        if (!place) return 'That needs a place.';
        let bad = '';
        change((t) => {
          if (!t.schedule) return t;
          const f = dayAt(a.from, t), l = dayAt(a.to ?? a.from, t);
          if (f < 0 || l < f) { bad = 'Those days are not in the trip.'; return t; }
          const days = t.schedule.days.map((d, i) => (i >= f && i <= l ? { ...d, stop: place } : d));
          return { ...t, schedule: { ...t.schedule, days }, ...(t.plan ? { plan: { ...t.plan, stops: stopsFromDays(t.plan.stops, days) } } : {}) };
        });
        return bad || undefined;
      } },
    // ---- places, bookings, money, board ----
    save_place: { does: 'Saves a place to the trip\'s Places list (to put on a day later).', args: '{name, area?, kind?, note?}',
      run: (a) => { const n = str(a.name, 80); if (n) change((t) => ({ ...t, places: [...(t.places || []), { id: uid(), name: n, area: str(a.area, 60) || undefined, kind: str(a.kind, 20) || undefined, note: str(a.note, 240) || undefined, source: 'typed', addedAt: new Date().toISOString() }] })); } },
    tick_place: { does: 'Ticks a place on the Places list off (been there, sorted), or back on.', args: '{id, ticked: true or false}',
      run: (a) => change((t) => ({ ...t, places: (t.places || []).map((p) => (p.id === a.id ? { ...p, done: a.ticked !== false } : p)) })) },
    add_todo: { does: 'Adds a to do to the trip\'s to do list.', args: '{text}',
      run: (a) => { const text = str(a.text, 140); if (text) change((t) => ({ ...t, todos: [...(t.todos || []), { id: uid(), text, at: new Date().toISOString() }] })); } },
    tick_todo: { does: 'Ticks a to do off, or back on, by its key from to_do.', args: '{key}',
      run: (a) => { const v = todosOf(trip).find((x) => x.key === str(a.key)); if (!v) return 'That to do is not on the list.'; change((t) => tickTodo(t, v)); } },
    remove_todo: { does: 'Takes a to do off the list, by its key.', args: '{key}',
      run: (a) => { const v = todosOf(trip).find((x) => x.key === str(a.key)); if (!v) return 'That to do is not on the list.'; change((t) => dropTodo(t, v)); } },
    remove_place: { does: 'Takes a place off the Vision board.', args: '{id}', run: (a) => change((t) => ({ ...t, places: (t.places || []).filter((p) => p.id !== a.id) })) },
    add_booking: { does: 'Records something booked: a stay, a train, a bus, a boat, a car or anything else (a flight is added with its number on the Bookings tab).', args: '{kind: stay, train, bus, boat, car or other, title, date?: "YYYY-MM-DD", until?: "YYYY-MM-DD", time?: "HH:MM", from?, to?, code?, price?: euros}',
      run: (a) => {
        const kind = (['stay', 'train', 'bus', 'boat', 'car', 'other'].includes(str(a.kind)) ? str(a.kind) : 'other') as BookingKind;
        const b: Booking = { id: uid(), kind, title: str(a.title, 80) || kind, date: isoDay(a.date) || undefined, until: isoDay(a.until) || undefined, time: time(a.time),
          from: str(a.from, 60) || undefined, to: str(a.to, 60) || undefined, code: str(a.code, 30) || undefined, price: num(a.price) > 0 ? num(a.price) : undefined };
        change((t) => ({ ...t, bookings: [...(t.bookings || []), b] }));
      } },
    remove_booking: { does: 'Deletes a booking from the trip.', args: '{id}', run: (a) => change((t) => ({ ...t, bookings: (t.bookings || []).filter((b) => b.id !== a.id) })) },
    add_expense: { does: 'Records money spent: who paid, how much, split between whom (everyone when not said).', args: '{what, amount: euros, paid_by: person id, split?: [person ids], date?: "YYYY-MM-DD", category?: food, stay, transport, fun or other}',
      run: (a) => {
        const amount = num(a.amount);
        if (!(amount > 0)) return 'That needs an amount.';
        change((t) => {
          const ids = t.people.map((p) => p.id);
          const paidBy = ids.includes(str(a.paid_by)) ? str(a.paid_by) : (t.people.find((p) => p.me) || t.people[0])?.id || 'me';
          const split = Array.isArray(a.split) ? (a.split as unknown[]).map((x) => str(x)).filter((x) => ids.includes(x)) : [];
          return { ...t, expenses: [...(t.expenses || []), { id: uid(), what: str(a.what, 80) || 'Expense', amount, paidBy, split: split.length ? split : ids, date: isoDay(a.date) || new Date().toISOString().slice(0, 10), category: str(a.category, 20) || 'other' }] };
        });
      } },
    remove_expense: { does: 'Deletes an expense.', args: '{id}', run: (a) => change((t) => ({ ...t, expenses: (t.expenses || []).filter((e) => e.id !== a.id) })) },
    add_note: { does: 'Puts a note on the trip\'s vision board.', args: '{text}',
      run: (a) => { const text = str(a.text, 400); if (text) change((t) => ({ ...t, board: { ...t.board, blocks: [...t.board.blocks, { id: uid(), type: 'note', size: 'half', text } as Block] } })); } },
    ...(extra?.actions || {}),
  };
  const days = trip.schedule?.days.length || 0;
  return {
    screen: `trip/${tab || 'vision'}`,
    about: `A trip in Detour, on ${TABS[tab] ?? TABS['']}. ${days ? `Its schedule has ${days} days; "day" numbers count from 1 and each has its date.` : 'Its days are not planned yet.'} The person can ask anything about the trip and have any of it changed. Whenever you change what is planned on a day (add, take out or move something, or move the day to another place), ALWAYS also call rename_day for every day changed, with a short title (2 to 5 words) that fits its new plans.`,
    placeholder: 'Ask or change anything on this trip…',
    state: () => tripState(trip, tab, extra?.state),
    actions,
    snapshot: () => { const before = trip; return () => updateTrip(id, () => ({ ...before, updatedAt: new Date().toISOString() })); },
    // A day whose plans changed always gets a title that fits them (the AI's own when it gave one)
    after: () => { const before = trip.schedule?.days || []; change((t) => (t.schedule ? { ...t, schedule: { ...t.schedule, days: retitle(before, t.schedule.days) } } : t)); },
  };
}

/** The trip's pages: the AI is asked about this trip, on the tab on show */
export function TripAi({ trip, tab }: { trip: Trip; tab: string }) {
  const navigate = useNavigate();
  useScreenAi(tripSpec(trip, tab, navigate));
  return null;
}
