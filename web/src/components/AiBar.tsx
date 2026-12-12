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

export function AiBar() {
  const { open, use, setOpen } = useAi();
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  if (!open) return null;
  const busy = !!use?.busy;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    box.current?.blur();
    if (use) use.send(t);
    else { setOpen(false); askPlanner(t); }
  };
  return (
    <form className="ai-bar" onSubmit={submit} role="search" aria-label="Ask the AI">
      <label htmlFor="ai-text" className="sr">{use?.placeholder || 'Ask anything'}</label>
      <input id="ai-text" ref={box} value={text} onChange={(e) => setText(e.target.value)} placeholder={use?.placeholder || 'Ask anything'} autoComplete="off" enterKeyHint="send" />
      <button type="submit" aria-label="Send" disabled={!text.trim() || busy}><IconUp /></button>
    </form>
  );
}
