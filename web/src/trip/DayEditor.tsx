import { useEffect, useRef, useState } from 'react';
import { IconClose, IconGrip, IconPlus, IconSpark } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { ApiError, dayFill } from '../lib/api';
import { DAY_PARTS, DayPart, dropItem, NOT_A_SPOT, partOf, Slot, SLOTS, slotIn, slotOf, slotsOf, sortItems } from '../lib/schedule';
import { Day, DayItem, PoolPlace, SavedPlace, Trip, uid } from '../lib/trips';

// A day in edit mode: three thin lines, Morning, Afternoon and Night, with what is planned under each as plain rows, and one button
// below to add something (a place of your own, a saved place, one from the guide, or the AI's pick) to the part of the day chosen
// in the sheet. A meal sits in its part (breakfast in the morning, lunch in the afternoon, dinner at night). Rows are dragged by
// their handle from one part to another.

const MEAL = new Set<Slot>(['Breakfast', 'Lunch', 'Dinner']);
const KIND_LABEL: Record<string, string> = { walk: 'Walk', sight: 'Sight', view: 'View', market: 'Market', museum: 'Museum', food: 'Food', trip: 'Day trip', travel: 'Getting there', free: 'Free time', stay: 'Hotel', relax: 'Slow time', note: 'Note', flight: 'Flight' };

type Drag = { id: string; dy: number; part: DayPart; before?: string };
type Measure = { startY: number; startScroll: number; sections: { part: DayPart; top: number }[]; items: { id: string; part: DayPart; mid: number }[]; scroller: Element };

export function DayEditor({ trip, day, date, days, setItems, onOpen, pool, saved }: {
  trip: Trip; day: Day; date?: string; days: Day[]; setItems: (items: DayItem[], retitle?: boolean) => void; onOpen: (it: DayItem) => void;
  pool: PoolPlace[]; saved: SavedPlace[];
}) {
  const toast = useToast();
  const items = sortItems(day.items);
  const inPart = (p: DayPart) => items.filter((i) => partOf(slotOf(i)) === p);
  const [adding, setAdding] = useState<DayPart | null>(null);
  const [filling, setFilling] = useState<Slot[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const measure = useRef<Measure | null>(null);
  const lastY = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const add = (part: DayPart, it: Omit<DayItem, 'id' | 'when'>) => setItems([...day.items, { ...it, when: slotIn(part, it.kind), id: uid() }]);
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
      sections: [...el.querySelectorAll<HTMLElement>('[data-part]')].map((s) => ({ part: s.dataset.part as DayPart, top: s.getBoundingClientRect().top })),
      items: [...el.querySelectorAll<HTMLElement>('[data-item]')].filter((x) => x.dataset.item !== it.id)
        .map((x) => { const r = x.getBoundingClientRect(); return { id: x.dataset.item!, part: x.dataset.in as DayPart, mid: r.top + r.height / 2 }; }),
    };
    lastY.current = e.clientY;
    setDrag({ id: it.id, dy: 0, part: partOf(slotOf(it)), before: undefined });
    navigator.vibrate?.(8);
  }
  const where = (clientY: number): Drag | null => {
    const m = measure.current;
    if (!m || !drag) return null;
    const y = clientY + (m.scroller.scrollTop - m.startScroll);      // in the page as it was when the drag began
    const part = [...m.sections].reverse().find((s) => s.top <= y)?.part || DAY_PARTS[0];
    const before = m.items.find((i) => i.part === part && i.mid > y)?.id;
    return { id: drag.id, dy: y - m.startY, part, before };
  };
  function move(e: React.PointerEvent) {
    if (!drag) return;
    lastY.current = e.clientY;
    setDrag(where(e.clientY));
  }
  function end() {
    if (!drag) return;
    const was = items.find((i) => i.id === drag.id);
    // Into the part's meal if it is a place to eat, else its other slot; before a row of that same slot, or at its end
    const slot = was && partOf(slotOf(was)) === drag.part ? slotOf(was) : slotIn(drag.part, was?.kind);
    const before = drag.before && items.find((i) => i.id === drag.before && slotOf(i) === slot)?.id;
    const next = dropItem(day.items, drag.id, slot, before);
    if (was && next.map((i) => i.id + i.when).join() !== sortItems(day.items).map((i) => i.id + i.when).join()) {
      setItems(next);
      if (partOf(slotOf(was)) !== drag.part) toast(drag.part === 'Night' ? 'Moved to the night' : `Moved to the ${drag.part.toLowerCase()}`);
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

  const empty = SLOTS.filter((s) => !items.some((i) => slotOf(i) === s));
  const fillPart = (p: DayPart) => fill(slotsOf(p).filter((s) => empty.includes(s)).length ? slotsOf(p).filter((s) => empty.includes(s)) : [slotIn(p)]);
  return (
    <div className={`de${drag ? ' dragging' : ''}`} ref={box} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {DAY_PARTS.map((p) => {
        const here = inPart(p);
        const busy = slotsOf(p).some((s) => filling.includes(s));
        const line = drag && drag.part === p;
        return (
          <section key={p} className="de-part" data-part={p}>
            <h3 className="de-h"><span>{p}</span><i aria-hidden="true" />
              <button className="de-h-add" aria-label={`Add something to the ${p.toLowerCase()}`} onClick={() => setAdding(p)}><IconPlus size={14} /></button>
            </h3>
            {busy && <p className="de-busy"><span className="de-spin" aria-hidden="true" />Finding something for the {p.toLowerCase()}…</p>}
            {!here.length && !busy && !line && <button className="de-none" onClick={() => setAdding(p)}>Nothing yet</button>}
            {here.map((it) => (
              <div key={it.id}>
                {line && drag.before === it.id && <div className="de-line" />}
                <div className={`de-item${drag?.id === it.id ? ' lifted' : ''}`} data-item={it.id} data-in={p}
                  style={drag?.id === it.id ? { transform: `translateY(${drag.dy}px)` } : undefined}>
                  <span className="de-grip" aria-label={`Drag ${it.name}`} role="button" onPointerDown={(e) => start(e, it)}><IconGrip /></span>
                  <button className="de-open" onClick={() => onOpen(it)}>
                    {!NOT_A_SPOT.has(it.kind) && <Picture name={it.name} country={day.stop} spot={!!day.stop} alt="" style={{ width: 40, height: 40, borderRadius: 11, flex: 'none' }} />}
                    <span>
                      <b>{it.name}</b>
                      <small>{[it.time, MEAL.has(slotOf(it)) ? slotOf(it) : KIND_LABEL[it.kind], it.area].filter(Boolean).join(' · ')}</small>
                    </span>
                  </button>
                  <button className="de-x" aria-label={`Remove ${it.name}`} onClick={() => setItems(day.items.filter((i) => i.id !== it.id))}><IconClose size={12} /></button>
                </div>
              </div>
            ))}
            {line && !drag.before && <div className="de-line" />}
          </section>
        );
      })}
      <div className="de-foot">
        <button className="btn de-add-main" onClick={() => setAdding(DAY_PARTS.find((p) => !inPart(p).length) || 'Afternoon')}><IconPlus size={15} />Add to the day</button>
        {empty.length > 0 && (
          <button className="de-fill-all" disabled={filling.length > 0} onClick={() => fill(empty)}>
            <IconSpark />{filling.length > 1 ? 'Filling…' : `Fill the ${empty.length === SLOTS.length ? 'day' : 'gaps'} with AI`}
          </button>
        )}
      </div>
      {adding && (
        <AddSheet part={adding} stop={day.stop} pool={pool} saved={saved} onClose={() => setAdding(null)}
          onAI={(p) => { setAdding(null); fillPart(p); }}
          onAdd={(p, it) => { add(p, it); setAdding(null); }} />
      )}
    </div>
  );
}

function AddSheet({ part, stop, pool, saved, onClose, onAI, onAdd }: {
  part: DayPart; stop: string; pool: PoolPlace[]; saved: SavedPlace[]; onClose: () => void; onAI: (p: DayPart) => void;
  onAdd: (p: DayPart, it: Omit<DayItem, 'id' | 'when'>) => void;
}) {
  const [name, setName] = useState('');
  const [when, setWhen] = useState<DayPart>(part);
  const [meal, setMeal] = useState(false);
  // Places to eat first when it is a meal
  const guide = [...pool].sort((a, b) => Number(meal ? b.kind === 'food' : a.kind === 'food') - Number(meal ? a.kind === 'food' : b.kind === 'food')).slice(0, 12);
  const mealName = slotsOf(when)[0].toLowerCase();
  return (
    <Sheet title="Add to the day" onClose={onClose}>
      <div className="de-when" role="group" aria-label="When">
        {DAY_PARTS.map((p) => <button key={p} className={`chip${when === p ? ' on' : ''}`} aria-pressed={when === p} onClick={() => setWhen(p)}>{p}</button>)}
      </div>
      <button className="de-ai" onClick={() => onAI(when)}><IconSpark /><span><b>Let the AI pick</b><small>Something for the {when.toLowerCase()} near the rest of the day</small></span></button>
      <form className="de-own" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd(when, { kind: meal ? 'food' : 'sight', name: name.trim() }); }}>
        <span className="between"><label className="k" htmlFor="de-own">Your own</label>
          <label className="de-meal"><input type="checkbox" checked={meal} onChange={(e) => setMeal(e.target.checked)} />It’s {mealName}</label></span>
        <div className="row" style={{ gap: 8, marginTop: 6 }}>
          <input id="de-own" className="field" placeholder={meal ? 'e.g. Café da Garagem' : 'e.g. Walk along the river'} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
        </div>
      </form>
      {saved.length > 0 && <span className="k" style={{ display: 'block', marginTop: 16 }}>Your places</span>}
      <div className="pick-list">
        {saved.map((p) => <button key={p.id} onClick={() => onAdd(when, { kind: p.kind || 'sight', name: p.name, area: p.area, note: p.note, placeId: p.id })}><Picture name={p.name} country={stop} spot={!!stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{p.via || p.area || 'Saved'}</span></span><IconPlus /></button>)}
      </div>
      {guide.length > 0 && <span className="k" style={{ display: 'block', marginTop: 16 }}>From the {stop} guide</span>}
      <div className="pick-list">
        {guide.map((p) => <button key={p.name} onClick={() => onAdd(when, { kind: p.kind || 'sight', name: p.name, area: p.area, hours: p.hours, note: p.note })}><Picture name={p.name} country={stop} spot={!!stop} alt="" style={{ width: 46, height: 46, borderRadius: 12, flex: 'none' }} /><span><b>{p.name}</b><span className="small muted">{[p.area, p.note].filter(Boolean).join(' · ')}</span></span><IconPlus /></button>)}
      </div>
    </Sheet>
  );
}
