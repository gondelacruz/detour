import { useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { IconGrip } from './Icons';
import { Picture } from './Picture';
import { moveId } from '../lib/ideas';

export interface OrderItem { id: string; title: string; line?: string; picture?: string; name: string; country?: string }

/** A list to put in order by dragging each row by its handle: the first is the one wanted most. Each drop is kept at once. */
export function OrderSheet({ title, hint, items, onOrder, onClose }: { title: string; hint: string; items: OrderItem[]; onOrder: (ids: string[]) => void; onClose: () => void }) {
  const [ids, setIds] = useState(items.map((i) => i.id));
  const [drag, setDrag] = useState<{ id: string; y0: number; i0: number; dy: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const step = () => {
    const rows = list.current?.children;
    if (!rows || rows.length < 2) return 72;
    return (rows[1] as HTMLElement).offsetTop - (rows[0] as HTMLElement).offsetTop;
  };
  const start = (e: React.PointerEvent, id: string) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id, y0: e.clientY, i0: ids.indexOf(id), dy: 0 });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const dy = e.clientY - drag.y0;
    const to = Math.max(0, Math.min(ids.length - 1, drag.i0 + Math.round(dy / step())));
    if (ids.indexOf(drag.id) !== to) setIds(moveId(ids, drag.id, to));
    setDrag({ ...drag, dy });
  };
  const end = () => {
    if (!drag) return;
    setDrag(null);
    if (ids.indexOf(drag.id) !== drag.i0) onOrder(ids);
  };
  const toTop = (id: string) => { const next = moveId(ids, id, 0); setIds(next); onOrder(next); };
  const byId = new Map(items.map((i) => [i.id, i]));
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="small muted" style={{ marginTop: -6, marginBottom: 14 }}>{hint}</p>
      <ol className={`order${drag ? ' dragging' : ''}`} ref={list} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        {ids.map((id, i) => {
          const it = byId.get(id)!;
          const lifted = drag?.id === id;
          const shift = lifted ? drag.dy - (i - drag.i0) * step() : 0;
          return (
            <li key={id} className={`order-row${lifted ? ' lifted' : ''}`} style={lifted ? { transform: `translateY(${shift}px)` } : undefined}>
              <span className="order-n">{i + 1}</span>
              <Picture src={it.picture} name={it.name} country={it.country} alt="" className="order-pic" />
              <span className="order-txt"><b>{it.title}</b>{it.line && <small>{it.line}</small>}</span>
              {i > 0 && !drag && <button className="order-top" aria-label={`Move ${it.title} to the top`} onClick={() => toTop(id)}>Top</button>}
              <span className="order-grip" role="button" aria-label={`Drag ${it.title}`} onPointerDown={(e) => start(e, id)}><IconGrip /></span>
            </li>
          );
        })}
      </ol>
    </Sheet>
  );
}
