// Dates as ISO strings (YYYY-MM-DD) in local time: a trip day is a calendar day, never a moment in time.

export const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const todayIso = () => iso(new Date());
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
export const daysBetween = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86400000);
/** Monday is 0, Sunday is 6. */
export const weekday = (s: string) => (parse(s).getDay() + 6) % 7;

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const shortDate = (s: string) => { const d = parse(s); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; };
export const longDate = (s: string) => `${WEEKDAYS_SHORT[weekday(s)]} ${shortDate(s)}`;

/** "26 Mar – 5 Apr" or "15 – 18 Jan" */
export function rangeText(start: string, end: string) {
  const a = parse(start), b = parse(end);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()} – ${b.getDate()} ${MONTHS_SHORT[b.getMonth()]}`;
  return `${shortDate(start)} – ${shortDate(end)}`;
}
