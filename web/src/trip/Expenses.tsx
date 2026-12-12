import { useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { IconPlus, IconUpload } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { longDate, todayIso } from '../lib/dates';
import { balances, euro, importExpenses, settle } from '../lib/money';
import { daysOf, Expense, Person, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

const CATEGORIES = ['Food', 'Stay', 'Transport', 'Activities', 'Shopping', 'Other'];
const CAT_COLOR: Record<string, string> = { Food: '#e0864a', Stay: '#5b6fd6', Transport: '#2f9e8f', Activities: '#8a6bbf', Shopping: '#c2452d', Other: '#a5a39b', 'Paid back': '#c9c7bf' };
const AVATARS = ['#2f7a55', '#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d'];

/** What the trip costs so far, who owes whom, and every expense: typed in, or brought in from Splitwise or Tricount. */
export default function Expenses() {
  const { trip } = useOutletContext<TripContext>();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Partial<Expense> | null>(null);
  const expenses = trip.expenses || [];
  const people = trip.people;
  const nameOf = (id: string) => { const p = people.find((x) => x.id === id); return !p ? 'Someone' : p.me ? 'You' : p.name.split(' ')[0]; };
  const setExpenses = (next: Expense[]) => updateTrip(trip.id, (t) => ({ ...t, expenses: next }));
  const real = expenses.filter((e) => e.category !== 'Paid back');
  const spent = real.reduce((n, e) => n + e.amount, 0);
  const days = daysOf(trip) || 0;
  const budget = trip.costs && days ? (trip.costs.stay * Math.max(1, days - 1) + (trip.costs.food + trip.costs.transport) * days) * people.length : 0;
  const transfers = settle(balances(expenses, people));
  const byCat = CATEGORIES.map((c) => ({ c, v: real.filter((e) => e.category === c).reduce((n, e) => n + e.amount, 0) })).filter((x) => x.v > 0);
  const byDate = [...expenses].sort((a, b) => b.date.localeCompare(a.date));

  function bringIn(f: File) {
    f.text().then((text) => {
      const got = importExpenses(text, people);
      if (!got.expenses.length) { toast('No expenses found in that file. Use the CSV export of Splitwise or Tricount.'); return; }
      setExpenses([...expenses, ...got.expenses]);
      toast(`${got.expenses.length} expenses brought in${got.skipped ? `; ${got.skipped} skipped (paid by someone not on the trip)` : ''}`);
    });
  }

  return (
    <>
      <div className="card spent">
        <span className="k">Spent so far · {people.length > 1 ? `all ${people.length}` : 'you'}</span>
        <b className="serif" style={{ display: 'block', fontSize: 36, lineHeight: 1.1, margin: '4px 0 2px' }}>{euro(spent)}</b>
        <span className="small muted">{budget ? `of about ${euro(Math.round(budget))} for the trip, without flights` : 'Add expenses as you go'}</span>
        {budget > 0 && <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (spent / budget) * 100)}%`, background: spent > budget ? 'var(--red)' : 'var(--green)' }} /></div>}
        {byCat.length > 0 && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
            {byCat.map((x) => <span key={x.c} className="small row" style={{ gap: 5 }}><i style={{ width: 8, height: 8, borderRadius: '50%', background: CAT_COLOR[x.c] }} />{x.c} {euro(x.v)}</span>)}
          </div>
        )}
      </div>

      {people.length > 1 && (
        <section className="bk">
          <h2 className="serif">Who owes whom</h2>
          {transfers.length ? transfers.map((t) => (
            <div key={`${t.from}-${t.to}`} className="card bk-row">
              <span className="avatar" style={{ background: AVATARS[people.findIndex((p) => p.id === t.from) % AVATARS.length], width: 34, height: 34, fontSize: 13 }}>{nameOf(t.from)[0]}</span>
              <span style={{ flex: 1 }}><b>{nameOf(t.from)}</b> {t.from === 'me' ? 'owe' : 'owes'} <b>{nameOf(t.to)}</b> {euro(t.amount)}</span>
              <button className="btn line" style={{ padding: '7px 12px', fontSize: 12.5 }} onClick={() => {
                setExpenses([...expenses, { id: uid(), what: `${nameOf(t.from)} paid ${nameOf(t.to)} back`, amount: t.amount, paidBy: t.from, split: [t.to], date: todayIso(), category: 'Paid back' }]);
                toast('Marked as paid');
              }}>Paid</button>
            </div>
          )) : <p className="small muted" style={{ margin: '0 2px' }}>{expenses.length ? 'Everyone is even.' : 'Add who paid for what, and this works out who owes whom.'}</p>}
        </section>
      )}

      <div className="row" style={{ gap: 8, marginTop: 16 }}>
        <button className="btn green" style={{ flex: 1, padding: 14 }} onClick={() => setForm({ paidBy: 'me', split: people.map((p) => p.id), date: todayIso(), category: 'Food' })}><IconPlus />Add an expense</button>
        <button className="btn line" style={{ padding: 14 }} onClick={() => file.current?.click()}><IconUpload />Import</button>
        <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) bringIn(f); e.target.value = ''; }} />
      </div>
      <p className="small muted" style={{ margin: '8px 2px 0' }}>Using Splitwise or Tricount? Export the group as CSV (Splitwise: the group's settings, Export as spreadsheet; Tricount: settings, Export) and import it here, next to your budget and bookings.</p>

      {byDate.length > 0 && (
        <section className="bk">
          <h2 className="serif">Expenses</h2>
          {byDate.map((e) => (
            <button key={e.id} className="card bk-row" style={{ width: '100%', textAlign: 'left' }} onClick={() => setForm(e)}>
              <span className="avatar" style={{ background: CAT_COLOR[e.category] || '#a5a39b', width: 34, height: 34, fontSize: 12 }}>{nameOf(e.paidBy)[0]}</span>
              <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 14 }}>{e.what}</b><span className="small muted">{nameOf(e.paidBy)} paid · {longDate(e.date)}{e.split.length < people.length ? ` · split ${e.split.length} ways` : ''}</span></span>
              <b>{euro(e.amount)}</b>
            </button>
          ))}
        </section>
      )}

      {form && <ExpenseForm value={form} people={people} onClose={() => setForm(null)}
        onSave={(x) => { setExpenses(expenses.some((e) => e.id === x.id) ? expenses.map((e) => (e.id === x.id ? x : e)) : [...expenses, x]); setForm(null); }}
        onRemove={form.id ? () => { setExpenses(expenses.filter((e) => e.id !== form.id)); setForm(null); } : undefined} />}
    </>
  );
}

function ExpenseForm({ value, people, onSave, onRemove, onClose }: {
  value: Partial<Expense>; people: Person[]; onSave: (e: Expense) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [e, setE] = useState<Partial<Expense>>(value);
  const [amount, setAmount] = useState(value.amount != null ? String(value.amount) : '');
  const set = (patch: Partial<Expense>) => setE({ ...e, ...patch });
  const n = Number(amount.replace(',', '.'));
  const ok = !!e.what?.trim() && Number.isFinite(n) && n > 0 && !!e.paidBy && !!e.split?.length;
  const who = (p: Person) => (p.me ? 'You' : p.name.split(' ')[0]);
  return (
    <Sheet title={value.id ? 'The expense' : 'Add an expense'} onClose={onClose}>
      <div className="form-grid">
        <label className="span2">What<input className="field" autoFocus={!value.id} value={e.what || ''} placeholder="e.g. Dinner in Alfama" onChange={(x) => set({ what: x.target.value })} /></label>
        <label>Amount (€)<input className="field" inputMode="decimal" value={amount} placeholder="0.00" onChange={(x) => setAmount(x.target.value)} /></label>
        <label>Date<input type="date" className="field" value={e.date || ''} onChange={(x) => set({ date: x.target.value })} /></label>
      </div>
      <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>Paid by</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{people.map((p) => <button key={p.id} className={`chip${e.paidBy === p.id ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={e.paidBy === p.id} onClick={() => set({ paidBy: p.id })}>{who(p)}</button>)}</div>
      <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>Split between</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{people.map((p) => {
        const on = (e.split || []).includes(p.id);
        return <button key={p.id} className={`chip${on ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={on} onClick={() => set({ split: on ? (e.split || []).filter((x) => x !== p.id) : [...(e.split || []), p.id] })}>{who(p)}</button>;
      })}</div>
      <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>Kind</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{CATEGORIES.map((c) => <button key={c} className={`chip${e.category === c ? ' on' : ''}`} style={{ padding: '7px 11px', fontSize: 12.5 }} aria-pressed={e.category === c} onClick={() => set({ category: c })}>{c}</button>)}</div>
      {ok && (e.split || []).length > 1 && <p className="small muted" style={{ marginTop: 10 }}>{euro(n / e.split!.length)} each</p>}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
        {onRemove ? <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={onRemove}>Remove</button> : <span />}
        <button className="btn green" disabled={!ok} onClick={() => onSave({ id: e.id || uid(), what: e.what!.trim(), amount: Math.round(n * 100) / 100, paidBy: e.paidBy!, split: e.split!, date: e.date || todayIso(), category: e.category || 'Other' })}>{value.id ? 'Save' : 'Add'}</button>
      </div>
    </Sheet>
  );
}
