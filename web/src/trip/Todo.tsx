import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { FindTime } from '../components/FindTime';
import { IconCheck, IconClose, IconSpark } from '../components/Icons';
import { useToast } from '../components/Toast';
import { useAccount } from '../lib/account';
import { dropTodo, tickTodo, TodoView, todosOf } from '../lib/todos';
import { Trip, uid, updateTrip } from '../lib/trips';
import { TripContext } from './TripLayout';

/** Where each kind of to do is done in the app */
function goTo(t: Trip, v: TodoView): { to: string; label: string } | null {
  const idea = !!t.explore && !t.dates;
  switch (v.kind) {
    case 'dates': return idea ? { to: 'dates', label: 'Pick dates' } : { to: '', label: 'Pick dates' };
    case 'flights': return { to: 'bookings', label: 'Add a booking' };
    case 'stay': return { to: 'bookings', label: 'Add a booking' };
    case 'tickets': return { to: 'schedule', label: 'See the day' };
    default: return null;
  }
}

/** The trip's to do list: what is left to organise, ticked off as it is done. */
export default function TodoTab() {
  const { trip } = useOutletContext<TripContext>();
  return <TodoList trip={trip} />;
}

/** The list itself (also on the For you tab) */
export function TodoList({ trip }: { trip: Trip }) {
  const account = useAccount();
  const toast = useToast();
  const list = todosOf(trip, account.homeCountry);
  const [typed, setTyped] = useState('');
  const [finding, setFinding] = useState<{ v: TodoView; how: 'ai' | 'pick' } | null>(null);
  const done = list.filter((x) => x.done).length;
  const place = finding ? (trip.places || []).find((p) => p.id === finding.v.placeId) : undefined;
  return (
    <div className="todo">
      <div className="todo-head">
        <b className="serif">{list.length - done ? `${list.length - done} thing${list.length - done === 1 ? '' : 's'} to sort` : 'All sorted'}</b>
        <span className="small muted">{done} of {list.length} done</span>
        <span className="todo-bar"><i style={{ width: `${list.length ? (done / list.length) * 100 : 0}%` }} /></span>
      </div>
      <form className="row todo-add" onSubmit={(e) => {
        e.preventDefault();
        const text = typed.trim().slice(0, 140);
        if (!text) return;
        updateTrip(trip.id, (t) => ({ ...t, todos: [...(t.todos || []), { id: uid(), text, at: new Date().toISOString() }] }));
        setTyped('');
      }}>
        <label htmlFor="todo-new" className="sr">Add a to do</label>
        <input id="todo-new" className="field" placeholder="+ Add a to do" value={typed} onChange={(e) => setTyped(e.target.value)} />
        {typed.trim() && <button className="btn" type="submit">Add</button>}
      </form>
      <ul className="todo-list">
        {list.map((v) => {
          const go = !v.done ? goTo(trip, v) : null;
          return (
            <li key={v.key} className={`card todo-item${v.done ? ' done' : ''}`}>
              <button className="todo-tick" role="checkbox" aria-checked={v.done} aria-label={v.text} disabled={v.seen}
                title={v.seen ? 'Done: Detour sees it in the trip' : undefined} onClick={() => updateTrip(trip.id, (t) => tickTodo(t, v))}>
                {v.done && <IconCheck size={14} />}
              </button>
              <span className="todo-txt">
                <b>{v.text}</b>
                {v.sub && <small>{v.sub}</small>}
                {v.kind === 'visit' && !v.done && (
                  <span className="todo-acts">
                    <button className="todo-act ai" onClick={() => setFinding({ v, how: 'ai' })}><IconSpark />Let the AI find the best time</button>
                    <button className="todo-act" onClick={() => setFinding({ v, how: 'pick' })}>Choose when</button>
                  </span>
                )}
                {go && <span className="todo-acts"><Link className="todo-act" to={`/trip/${trip.id}${go.to ? `/${go.to}` : ''}`}>{go.label}</Link></span>}
              </span>
              {!v.seen && <button className="todo-x" aria-label={`Remove ${v.text}`} onClick={() => updateTrip(trip.id, (t) => dropTodo(t, v))}><IconClose size={13} /></button>}
            </li>
          );
        })}
      </ul>
      {finding && place && <FindTime trip={trip} place={place} start={finding.how} onClose={() => setFinding(null)} onDone={(n) => { setFinding(null); toast(`${place.name} is on day ${n}`); }} />}
    </div>
  );
}

/** On the trip's home: how much is left, and the next few. Gone when everything is done, and closable with its cross until
    something new is to do. */
export function TodoPeek({ trip }: { trip: Trip }) {
  const account = useAccount();
  const list = todosOf(trip, account.homeCountry);
  const open = list.filter((x) => !x.done);
  const hidden = new Set(trip.board.todoHidden || []);
  if (!open.length || open.every((v) => hidden.has(v.key))) return null;
  return (
    <div className="card todo-peek">
      <Link to={`/trip/${trip.id}/foryou`} className="todo-peek-in">
        <span className="between"><b className="serif">To do</b><span className="small muted">{list.length - open.length} of {list.length} done</span></span>
        <span className="todo-bar"><i style={{ width: `${((list.length - open.length) / list.length) * 100}%` }} /></span>
        {open.slice(0, 3).map((v) => <span key={v.key} className="todo-peek-line"><i />{v.text}</span>)}
        {open.length > 3 && <span className="small muted">and {open.length - 3} more</span>}
      </Link>
      <button className="todo-peek-x" aria-label="Hide the to do list here" title="Hide (it stays in the To do tab)"
        onClick={() => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, todoHidden: open.map((v) => v.key) } }))}><IconClose size={13} /></button>
    </div>
  );
}
