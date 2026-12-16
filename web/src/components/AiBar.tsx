import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { IconUp } from './Icons';

/* The one AI bar of the app, as on the current site: pressing AI in the tab bar raises it above the tab bar. A screen can take it
   over while it is open (the destination questions do): then what is typed goes to that screen, and the bar rises by itself.
   Otherwise a question goes to the current site's AI planner, which opens with it. */

export interface AiUse {
  placeholder: string;
  send: (text: string) => void;
  busy?: boolean;
  /** rise as soon as the screen opens */
  open?: boolean;
}
interface Held extends AiUse { token: object }
interface AiState { open: boolean; setOpen: (open: boolean) => void; use: Held | null; take: (u: Held) => void; drop: (token: object) => void }

const AiContext = createContext<AiState>({ open: false, setOpen: () => {}, use: null, take: () => {}, drop: () => {} });
export const useAi = () => useContext(AiContext);

export function AiBarProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [use, setUse] = useState<Held | null>(null);
  const take = useCallback((u: Held) => setUse(u), []);
  const drop = useCallback((token: object) => {
    setUse((u) => (u && u.token === token ? null : u));
    setOpen(false);
  }, []);
  const value = useMemo(() => ({ open, setOpen, use, take, drop }), [open, use, take, drop]);
  useEffect(() => { document.documentElement.classList.toggle('ai-open', open); }, [open]);
  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}

/** While the calling screen is shown (and `spec` is given), the AI bar is its. */
export function useAiBarFor(spec: AiUse | null) {
  const { take, drop, setOpen } = useAi();
  const send = useRef(spec?.send);
  send.current = spec?.send;
  const token = useRef({}).current;
  const on = !!spec;
  useEffect(() => {
    if (!on || !spec) return;
    take({ token, placeholder: spec.placeholder, busy: spec.busy, send: (t) => send.current?.(t) });
  }, [on, spec?.placeholder, spec?.busy]);
  useEffect(() => () => drop(token), []);
  useEffect(() => { if (on && spec?.open) setOpen(true); }, [on, spec?.open]);
}

/** Hands a general question to the current site's AI planner (planner.js picks it up). */
export function askPlanner(text: string) {
  try { sessionStorage.setItem('detour.v2.ask', text); } catch { /* private mode: the planner opens without it */ }
  window.location.href = '/#plan/ai-planner';
}

/** Where the visible part of the page ends while the keyboard is up: its top within the page plus its height. (Measured from the
    top, so it is right whether the browser shrinks the page for the keyboard or slides the keyboard over it.) */
function useKeyboard(active: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!active || !vv) { root.style.removeProperty('--vv-bottom'); return; }
    const update = () => root.style.setProperty('--vv-bottom', `${Math.round(vv.offsetTop + vv.height)}px`);
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); root.style.removeProperty('--vv-bottom'); };
  }, [active]);
}

export function AiBar() {
  const { open, use, setOpen } = useAi();
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // Typing: the tab bar goes away and the bar sits right on the keyboard; done, the tab bar comes back
  useEffect(() => { document.documentElement.classList.toggle('ai-typing', open && typing); }, [open, typing]);
  useEffect(() => () => document.documentElement.classList.remove('ai-typing'), []);
  useKeyboard(open && typing);
  // As many lines as it takes (up to five), then it scrolls
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 5 * 22 + 4)}px`;
  }, [text, open]);
  if (!open) return null;
  const busy = !!use?.busy;
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    box.current?.blur();
    if (use) use.send(t);
    else { setOpen(false); askPlanner(t); }
  };
  const lines = text.length > 30 || text.includes('\n');
  return (
    <form className={`ai-bar${lines ? ' lines' : ''}`} onSubmit={(e) => { e.preventDefault(); send(); }} role="search" aria-label="Ask the AI">
      <label htmlFor="ai-text" className="sr">{use?.placeholder || 'Ask anything'}</label>
      <textarea id="ai-text" ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={use?.placeholder || 'Ask anything'}
        autoComplete="off" enterKeyHint="send" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
      <button type="submit" aria-label="Send" disabled={!text.trim() || busy}
        onPointerDown={(e) => e.preventDefault() /* keep the keyboard up while sending */}><IconUp /></button>
    </form>
  );
}
