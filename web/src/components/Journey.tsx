import { useLayoutEffect, useRef, useState } from 'react';
import { JourneyNode } from '../lib/schedule';
import { Picture } from './Picture';

/** The trip as pictures pinned in a zigzag, joined by dashed arrows in the order they happen. */
export function Journey({ nodes, compact = false }: { nodes: JourneyNode[]; compact?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 340));
    ro.observe(el);
    setW(el.clientWidth || 340);
    return () => ro.disconnect();
  }, []);
  // Two pictures side by side when the block is narrow, a staggered line when it is wide
  const perRow = w > 640 ? 4 : 2;
  const gap = w * 0.04;
  const cardW = perRow === 2 ? w * 0.46 : (w - gap * 5) / 4;
  const picH = cardW * (compact ? 0.62 : 0.78);
  const cardH = picH + 50;
  const step = perRow === 2 ? cardH * 0.7 : cardH * 0.32;
  const pos = nodes.map((_, i) => {
    if (perRow === 2) return { x: i % 2 === 0 ? w * 0.02 : w - cardW - w * 0.02, y: i * step };
    const col = i % 4, row = Math.floor(i / 4);
    const x = row % 2 === 0 ? gap + col * (cardW + gap) : w - gap - cardW - col * (cardW + gap);  // snake back on the next row
    return { x, y: row * (cardH + 40) + (col % 2) * step };
  });
  const height = nodes.length ? Math.max(...pos.map((p) => p.y)) + cardH + 8 : 0;
  const arrows = nodes.slice(1).map((_, k) => {
    const a = pos[k], b = pos[k + 1];
    const goingRight = b.x > a.x;
    const sameRow = Math.abs(b.y - a.y) < cardH * 0.9 && perRow !== 2;
    if (perRow === 2 || !sameRow) {
      const sx = goingRight ? a.x + cardW + 3 : a.x - 3, sy = a.y + picH * 0.55;
      const ex = b.x + cardW / 2, ey = b.y - 6;
      if (perRow !== 2) {   // down to the next row
        const fx = a.x + cardW / 2, fy = a.y + cardH + 4;
        return `M${fx} ${fy} C${fx} ${fy + 26} ${ex} ${ey - 26} ${ex} ${ey}`;
      }
      return `M${sx} ${sy} C${sx + (goingRight ? 1 : -1) * w * 0.14} ${sy} ${ex} ${ey - 46} ${ex} ${ey}`;
    }
    const sx = goingRight ? a.x + cardW + 3 : a.x - 3, sy = a.y + picH * 0.5;
    const ex = goingRight ? b.x - 4 : b.x + cardW + 4, ey = b.y + picH * 0.5;
    const mx = (sx + ex) / 2;
    return `M${sx} ${sy} C${mx} ${sy - 30} ${mx} ${ey - 30} ${ex} ${ey}`;
  });
  return (
    <div ref={box} className="journey" style={{ height }} role="list" aria-label="The journey, in order">
      <svg width={w} height={height} className="journey-lines" aria-hidden="true">
        <defs>
          <marker id="jarrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1 9 5 1 9" fill="none" stroke="var(--accent-dark)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </defs>
        {arrows.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--accent-dark)" strokeOpacity=".75" strokeWidth="2" strokeDasharray="5 6" strokeLinecap="round" markerEnd="url(#jarrow)" />)}
      </svg>
      {nodes.map((n, i) => (
        <div key={n.key} role="listitem" className="polaroid" style={{ left: pos[i].x, top: pos[i].y, width: cardW, transform: `rotate(${[-2.2, 1.8, -1.2, 2.4][i % 4]}deg)` }}>
          <Picture name={n.place} country={n.country} alt={n.title} style={{ height: picH, borderRadius: 4 }} />
          <span className="polaroid-txt">
            <small>{n.label}{n.sub ? ` · ${n.sub}` : ''}</small>
            <b>{n.title}</b>
          </span>
          <span className="polaroid-num" aria-hidden="true">{i + 1}</span>
        </div>
      ))}
    </div>
  );
}
