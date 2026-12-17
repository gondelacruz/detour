import { useEffect, useRef, useState } from 'react';
import { IconClose, IconGrip, IconPlus, IconSpark } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ApiError, dayFill } from '../lib/api';
import { dropItem, NOT_A_SPOT, Slot, SLOTS, slotOf, sortItems } from '../lib/schedule';
import { Day, DayItem, PoolPlace, SavedPlace, Trip, uid } from '../lib/trips';

// A day in edit mode: its six slots (breakfast, morning, lunch, afternoon, dinner, night) one under the other. An empty slot is a
// coloured dashed box to tap ("+ Add lunch"); a slot with things in it shows them, then a smaller box to add something else. Tap a
// box to add your own thing, a saved place or one from the guide, or let the AI fill it. Things are dragged by their handle: an
// afternoon thing dropped above the lunch box becomes a morning thing.

const ADD_LINE: Record<Slot, string> = {
  Breakfast: 'Add breakfast', Morning: 'Add something for the morning', Lunch: 'Add lunch',
  Afternoon: 'Add something for the afternoon', Dinner: 'Add dinner', Night: 'Add something for the night',
};
const MEAL = new Set<Slot>(['Breakfast', 'Lunch', 'Dinner']);
const KIND_LABEL: Record<string, string> = { walk: 'Walk', sight: 'Sight', view: 'View', market: 'Market', museum: 'Museum', food: 'Food', trip: 'Day trip', travel: 'Getting there', free: 'Free time', stay: 'Hotel', relax: 'Slow time', note: 'Note', flight: 'Flight' };

type Drag = { id: string; dy: number; slot: Slot; before?: string };
type Measure = { startY: number; startScroll: number; sections: { slot: Slot; top: number }[]; items: { id: string; slot: Slot; mid: number }[]; scroller: Element };

export function DayEditor({ trip, day, date, days, setItems, onOpen, pool, saved }: {
  trip: Trip; day: Day; date?: string; days: Day[]; setItems: (items: DayItem[], retitle?: boolean) => void; onOpen: (it: DayItem) => void;
  pool: PoolPlace[]; saved: SavedPlace[];
}) {
  const toast = useToast();
  const items = sortItems(day.items);
  const bySlot = (s: Slot) => items.filter((i) => slotOf(i) === s);
  const [adding, setAdding] = useState<Slot | null>(null);
  const [filling, setFilling] = useState<Slot[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const measure = useRef<Measure | null>(null);
  const lastY = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const add = (slot: Slot, it: Omit<DayItem, 'id' | 'when'>) => setItems([...day.items, { ...it, when: slot, id: uid() }]);
  // Filled by the AI (or the guide): the day's title then follows what is in it
  const addMany = (list: (Omit<DayItem, 'id'>)[]) => setItems([...day.items, ...list.map((it) => ({ ...it, id: uid() }))], true);

  // ---- Filling slots with the AI (or, without it, from the city's guide) ----
  async function fill(slots: Slot[]) {
    if (!slots.length) return;
    setFilling(slots);
    const used = new Set(days.flatMap((d) => d.items.map((i) => i.name.toLowerCase())));
    try {
      const got = await dayFill({
        place: day.stop, country: trip.destination?.country || '', title: day.title, date,
        slots, day: items.map((i) => ({ slot: slotOf(i), name: i.name })), avoid: [...used].slice(0, 80),
      });
      addMany(got.items.filter((x) => (SLOTS as string[]).includes(x.slot)).map((x) => ({
        when: x.slot as Slot, kind: x.kind, name: x.name, area: x.area || undefined, note: x.note || undefined, hours: x.hours || undefined,
      })));
    } catch (err) {
      // From the guide instead: something to eat for a meal, something to see otherwise
      const left = pool.filter((p) => !used.has(p.name.toLowerCase()));
      const picked: Omit<DayItem, 'id'>[] = [];
      for (const s of slots) {
        const p = left.find((x) => (MEAL.has(s) ? x.kind === 'food' : x.kind !== 'food') && !picked.some((y) => y.name === x.name));
        if (p) picked.push({ when: s, kind: p.kind || 'sight', name: p.name, area: p.area, hours: p.hours, note: p.note });
      }
      if (picked.length) { addMany(picked); toast(`Filled from the ${day.stop} guide`); }
      else toast(err instanceof ApiError ? err.message : 'Couldn’t fill it just now. Try again in a moment.');
    } finally {
      setFilling([]);
    }
  }

  // ---- Dragging, by the handle ----
  function start(e: React.PointerEvent, it: DayItem) {
    e.preventDefault();
    const el = box.current;
    if (!el) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const scroller = el.closest('.page') || document.scrollingElement || document.documentElement;
    measure.current = {
      startY: e.clientY, startScroll: scroller.scrollTop, scroller,
      sections: [...el.querySelectorAll<HTMLElement>('[data-slot]')].map((s) => ({ slot: s.dataset.slot as Slot, top: s.getBoundingClientRect().top })),
      items: [...el.querySelectorAll<HTMLElement>('[data-item]')].filter((x) => x.dataset.item !== it.id)
        .map((x) => { const r = x.getBoundingClientRect(); return { id: x.dataset.item!, slot: x.dataset.in as Slot, mid: r.top + r.height / 2 }; }),
    };
    lastY.current = e.clientY;
    setDrag({ id: it.id, dy: 0, slot: slotOf(it), before: undefined });
    navigator.vibrate?.(8);
  }
  const where = (clientY: number): Drag | null => {
    const m = measure.current;
    if (!m || !drag) return null;
    const y = clientY + (m.scroller.scrollTop - m.startScroll);      // in the page as it was when the drag began
    const slot = [...m.sections].reverse().find((s) => s.top <= y)?.slot || SLOTS[0];
    const before = m.items.find((i) => i.slot === slot && i.mid > y)?.id;
    return { id: drag.id, dy: y - m.startY, slot, before };
  };
  function move(e: React.PointerEvent) {
    if (!drag) return;
    lastY.current = e.clientY;
    setDrag(where(e.clientY));
  }
  function end() {
    if (!drag) return;
    const was = items.find((i) => i.id === drag.id);
    const next = dropItem(day.items, drag.id, drag.slot, drag.before);
    if (was && next.map((i) => i.id + i.when).join() !== sortItems(day.items).map((i) => i.id + i.when).join()) {
      setItems(next);
      if (slotOf(was) !== drag.slot) toast(`Moved to ${drag.slot.toLowerCase()}`);
    }
    setDrag(null);
    measure.current = null;
  }
  // Near the top or the bottom of the screen while dragging, the page scrolls
  useEffect(() => {
    if (!drag) return;
    let raf = 0;
    const tick = () => {
      const m = measure.current;
      if (m) {
        const y = lastY.current, h = window.innerHeight;
        const step = y < 120 ? -Math.ceil((120 - y) / 10) : y > h - 140 ? Math.ceil((y - (h - 140)) / 10) : 0;
        if (step) { m.scroller.scrollTop += step; setDrag((d) => (d ? where(lastY.current) || d : d)); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = SLOTS.filter((s) => !bySlot(s).length);
  return (
    <div className={`de${drag ? ' dragging' : ''}`} ref={box} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {empty.length > 0 && (
        <button className="de-fill-all" disabled={filling.length > 0} onClick={() => fill(empty)}>
          <IconSpark />{filling.length > 1 ? 'Filling the day…' : `Fill the ${empty.length === SLOTS.length ? "day" : "gaps"} with AI`}
        </button>
      )}
      {SLOTS.map((s) => {
        const here = bySlot(s);
        const busy = filling.includes(s);
        const line = drag && drag.slot === s;
        return (
          <section key={s} className={`de-slot s-${s.toLowerCase()}`} data-slot={s}>
            <h3>{s}</h3>
            {here.map((it) => (
              <div key={it.id}>
                {line && drag.before === it.id && <div className="de-line" />}
                <div className={`de-item${drag?.id === it.id ? ' lifted' : ''}`} data-item={it.id} data-in={s}
                  style={drag?.id === it.id ? { transform: `translateY(${drag.dy}px)` } : undefined}>
                  <span className="de-grip" aria-label={`Drag ${it.name}`} role="button" onPointerDown={(e) => start(e, it)}><IconGrip /></span>
                  <button className="de-open" onClick={() => onOpen(it)}>
                    {!NOT_A_SPOT.has(it.kind) && <Picture name={it.name} country={day.stop} alt="" style={{ width: 44, height: 44, borderRadius: 12, flex: 'none' }} />}
                    <span>
                      <b>{it.name}</b>
                      <small>{[it.time, KIND_LABEL[it.kind], it.area].filter(Boolean).join(' · ')}</small>
                    </span>
                  </button>
                  <button className="de-x" aria-label={`Remove ${it.name}`} onClick={() => setItems(day.items.filter((i) => i.id !== it.id))}><IconClose size={13} /></button>
                </div>
              </div>
            ))}
            {line && !drag.before && <div className="de-line" />}
            <button className={`de-add${here.length ? ' more' : ''}`} disabled={busy} onClick={() => setAdding(s)}>
              {busy ? <><span className="de-spin" aria-hidden="true" />Filling…</> : <><IconPlus />{here.length ? `Add something else${s === 'Afternoon' ? ' before dinner' : s === 'Morning' ? ' before lunch' : ''}` : ADD_LINE[s]}</>}
            </button>
          </section>
        );
      })}
      {adding && (
        <AddSheet slot={adding} stop={day.stop} pool={pool} saved={saved} onClose={() => setAdding(null)}
          onAI={() => { const s = adding; setAdding(null); fill([s]); }}
          onAdd={(it) => { add(adding, it); setAdding(null); }} />
      )}
    </div>
  );
}

function AddSheet({ slot, stop, pool, saved, onClose, onAI, onAdd }: {
  slot: Slot; stop: string; pool: PoolPlace[]; saved: SavedPlace[]; onClose: () => void; onAI: () => void; onAdd: (it: Omit<DayItem, 'id' | 'when'>) => void;
}) {
  const [name, setName] = useState('');
  const meal = MEAL.has(slot);
  // For a meal, places to eat first
  const guide = [...pool].sort((a, b) => Number(meal ? b.kind === 'food' : a.kind === 'food') - Number(meal ? a.kind === 'food' : b.kind === 'food')).slice(0, 12);
  return (
    <Sheet title={ADD_LINE[slot]} onClose={onClose}>
      <button className="de-ai" onClick={onAI}><IconSpark /><span><b>Fill with AI</b><small>A {meal ? 'place to eat' : 'thing to do'} near the rest of the day</small></span></button>
      <form className="de-own" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd({ kind: meal ? 'food' : 'sight', name: name.trim() }); }}>
        <label className="k" htmlFor="de-own">Your own</label>
        <div className="row" style={{ gap: 8, marginTop: 6 }}>
          <input id="de-own" className="field" placeholder={meal ? 'e.g. Café da Garagem' : 'e.g. Walk along the river'} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
        </div>
      </form>
      {saved.length > 0 && <span className="k" style={{ display: 'block', marginTop: 16 }}>Your places</span>}
      <div className="pick-list">
        {saved.map((p) => <button key={p.id} onClick={() => onAdd({ kind: p.kind || 'sight', name: p.name, area: p.area, note: p.note, placeId: p.id })}><Picture name={p.name} country={stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{p.via || p.area || 'Saved'}</span></span><IconPlus /></button>)}
      </div>
      {guide.length > 0 && <span className="k" style={{ display: 'block', marginTop: 16 }}>From the {stop} guide</span>}
      <div className="pick-list">
        {guide.map((p) => <button key={p.name} onClick={() => onAdd({ kind: p.kind || 'sight', name: p.name, area: p.area, hours: p.hours, note: p.note })}><Picture name={p.name} country={stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ')}</span></span><IconPlus /></button>)}
      </div>
    </Sheet>
  );
}
