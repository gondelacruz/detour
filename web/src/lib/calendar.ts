import { addDays, daysBetween, iso, longDate, parse, pad, rangeText, weekday } from './dates';

export interface CalTrip { id: string; title: string; start: string; end: string; picture?: string; link: boolean }
export interface Holiday { date: string; name: string }

export type CalCell =
  | { kind: 'empty'; key: string }
  | { kind: 'day'; key: string; date: string; day: number; past: boolean; today: boolean; holiday?: string;
      free?: { left: boolean; right: boolean; tag?: string } }
  | { kind: 'trip'; key: string; date: string; trip: CalTrip;
      segment?: { length: number; title: string; sub: string } };

export interface CalMonth { key: string; title: string; cells: CalCell[] }

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Free days are weekends (Friday to Sunday) and public holidays: the dashed stretches on the Board that start a new trip. */
export const isWeekendDay = (date: string) => weekday(date) >= 4;

/**
 * One month of the Board's calendar, Monday first. Days of a trip become one picture strip per week row (its first cell carries the
 * segment); free days are grouped into stretches that carry one "+ Add trip" tag on their first day.
 */
export function buildMonth(year: number, month: number, today: string, holidays: Map<string, string>, trips: CalTrip[]): CalMonth {
  const first = new Date(year, month, 1);
  const length = new Date(year, month + 1, 0).getDate();
  const cells: CalCell[] = [];
  const lead = (first.getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) cells.push({ kind: 'empty', key: `e${i}` });
  const tripOn = (date: string) => trips.find((t) => date >= t.start && date <= t.end);
  const freeOn = (date: string) => date >= today && !tripOn(date) && (isWeekendDay(date) || holidays.has(date));
  for (let day = 1; day <= length; day++) {
    const date = `${year}-${pad(month + 1)}-${pad(day)}`;
    const dow = weekday(date);
    const past = date < today;
    const trip = tripOn(date);
    if (trip && date >= today) {
      const starts = date === trip.start || dow === 0 || day === 1 || date === today;
      let segment;
      if (starts) {
        let len = 0;
        while (dow + len <= 6 && day + len <= length && addDays(date, len) <= trip.end) len++;
        segment = { length: len, title: len >= 2 ? trip.title : '', sub: len >= 3 ? (date === trip.start ? rangeText(trip.start, trip.end) : 'continues') : '' };
      }
      cells.push({ kind: 'trip', key: date, date, trip, segment });
      continue;
    }
    const cell: Extract<CalCell, { kind: 'day' }> = { kind: 'day', key: date, date, day, past, today: date === today, holiday: holidays.get(date) };
    if (freeOn(date)) {
      const prev = addDays(date, -1), next = addDays(date, 1);
      const left = dow === 0 || day === 1 || !freeOn(prev);
      const right = dow === 6 || day === length || !freeOn(next);
      let tag: string | undefined;
      if (left) {
        let run = 1;
        while (dow + run <= 6 && day + run <= length && freeOn(addDays(date, run))) run++;
        tag = run >= 2 ? '+ Add trip' : '+ Add';
      }
      cell.free = { left, right, tag };
    }
    cells.push(cell);
  }
  return { key: `${year}-${month}`, title: `${MONTH_NAMES[month]} ${year}`, cells };
}

/** The months shown: from this month on. */
export function buildCalendar(today: string, count: number, holidays: Map<string, string>, trips: CalTrip[]): CalMonth[] {
  const t = parse(today);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(t.getFullYear(), t.getMonth() + i, 1);
    return buildMonth(d.getFullYear(), d.getMonth(), today, holidays, trips);
  });
}

export interface LongWeekend { holiday: Holiday; start: string; end: string; daysOff: string[]; days: number; text: string }

/**
 * The next holiday that becomes a long weekend with one or two days off: Tuesday (take Monday), Thursday (take Friday), Wednesday (take
 * Thursday and Friday). A holiday already inside a trip is skipped.
 */
export function nextLongWeekend(today: string, holidays: Holiday[], trips: CalTrip[], withinDays = 150): LongWeekend | null {
  for (const h of [...holidays].sort((a, b) => a.date.localeCompare(b.date))) {
    if (h.date < today || daysBetween(today, h.date) > withinDays) continue;
    if (trips.some((t) => h.date >= t.start && h.date <= t.end)) continue;
    const dow = weekday(h.date);
    let start = '', end = '', daysOff: string[] = [];
    if (dow === 1) { start = addDays(h.date, -3); end = h.date; daysOff = [addDays(h.date, -1)]; }
    else if (dow === 3) { start = h.date; end = addDays(h.date, 3); daysOff = [addDays(h.date, 1)]; }
    else if (dow === 2) { start = h.date; end = addDays(h.date, 4); daysOff = [addDays(h.date, 1), addDays(h.date, 2)]; }
    else continue;
    const days = daysBetween(start, end) + 1;
    const off = daysOff.map((d) => longDate(d).split(' ').slice(0, 2).join(' ')).join(' and ');
    return { holiday: h, start, end, daysOff, days, text: `${h.name} is ${longDate(h.date)}. Take ${off} off and get ${days} days.` };
  }
  return null;
}

export const monthKey = (d: Date) => iso(new Date(d.getFullYear(), d.getMonth(), 1));
