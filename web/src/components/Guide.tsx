import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

/* The tour, as the first app had it: the screen goes dark (see-through), one part of the app at a time is lit, and a curved, dotted
   arrow runs from a few words to it. Offered as a notification the first time the app opens (FirstNote), and from the bell. */

interface Step { sel: string; title: string; text: string }
// Each step points at the phone's tab bar or the laptop's menu, whichever is on screen
const nav = (href: string) => `.tabbar a[href="${href}"], .rail a.rail-item[href="${href}"]`;
const STEPS: Step[] = [
  { sel: nav('/board'), title: 'Your trips', text: 'Every trip and idea you are planning. Open one for its days, places, to dos, bookings and money, and share it to plan it with friends.' },
  { sel: '.tabbar .is-ai, .rail .is-ai', title: 'Ask the AI anything', text: 'Tap AI for a quick question about the screen you are on. It can change things for you too: "move the museum to Friday".' },
  { sel: '.rail .rail-chat', title: 'Plan with AI', text: 'The whole conversation: "5 days in Portugal in March" and it plans the trip with you.' },
  { sel: '.tabbar .is-ai', title: 'Hold AI to plan with it', text: 'Press and hold AI for the whole conversation: "5 days in Portugal in March" and it plans the trip with you.' },
  { sel: nav('/explore'), title: 'Explore trips', text: 'Swipe through trips made for you. Like one and it waits on your Board as an idea.' },
  { sel: nav('/roam'), title: 'Roam the map', text: 'Flights for the whole group, each from their own city, with the cheapest dates and places on a map.' },
  { sel: nav('/track'), title: 'Track prices', text: 'Detour checks a route a few times a day, draws its price like a stock and tells you when to book.' },
  { sel: '.bell', title: 'What is new', text: 'Price drops, trips coming up with things left to book, and what the friends you plan with changed.' },
  { sel: '.me', title: 'Your account', text: 'Log in to keep your trips on every device, and to save your travellers, passports, miles and discounts.' },
];

// ---- open from anywhere ----
const SEEN_KEY = 'detour.v2.guide';
let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function openGuide() { open = true; markGuide('seen'); emit(); }
const closeGuide = () => { open = false; emit(); };
export const guideState = (): 'new' | 'later' | 'seen' => {
  try { const v = localStorage.getItem(SEEN_KEY); return v === 'seen' || v === 'later' ? v : 'new'; } catch { return 'seen'; }
};
export function markGuide(v: 'later' | 'seen') { try { localStorage.setItem(SEEN_KEY, v); } catch { /* fine */ } emit(); }
export const useGuideState = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, guideState);

export function Guide() {
  const shown = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => open);
  return shown ? <Tour onClose={closeGuide} /> : null;
}

/** The first of the matches that is on screen (the tab bar is hidden on a laptop, the menu on a phone) */
const shownEl = (sel: string) => [...document.querySelectorAll(sel)].find((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
const visible = (sel: string) => !!shownEl(sel);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function Tour({ onClose }: { onClose: () => void }) {
  const [steps] = useState(() => STEPS.filter((s) => visible(s.sel)));
  const [at, setAt] = useState(0);
  const [, setSize] = useState(0);
  const note = useRef<HTMLDivElement>(null);
  const [ring, setRing] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ opacity: 0 });
  const [arrow, setArrow] = useState('');
  const s = steps[at];
  const last = at === steps.length - 1;
  const next = () => (last ? onClose() : setAt(at + 1));

  useEffect(() => {
    const r = () => setSize((n) => n + 1);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') next(); };
    window.addEventListener('resize', r);
    document.addEventListener('keydown', key);
    return () => { window.removeEventListener('resize', r); document.removeEventListener('keydown', key); };
  });
  useEffect(() => { if (!steps.length) onClose(); }, [steps.length, onClose]);

  // Where the lit part is, then the words (away from it), then the arrow between them
  useLayoutEffect(() => {
    if (!s) return;
    const target = shownEl(s.sel);
    if (!target) return;
    const r = target.getBoundingClientRect(), pad = 6;
    setRing({ left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
    const vw = window.innerWidth, vh = window.innerHeight;
    const wide = vw > 760;
    const w = wide ? Math.min(420, vw - 48) : vw - 48;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let side: 'right' | 'left' | 'below' | 'above';
    if (wide && r.right < vw * 0.35) side = 'right';
    else if (wide && r.left > vw * 0.65) side = 'left';
    else side = cy < vh * 0.45 ? 'below' : 'above';
    const box = note.current;
    const h = box ? box.offsetHeight : 200;
    let left = wide ? clamp(cx - w / 2, 24, vw - w - 24) : 24, top: number;
    if (side === 'right') { left = clamp(r.right + 150, 24, vw - w - 24); top = clamp(cy - h / 2, 24, vh - h - 24); }
    else if (side === 'left') { left = clamp(r.left - 150 - w, 24, vw - w - 24); top = clamp(cy - h / 2, 24, vh - h - 24); }
    else if (side === 'below') top = clamp(r.bottom + 120, 24, vh - h - 24);
    else top = clamp(r.top - 110 - h, 24, vh - h - 24);
    setPos({ left, top, width: w });
    // a dotted curve from the nearest edge of the words to the nearest edge of the lit part, bent to one side
    let sx: number, sy: number, ex: number, ey: number;
    if (side === 'right') { sx = left - 10; sy = top + 24; ex = r.right + pad + 10; ey = cy; }
    else if (side === 'left') { sx = left + w + 10; sy = top + 24; ex = r.left - pad - 10; ey = cy; }
    else if (side === 'below') { sx = clamp(cx < vw / 2 ? left + 60 : left + w - 60, left + 30, left + w - 30); sy = top - 10; ex = cx; ey = r.bottom + pad + 10; }
    else { sx = clamp(cx < vw / 2 ? left + 60 : left + w - 60, left + 30, left + w - 30); sy = top + h + 10; ex = cx; ey = r.top - pad - 10; }
    const dx = ex - sx, dy = ey - sy, len = Math.hypot(dx, dy) || 1, bend = Math.min(80, Math.max(40, len * 0.35)) * (ex > sx ? -1 : 1);
    const qx = (sx + ex) / 2 + (-dy / len) * bend, qy = (sy + ey) / 2 + (dx / len) * bend;
    setArrow(`M${sx} ${sy} Q${qx} ${qy} ${ex} ${ey}`);
  }, [s, at, pos.width]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) return null;
  return createPortal(
    <div className="guide" role="dialog" aria-label="What Detour can do" onClick={(e) => { if (e.target === e.currentTarget) next(); }}>
      {ring && <div className="guide-ring" style={ring} />}
      <svg className="guide-arrow" width="100%" height="100%" aria-hidden="true">
        <defs><marker id="guide-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></marker></defs>
        {arrow && <path key={at} d={arrow} fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1 7" markerEnd="url(#guide-head)" />}
      </svg>
      <div className="guide-note" ref={note} style={pos} key={at}>
        <p className="guide-count">{at + 1} of {steps.length}</p>
        <h2>{s.title}</h2>
        <p className="guide-text">{s.text}</p>
        <div className="guide-row">
          <button type="button" className="guide-skip" onClick={onClose}>{last ? '' : 'Skip'}</button>
          <span className="guide-dots" aria-hidden="true">{steps.map((_, i) => <i key={i} className={i === at ? 'on' : ''} />)}</span>
          <button type="button" className="guide-next" onClick={next}>{last ? 'Got it' : 'Next'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The first time the app opens: a notification at the top offering the tour */
export function FirstNote() {
  const state = useGuideState();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (state !== 'new') { setShown(false); return; }
    const t = setTimeout(() => setShown(visible('.tabbar, .rail')), 1200);
    return () => clearTimeout(t);
  }, [state]);
  // At the foot of the screen, just above the AI bar and the tabs
  const [bottom, setBottom] = useState(110);
  useEffect(() => {
    if (!shown) return;
    const place = () => {
      const dock = shownEl('.dock');
      const top = dock ? Math.min(...[...dock.children].map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top)) : Infinity;
      setBottom(Number.isFinite(top) ? Math.max(12, Math.round(window.innerHeight - top + 12)) : 24);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [shown]);
  if (!shown) return null;
  return createPortal(
    <div className="first-note" role="status" style={{ bottom }}>
      <span className="first-note-icon" aria-hidden="true">D</span>
      <span className="first-note-txt"><b>Welcome to Detour</b><small>New here? A one-minute tour of where everything is.</small></span>
      <span className="first-note-btns">
        <button type="button" className="first-later" onClick={() => markGuide('later')}>Later</button>
        <button type="button" className="first-go" onClick={openGuide}>Show me</button>
      </span>
    </div>,
    document.body,
  );
}
