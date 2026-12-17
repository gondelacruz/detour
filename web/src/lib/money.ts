import { daysBetween } from './dates';
import { daysOf, Expense, nightsOf, Person, Trip, uid } from './trips';

// Who owes whom in a trip's expenses, and expenses brought in from Splitwise or Tricount (their CSV exports).

/** Each person's balance: positive when the group owes them, negative when they owe the group. Cents are rounded at the end. */
export function balances(expenses: Expense[], people: Person[]): Map<string, number> {
  const net = new Map(people.map((p) => [p.id, 0]));
  for (const e of expenses) {
    const split = e.split.filter((id) => net.has(id));
    if (!split.length || !net.has(e.paidBy)) continue;
    net.set(e.paidBy, net.get(e.paidBy)! + e.amount);
    const share = e.amount / split.length;
    split.forEach((id) => net.set(id, net.get(id)! - share));
  }
  net.forEach((v, k) => net.set(k, Math.round(v * 100) / 100));
  return net;
}

export interface Transfer { from: string; to: string; amount: number }

/** The fewest payments that settle everyone: the biggest debt pays the biggest credit first. */
export function settle(net: Map<string, number>): Transfer[] {
  const owe = [...net].filter(([, v]) => v < -0.005).map(([id, v]) => ({ id, v: -v })).sort((a, b) => b.v - a.v);
  const get = [...net].filter(([, v]) => v > 0.005).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  const out: Transfer[] = [];
  let i = 0, j = 0;
  while (i < owe.length && j < get.length) {
    const amount = Math.min(owe[i].v, get[j].v);
    out.push({ from: owe[i].id, to: get[j].id, amount: Math.round(amount * 100) / 100 });
    owe[i].v -= amount; get[j].v -= amount;
    if (owe[i].v < 0.005) i++;
    if (get[j].v < 0.005) j++;
  }
  return out;
}

/** A CSV file as rows of cells (quotes, commas and semicolons inside quotes, and line breaks inside quotes all handled). */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const num = (s: string) => {
  const clean = (s || '').replace(/[^\d,.-]/g, '');
  // "1.234,56" and "1,234.56" both read as 1234.56
  const normal = clean.includes(',') && (!clean.includes('.') || clean.lastIndexOf(',') > clean.lastIndexOf('.'))
    ? clean.replace(/\./g, '').replace(',', '.') : clean.replace(/,/g, '');
  const n = parseFloat(normal);
  return Number.isFinite(n) ? n : NaN;
};

/** Expenses from a Splitwise or Tricount export. Names are matched to the trip's people by first name; anyone unknown is left out
 * of the split, and an expense paid by someone unknown is skipped (the count says how many). */
export function importExpenses(text: string, people: Person[]): { expenses: Expense[]; skipped: number } {
  const rows = parseCsv(text);
  if (rows.length < 2) return { expenses: [], skipped: 0 };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const cWhat = col('description', 'title', 'what', 'name');
  const cAmount = col('cost', 'amount', 'price', 'total');
  const cPaid = col('paid by', 'payer', 'who paid', 'paid');
  const cDate = col('date');
  const cCat = col('category');
  const first = (s: string) => s.trim().split(/\s+/)[0].toLowerCase();
  const find = (name: string) => people.find((p) => first(p.name) === first(name) || (p.me && /^(you|me|yo)$/i.test(name.trim())));
  // Splitwise: one column per person with what each one is owed (+) or owes (-)
  const personCols = head.map((_, i) => ({ i, p: find(rows[0][i] || '') })).filter((x) => x.p && ![cWhat, cAmount, cPaid, cDate, cCat].includes(x.i));
  const expenses: Expense[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const what = (r[cWhat] || '').trim();
    const amount = Math.abs(num(r[cAmount]));
    if (!what || !Number.isFinite(amount) || amount === 0 || /^total/i.test(what)) continue;
    let payer = cPaid >= 0 ? find(r[cPaid] || '') : undefined;
    if (!payer && personCols.length) {
      const best = personCols.map((x) => ({ p: x.p!, v: num(r[x.i]) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v)[0];
      payer = best?.p;
    }
    if (!payer) { skipped++; continue; }
    const split = personCols.length
      ? personCols.filter((x) => Number.isFinite(num(r[x.i])) && num(r[x.i]) !== 0).map((x) => x.p!.id)
      : people.map((p) => p.id);
    const d = (r[cDate] || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10)
      : /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.test(d) ? d.replace(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4}).*/, (_, a, b, y) => `${y}-${b.padStart(2, '0')}-${a.padStart(2, '0')}`)
      : new Date().toISOString().slice(0, 10);
    expenses.push({ id: uid(), what: what.slice(0, 80), amount: Math.round(amount * 100) / 100, paidBy: payer.id, split: split.length ? split : [payer.id], date, category: (r[cCat] || 'Other').trim().slice(0, 30) || 'Other' });
  }
  return { expenses, skipped };
}

export const euro = (n: number) => `€${(Math.round(n * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/* ---------- the trip's budget: what was set aside for each part, against what is spent ---------- */

export const PARTS = [
  { id: 'Flights', label: 'Flights', color: '#4a91b5', daily: false },
  { id: 'Stay', label: 'Where you sleep', color: '#5b6fd6', daily: false },
  { id: 'Food', label: 'Food and drinks', color: '#e0864a', daily: true },
  { id: 'Transport', label: 'Getting around', color: '#2f9e8f', daily: true },
  { id: 'Activities', label: 'Things to do', color: '#8a6bbf', daily: true },
  { id: 'Other', label: 'Other', color: '#a5a39b', daily: true },
] as const;
export type PartId = typeof PARTS[number]['id'];
const DAY_COSTS = { food: 30, transport: 10, fun: 15 };      // euros a day a person when the country's own figures are not known

/** The part of the budget an expense belongs to; categories brought in from Splitwise or Tricount are read by their words. */
export function partOf(category: string): PartId {
  const c = (category || '').trim();
  const known = PARTS.find((p) => p.id.toLowerCase() === c.toLowerCase());
  if (known) return known.id;
  if (/flight|plane|airline|air ?fare/i.test(c)) return 'Flights';
  if (/hotel|stay|hostel|airbnb|accommodation|lodg|rent|apartment/i.test(c)) return 'Stay';
  if (/food|drink|restaurant|dinner|lunch|breakfast|grocer|bar|caf[eé]|coffee|dining|supermarket/i.test(c)) return 'Food';
  if (/transport|taxi|uber|bus|train|metro|subway|car|fuel|gas|parking|ferry|tram/i.test(c)) return 'Transport';
  if (/ticket|museum|tour|activit|entertain|sight|show|concert|excursion/i.test(c)) return 'Activities';
  return 'Other';
}

/** A first budget for the whole group, from the country's daily costs (or plain averages), and what is already booked. */
export function estimateBudget(t: Trip): Record<PartId, number> {
  const n = Math.max(1, t.people.length);
  const nights = Math.max(1, nightsOf(t) || 4);
  const days = nights + 1;
  const priced = (kind: string) => (t.bookings || []).filter((b) => b.kind === kind && b.price).reduce((s, b) => s + (b.price || 0), 0);
  const c = t.costs;
  return {
    Flights: Math.round(priced('flight')),
    Stay: Math.round(priced('stay') || (c ? c.stay * nights * n : 0)),
    Food: Math.round((c ? c.food : DAY_COSTS.food) * days * n),
    Transport: Math.round((c ? c.transport : DAY_COSTS.transport) * days * n),
    Activities: Math.round(DAY_COSTS.fun * days * n),
    Other: 0,
  };
}

/** How many times a part set by the day counts: the days of the trip (nights, for where you sleep), times the people when each */
export function dailyCount(t: Trip, part: string, each: boolean) {
  const days = Math.max(1, daysOf(t) || 5);
  const n = part === 'Stay' ? Math.max(1, days - 1) : days;
  return n * (each ? Math.max(1, t.people.length) : 1);
}

/** The whole-trip amounts of the parts set by the day */
export function dailyTotals(t: Trip): Partial<Record<PartId, number>> {
  const out: Partial<Record<PartId, number>> = {};
  Object.entries(t.money?.daily || {}).forEach(([part, d]) => {
    if (PARTS.some((p) => p.id === part) && part !== 'Flights' && d && d.amount >= 0) out[part as PartId] = Math.round(d.amount * dailyCount(t, part, d.each));
  });
  return out;
}

/** What the group can spend on one day of the trip, on the day-to-day parts (food, getting around, things to do, other) */
export function dayBudget(view: MoneyView) {
  return PARTS.filter((p) => p.daily).reduce((a, p) => a + (view.budget[p.id] || 0), 0) / view.days;
}

export interface MoneyView {
  budget: Record<PartId, number>; spent: Record<PartId, number>; heading: Record<PartId, number>;
  totalBudget: number; totalSpent: number; totalHeading: number; days: number; gone: number; perDay: number;
}

/** Where the spending is heading: flights and stays are what was paid (or the budget while nothing is); the daily parts go on at the
    pace of the days gone by, or the budget before the trip starts. Paying someone back is not spending. */
export function moneyView(t: Trip, today: string): MoneyView {
  const budget = { ...estimateBudget(t), ...(t.money?.budget || {}), ...dailyTotals(t) } as Record<PartId, number>;
  const spent = Object.fromEntries(PARTS.map((p) => [p.id, 0])) as Record<PartId, number>;
  (t.expenses || []).filter((e) => e.category !== 'Paid back').forEach((e) => { spent[partOf(e.category)] += e.amount; });
  const days = Math.max(1, daysOf(t) || 5);
  const gone = t.dates ? Math.max(0, Math.min(days, daysBetween(t.dates.start, today) + 1)) : 0;
  const heading = Object.fromEntries(PARTS.map((p) => {
    const b = budget[p.id] || 0, s = spent[p.id];
    return [p.id, !p.daily ? (s > 0 ? s : b) : gone > 0 ? Math.round((s / gone) * days) : Math.max(b, s)];
  })) as Record<PartId, number>;
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, v) => a + (v || 0), 0);
  return {
    budget, spent, heading, totalBudget: sum(budget), totalSpent: sum(spent), totalHeading: sum(heading), days, gone,
    perDay: PARTS.filter((p) => p.daily).reduce((a, p) => a + (budget[p.id] || 0), 0) / days,
  };
}
