import { useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { IconPlus, IconUpload } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { longDate, todayIso } from '../lib/dates';
import { balances, dailyCount, dayBudget, estimateBudget, euro, importExpenses, moneyView, PartId, partOf, PARTS, settle } from '../lib/money';
import { Expense, Money, Person, Trip, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

const AVATARS = ['#1c1c1a', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];
const SPLIT_HOSTS: Record<'splitwise' | 'tricount', RegExp> = { splitwise: /(^|\.)splitwise\.com$/i, tricount: /(^|\.)tricount\.(com|app)$/i };

/** The trip's money, as on the current site: what was set aside, what is spent and where it is heading, who owes whom, the budget part by part, the spending day by day, and the group's Splitwise or Tricount. */
export default function Expenses() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Partial<Expense> | null>(null);
  const today = todayIso();
  const people = trip.people;
  const expenses = trip.expenses || [];
  const view = moneyView(trip, today);
  const setExpenses = (next: Expense[]) => updateTrip(trip.id, (t) => ({ ...t, expenses: next }));
  const setMoney = (patch: Partial<Money>) => updateTrip(trip.id, (t) => ({ ...t, money: { ...(t.money || {}), ...patch } }));
  const nameOf = (id: string) => { const p = people.find((x) => x.id === id); return !p ? 'Someone' : p.me ? 'You' : p.name.split(' ')[0]; };
  const colourOf = (id: string) => AVATARS[Math.max(0, people.findIndex((p) => p.id === id)) % AVATARS.length];

  const left = view.totalBudget - view.totalSpent;
  const diff = view.totalHeading - view.totalBudget;
  const state = Math.abs(diff) < Math.max(10, view.totalBudget * 0.02) ? ['On budget', 'on'] : diff > 0 ? [`${euro(diff)} over`, 'over'] : [`${euro(-diff)} under`, 'under'];

  const transfers = settle(balances(expenses, people));

  function bringIn(f: File) {
    f.text().then((text) => {
      const got = importExpenses(text, people);
      if (!got.expenses.length) { toast('No expenses found in that file. Use the CSV export of Splitwise or Tricount.'); return; }
      setExpenses([...expenses, ...got.expenses.map((e) => ({ ...e, category: partOf(e.category) }))]);
      toast(`${got.expenses.length} expenses brought in${got.skipped ? `; ${got.skipped} skipped (paid by someone not on the trip)` : ''}`);
    });
  }
  const byDay = new Map<string, Expense[]>();
  [...expenses].filter((e) => e.category !== 'Paid back').sort((a, b) => b.date.localeCompare(a.date)).forEach((e) => byDay.set(e.date, [...(byDay.get(e.date) || []), e]));

  return (
    <>
      <h2 className="serif money-title">The trip's money</h2>
      <p className="small muted" style={{ margin: '0 2px 12px' }}>What you set aside, what you spend, and who owes whom{people.length > 1 ? `, for all ${people.length} of you` : ''}.</p>

      <section className="money-top" aria-label="Set aside and spent">
        <span className="money-k">Set aside for the trip</span>
        <b className="money-big">{euro(view.totalBudget)}</b>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className={`money-state is-${state[1]}`}>{state[0]}</span>
          <span className="money-k" style={{ textTransform: 'none', letterSpacing: 0 }}>heading for {euro(view.totalHeading)}</span>
        </div>
        <div className="money-boxes">
          <div><small>Spent</small><b>{euro(view.totalSpent)}</b></div>
          <div><small>Left</small><b style={{ color: left < 0 ? '#ff9b8a' : undefined }}>{euro(left)}</b></div>
          <div><small>{people.length > 1 ? 'Each' : 'A day'}</small><b>{people.length > 1 ? euro(Math.round(view.totalBudget / people.length)) : euro(Math.round(view.perDay))}</b></div>
        </div>
        <p className="money-note">{view.gone > 0 ? `Day ${view.gone} of ${view.days}: the daily parts are counted at the pace so far.` : 'Flights and stays count once paid. Day by day spending starts counting once the trip begins. Change the budget part by part below.'}</p>
      </section>

      {people.length > 1 && expenses.length > 0 && (
        <section className="money-card">
          <h3>Who owes whom</h3>
          <div className="settle">
            {transfers.length ? transfers.map((t) => (
              <div key={`${t.from}-${t.to}`} className="settle-row">
                <span className="avatar" style={{ background: colourOf(t.from), width: 30, height: 30, fontSize: 12 }}>{nameOf(t.from)[0]}</span>
                <span style={{ flex: 1 }}><b>{nameOf(t.from)}</b> {t.from === 'me' ? 'owe' : 'owes'} <b>{nameOf(t.to)}</b> {euro(t.amount)}</span>
                <button className="btn line" style={{ padding: '6px 11px', fontSize: 12 }} onClick={() => {
                  setExpenses([...expenses, { id: uid(), what: `${nameOf(t.from)} paid ${nameOf(t.to)} back`, amount: t.amount, paidBy: t.from, split: [t.to], date: today, category: 'Paid back' }]);
                  toast('Marked as paid back');
                }}>Paid back</button>
              </div>
            )) : <p className="small muted">Everyone is even.</p>}
          </div>
        </section>
      )}

      <AddExpense people={people} nameOf={nameOf} onAdd={(e) => { setExpenses([...expenses, e]); toast(`${euro(e.amount)} added`); }} />

      <section className="money-card">
        <div className="between"><h3>Budget</h3><button className="link-btn" onClick={() => { setMoney({ budget: undefined }); toast('Back to the estimate'); }}>Reset to the estimate</button></div>
        <p className="small muted" style={{ margin: '2px 0 6px' }}>Set each part for the whole trip, or by the day when that is easier to know (a night, for where you sleep).</p>
        {PARTS.map((p) => <BudgetLine key={p.id} trip={trip} part={p.id} label={p.label} colour={p.color} budget={view.budget[p.id] || 0} spent={view.spent[p.id]} perDay={p.daily ? (view.budget[p.id] || 0) / view.days : 0}
          onChange={(v) => setMoney({ budget: { ...estimateBudget(trip), ...(trip.money?.budget || {}), [p.id]: v } })}
          onDaily={(d) => { const daily = { ...(trip.money?.daily || {}) }; if (d) daily[p.id] = d; else delete daily[p.id]; setMoney({ daily }); }} />)}
      </section>

      <section className="money-card">
        <div className="between"><h3>Day by day</h3><span className="small muted">about {euro(Math.round(dayBudget(view)))} a day to spend</span></div>
        {!byDay.size && <p className="small muted" style={{ marginTop: 6 }}>Nothing spent yet. Add what you pay as you go, or bring it in from Splitwise or Tricount below.</p>}
        {[...byDay.entries()].map(([date, list]) => (
          <div key={date} className="day-spend">
            {(() => {
              // The day-to-day parts against what a day may take (flights and stays are paid once)
              const dayly = list.filter((e) => PARTS.find((p) => p.id === partOf(e.category))?.daily).reduce((a, e) => a + e.amount, 0);
              const cap = dayBudget(view);
              return (
                <>
                  <div className="between"><b>{longDate(date)}</b><b>{euro(list.reduce((s, e) => s + e.amount, 0))}</b></div>
                  {cap > 0 && dayly > 0 && <div className="day-cap"><span className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (dayly / cap) * 100)}%`, background: dayly > cap ? 'var(--red)' : 'var(--accent)' }} /></span>
                    <small className={dayly > cap ? 'over' : ''}>{euro(Math.round(dayly))} of {euro(Math.round(cap))} for the day{dayly > cap ? ` · ${euro(Math.round(dayly - cap))} over` : ''}</small></div>}
                </>
              );
            })()}
            {list.map((e) => (
              <button key={e.id} className="spend-row" onClick={() => setForm(e)}>
                <i style={{ background: PARTS.find((p) => p.id === partOf(e.category))?.color }} />
                <span>{e.what}{people.length > 1 && <small> · {nameOf(e.paidBy)} paid</small>}</span>
                <span>{euro(e.amount)}</span>
              </button>
            ))}
          </div>
        ))}
      </section>

      <SplitApps trip={trip} onLink={(links) => setMoney({ links })} onImport={() => file.current?.click()} />
      <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) bringIn(f); e.target.value = ''; }} />

      {form && <ExpenseForm value={form} people={people} onClose={() => setForm(null)}
        onSave={(x) => { setExpenses(expenses.some((e) => e.id === x.id) ? expenses.map((e) => (e.id === x.id ? x : e)) : [...expenses, x]); setForm(null); }}
        onRemove={form.id ? () => { setExpenses(expenses.filter((e) => e.id !== form.id)); setForm(null); } : undefined} />}
    </>
  );
}

function BudgetLine({ trip, part, label, colour, budget, spent, perDay, onChange, onDaily }: {
  trip: Trip; part: PartId; label: string; colour: string; budget: number; spent: number; perDay: number;
  onChange: (v: number) => void; onDaily: (d: { amount: number; each: boolean } | undefined) => void;
}) {
  const daily = trip.money?.daily?.[part];
  const many = trip.people.length > 1;
  const unit = part === 'Stay' ? 'night' : 'day';
  const [edit, setEdit] = useState(false);
  const shown = daily ? daily.amount : budget;
  const [value, setValue] = useState(String(shown));
  const over = budget > 0 && spent > budget;
  const done = () => {
    const v = Number(value.replace(',', '.'));
    if (Number.isFinite(v) && v >= 0) { if (daily) onDaily({ ...daily, amount: Math.round(v) }); else onChange(Math.round(v)); }
    setEdit(false);
  };
  // To by the day: what the whole-trip amount comes to a day (each, when there are several of you); back: the whole amount it made
  const toDaily = () => { const each = many; onDaily({ amount: Math.max(0, Math.round(budget / dailyCount(trip, part, each))), each }); };
  const toTrip = () => { onDaily(undefined); onChange(budget); };
  const count = daily ? dailyCount(trip, part, daily.each) : 0;
  return (
    <div className="budget-line">
      <div className="between">
        <span><b>{label}</b><small>{euro(spent)} spent{daily ? ` · ${euro(budget)} in all` : perDay ? ` · ${euro(Math.round(perDay))} a day` : ''}</small></span>
        {edit
          ? <input className="budget-input" autoFocus inputMode="decimal" aria-label={`Budget for ${label}${daily ? ` a ${unit}` : ''}`} value={value} onChange={(e) => setValue(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setEdit(false); }} />
          : <button className="budget-amount" aria-label={`Change the budget for ${label}`} onClick={() => { setValue(String(shown)); setEdit(true); }}>{euro(shown)}{daily && <small> /{unit}{daily.each && many ? ' each' : ''}</small>}</button>}
      </div>
      <div className="bar" aria-hidden="true"><i style={{ width: `${budget ? Math.min(100, (spent / budget) * 100) : spent ? 100 : 0}%`, background: over ? 'var(--red)' : colour }} /></div>
      {part !== 'Flights' && (
        <div className="budget-by">
          <span className="seg mini" role="group" aria-label={`${label}: set for`}>
            <button type="button" aria-pressed={!daily} onClick={() => daily && toTrip()}>Whole trip</button>
            <button type="button" aria-pressed={!!daily} onClick={() => !daily && toDaily()}>A {unit}</button>
          </span>
          {daily && many && (
            <span className="seg mini" role="group" aria-label={`${label}: for whom`}>
              <button type="button" aria-pressed={daily.each} onClick={() => onDaily({ amount: daily.each ? daily.amount * trip.people.length : Math.round(daily.amount / trip.people.length), each: true })}>Each</button>
              <button type="button" aria-pressed={!daily.each} onClick={() => onDaily({ amount: daily.each ? daily.amount * trip.people.length : daily.amount, each: false })}>Group</button>
            </span>
          )}
          {daily && <small className="muted">× {count / (daily.each && many ? trip.people.length : 1)} {unit}s{daily.each && many ? ` × ${trip.people.length}` : ''}</small>}
        </div>
      )}
    </div>
  );
}

/** Adding what was paid, in place: the amount, what it was, its part, who paid, for whom, and the day. */
function AddExpense({ people, nameOf, onAdd }: { people: Person[]; nameOf: (id: string) => string; onAdd: (e: Expense) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="add-exp"><button className="btn" onClick={() => setOpen(true)}><IconPlus size={16} />Add an expense</button></div>
    );
  }
  return <Sheet title="Add an expense" onClose={() => setOpen(false)}><AddExpenseForm people={people} nameOf={nameOf} onAdd={(e) => { onAdd(e); setOpen(false); }} /></Sheet>;
}

function AddExpenseForm({ people, nameOf, onAdd }: { people: Person[]; nameOf: (id: string) => string; onAdd: (e: Expense) => void }) {
  const [amount, setAmount] = useState('');
  const [what, setWhat] = useState('');
  const [part, setPart] = useState<PartId>('Food');
  const [paidBy, setPaidBy] = useState(people.find((p) => p.me)?.id || people[0]?.id || 'me');
  const [split, setSplit] = useState<string[]>(people.map((p) => p.id));
  const [date, setDate] = useState(todayIso());
  const n = Number(amount.replace(',', '.'));
  const ok = Number.isFinite(n) && n > 0 && split.length > 0;
  return (
    <form className="add-spend" aria-label="Add an expense" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) return;
      onAdd({ id: uid(), what: what.trim() || PARTS.find((p) => p.id === part)!.label, amount: Math.round(n * 100) / 100, paidBy, split, date, category: part });
      setAmount(''); setWhat('');
    }}>
      <div className="amount-field"><span>€</span><input id="spend-amount" autoFocus inputMode="decimal" aria-label="Amount in euros" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <input id="spend-what" className="field" placeholder="What was it? (dinner, museum, taxi…)" value={what} onChange={(e) => setWhat(e.target.value)} />
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
        {PARTS.map((p) => <button type="button" key={p.id} className={`chip${part === p.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={part === p.id} onClick={() => setPart(p.id)}>{p.label}</button>)}
      </div>
      {people.length > 1 && (
        <>
          <span className="k">Paid by</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '6px 0 10px' }}>
            {people.map((p) => <button type="button" key={p.id} className={`chip${paidBy === p.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={paidBy === p.id} onClick={() => setPaidBy(p.id)}>{nameOf(p.id)}</button>)}
          </div>
          <span className="k">For</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '6px 0 10px' }}>
            {people.map((p) => {
              const on = split.includes(p.id);
              return <button type="button" key={p.id} className={`chip${on ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={on} onClick={() => setSplit(on ? split.filter((x) => x !== p.id) : [...split, p.id])}>{nameOf(p.id)}</button>;
            })}
          </div>
        </>
      )}
      <div className="row" style={{ gap: 8 }}>
        <input type="date" className="field" style={{ flex: 1 }} aria-label="Day" value={date} onChange={(e) => setDate(e.target.value)} />
        <button className="btn" style={{ padding: '14px 26px' }} type="submit" disabled={!ok}>Add</button>
      </div>
    </form>
  );
}

function SplitApps({ trip, onLink, onImport }: { trip: Trip; onLink: (links: Money['links']) => void; onImport: () => void }) {
  const links = trip.money?.links || {};
  const [draft, setDraft] = useState({ splitwise: links.splitwise || '', tricount: links.tricount || '' });
  const [error, setError] = useState('');
  const name = (app: 'splitwise' | 'tricount') => (app === 'splitwise' ? 'Splitwise' : 'Tricount');
  const save = (app: 'splitwise' | 'tricount') => {
    const v = draft[app].trim();
    if (v) {
      let host = '';
      try { const u = new URL(v); host = u.protocol === 'https:' ? u.hostname : ''; } catch { /* not a link */ }
      if (!SPLIT_HOSTS[app].test(host)) { setError(`That is not a ${name(app)} link (https://…).`); return; }
    }
    setError('');
    onLink({ ...links, [app]: v || undefined });
  };
  return (
    <section className="money-card">
      <h3>Splitwise and Tricount</h3>
      <p className="small muted" style={{ margin: '4px 0 10px' }}>Keep your group's link here to open it from the trip, then import its export (CSV) to count those expenses in your budget.</p>
      {(['splitwise', 'tricount'] as const).map((app) => {
        const kept = !!links[app] && links[app] === draft[app];
        return (
          <div key={app} className="row split-row">
            <span className="split-logo" style={{ background: app === 'splitwise' ? '#1cc29f' : '#4b6cf5' }}>{app === 'splitwise' ? 'S' : 'T'}</span>
            {kept
              ? <a className="field split-open" href={links[app]} target="_blank" rel="noreferrer">Open the {name(app)} group</a>
              : <input className="field" aria-label={`${name(app)} group link`} placeholder={`${name(app)} group link`} value={draft[app]} onChange={(e) => setDraft({ ...draft, [app]: e.target.value })} />}
            {kept
              ? <button className="btn line" style={{ padding: '9px 12px' }} onClick={() => { setDraft({ ...draft, [app]: '' }); onLink({ ...links, [app]: undefined }); }}>Remove</button>
              : <button className="btn line" style={{ padding: '9px 12px' }} onClick={() => save(app)}>Save</button>}
          </div>
        );
      })}
      {error && <p className="small" role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      <button className="btn line" style={{ width: '100%', marginTop: 8 }} onClick={onImport}><IconUpload />Import a Splitwise or Tricount export</button>
    </section>
  );
}

function ExpenseForm({ value, people, onSave, onRemove, onClose }: {
  value: Partial<Expense>; people: Person[]; onSave: (e: Expense) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [e, setE] = useState<Partial<Expense>>({ ...value, category: value.category === 'Paid back' ? 'Paid back' : partOf(value.category || 'Other') });
  const [amount, setAmount] = useState(value.amount != null ? String(value.amount) : '');
  const set = (patch: Partial<Expense>) => setE({ ...e, ...patch });
  const n = Number(amount.replace(',', '.'));
  const ok = !!e.what?.trim() && Number.isFinite(n) && n > 0 && !!e.paidBy && !!e.split?.length;
  const who = (p: Person) => (p.me ? 'You' : p.name.split(' ')[0]);
  return (
    <Sheet title="The expense" onClose={onClose}>
      <div className="form-grid">
        <label className="span2">What<input className="field" value={e.what || ''} onChange={(x) => set({ what: x.target.value })} /></label>
        <label>Amount (€)<input className="field" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} /></label>
        <label>Date<input type="date" className="field" value={e.date || ''} onChange={(x) => set({ date: x.target.value })} /></label>
      </div>
      {people.length > 1 && (
        <>
          <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>Paid by</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{people.map((p) => <button key={p.id} className={`chip${e.paidBy === p.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={e.paidBy === p.id} onClick={() => set({ paidBy: p.id })}>{who(p)}</button>)}</div>
          <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>For</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{people.map((p) => {
            const on = (e.split || []).includes(p.id);
            return <button key={p.id} className={`chip${on ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={on} onClick={() => set({ split: on ? (e.split || []).filter((x) => x !== p.id) : [...(e.split || []), p.id] })}>{who(p)}</button>;
          })}</div>
        </>
      )}
      {e.category !== 'Paid back' && (
        <>
          <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>Part of the budget</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{PARTS.map((c) => <button key={c.id} className={`chip${e.category === c.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={e.category === c.id} onClick={() => set({ category: c.id })}>{c.label}</button>)}</div>
        </>
      )}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
        {onRemove ? <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={onRemove}>Remove</button> : <span />}
        <button className="btn" disabled={!ok} onClick={() => onSave({ ...(e as Expense), id: e.id || uid(), what: e.what!.trim(), amount: Math.round(n * 100) / 100, paidBy: e.paidBy!, split: e.split!, date: e.date || todayIso(), category: e.category || 'Other' })}>Save</button>
      </div>
    </Sheet>
  );
}
