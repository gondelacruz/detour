import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Account, useAccount } from '../lib/account';
import { aiChat, AiCard, AiTurn, ApiError } from '../lib/api';
import { PLANNING } from '../lib/tripAi';
import { IconClose, IconExpand, IconUp } from './Icons';

/* The one AI bar of the app, as on the first app: tapping AI in the tab bar raises it above the tab bar, and what is asked is answered
   right there, in a small panel over the bar, without leaving the screen. Holding AI down opens the full-screen conversation (the AI
   tab), and so does asking for a whole new trip. A screen can take the bar over (a trip does: what is typed changes that trip, and
   its panel shows the changes to apply). The bar, its panel and the tab bar sit in one stack at the bottom, so the bar can never
   cover the tab bar. */

export interface AiUse {
  placeholder: string;
  send: (text: string) => void;
  busy?: boolean;
  /** rise as soon as the screen opens */
  open?: boolean;
}
interface Held extends AiUse { token: object }
interface AiState { open: boolean; setOpen: (open: boolean) => void; use: Held | null; take: (u: Held) => void; drop: (token: object) => void;
  /** where a screen draws its own panel over the bar (with a portal) */
  slot: HTMLElement | null; setSlot: (el: HTMLElement | null) => void }

const AiContext = createContext<AiState>({ open: false, setOpen: () => {}, use: null, take: () => {}, drop: () => {}, slot: null, setSlot: () => {} });
export const useAi = () => useContext(AiContext);

export function AiBarProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [use, setUse] = useState<Held | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const take = useCallback((u: Held) => setUse(u), []);
  const drop = useCallback((token: object) => {
    setUse((u) => (u && u.token === token ? null : u));
    setOpen(false);
  }, []);
  const value = useMemo(() => ({ open, setOpen, use, take, drop, slot, setSlot }), [open, use, take, drop, slot]);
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

/** Who is travelling, for the planner: the account's person and up to six friends */
export function plannerTravellers(account: Account) {
  return [{ name: account.name && account.name !== 'You' ? account.name : 'Me', origin: account.homeCity || '', passports: account.passports, you: true },
    ...account.friends.slice(0, 6).map((f) => ({ name: f.name, origin: f.from || '', passports: f.passports || [] }))];
}
export type ChatMsg = AiTurn & { cards?: AiCard[]; choices?: string[] };
export const CHAT_KEY = 'detour.v2.aichat';
export const loadChat = (): ChatMsg[] => { try { return JSON.parse(sessionStorage.getItem(CHAT_KEY) || '[]'); } catch { return []; } };
const saveChat = (m: ChatMsg[]) => { try { sessionStorage.setItem(CHAT_KEY, JSON.stringify(m.slice(-30))); } catch { /* fine */ } };
/** A card in a few words, sent back with the conversation so the AI knows what was shown. */
export function cardWords(c: AiCard): string {
  if (c.type === 'flights') return `Flights ${c.origin} to ${c.destination}`;
  if (c.type === 'destinations' || c.type === 'meet') return `Places: ${(c.items || []).map((i: { name: string }) => i.name).slice(0, 6).join(', ')}`;
  if (c.type === 'trip') return `Trip: ${(c.stops || []).map((s: { name: string }) => s.name).join(', ')}`;
  return c.type;
}

/** The small panel over the bar: the conversation so far (the newest at the bottom), answers to tap, and whatever the screen adds
    (a trip's changes to apply). */
export function AiPanel({ title, msgs, busy, problem, chips, onChip, children, onClose, onFull }: {
  title: string; msgs: { role: 'user' | 'assistant'; text: string }[]; busy?: boolean; problem?: string; chips?: string[]; onChip?: (c: string) => void;
  children?: React.ReactNode; onClose: () => void; onFull?: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // The newest answer shows from its first line; a question waiting for its answer, at the bottom
  useEffect(() => {
    const box = list.current, last = box?.querySelector<HTMLElement>('.ai-msg:last-of-type');
    if (box && last && !busy && last.classList.contains('assistant')) box.scrollTop = last.offsetTop - box.offsetTop - 4;
    else end.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length, busy]);
  return (
    <section className="ai-panel" aria-live="polite" aria-label={title}>
      <header>
        <small>{title}</small>
        {onFull && <button type="button" aria-label="Full screen" onClick={onFull}><IconExpand /></button>}
        <button type="button" aria-label="Close" onClick={onClose}><IconClose /></button>
      </header>
      <div className="ai-panel-list" ref={list}>
        {msgs.slice(-8).map((m, i) => <p key={i} className={`ai-msg ${m.role}`}>{m.text}</p>)}
        {busy && <p className="ai-msg assistant ai-wait"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Thinking…</p>}
        {problem && <p className="ai-msg problem" role="alert">{problem}</p>}
        {children}
        {!busy && chips && chips.length > 0 && <div className="ai-chips">{chips.map((c) => <button type="button" key={c} onClick={() => onChip?.(c)}>{c}</button>)}</div>}
        <div ref={end} />
      </div>
    </section>
  );
}

/** The conversation with the planner when no screen has the bar: answered in the panel; a new trip, or an answer with things to look
    at (flights, places, a plan), goes on in the full-screen AI tab, where the same conversation carries on. */
function usePlannerInline() {
  const account = useAccount();
  const navigate = useNavigate();
  const { open, setOpen } = useAi();
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { if (!open) setShown(false); }, [open]);
  const full = (ask?: string) => { setShown(false); setOpen(true); navigate('/ai', ask ? { state: { ask } } : undefined); };
  async function send(t: string) {
    if (PLANNING.test(t)) { full(t); return; }
    const before = loadChat();
    const next: ChatMsg[] = [...before, { role: 'user', text: t }];
    saveChat(next); setMsgs(next); setShown(true); setBusy(true); setProblem('');
    try {
      const r = await aiChat({ messages: next.slice(-20).map((m) => ({ role: m.role, text: m.text.slice(0, 1900), shown: (m.cards || []).map(cardWords).slice(0, 4) })), travellers: plannerTravellers(account) });
      const done: ChatMsg[] = [...next, { role: 'assistant', text: r.say || '', cards: r.cards || [], choices: r.choices || [] }];
      saveChat(done); setMsgs(done);
      if ((r.cards || []).length) full();
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'The AI did not answer in time. Try again.');
    } finally { setBusy(false); }
  }
  const last = msgs[msgs.length - 1];
  const panel = shown ? (
    <AiPanel title="AI" msgs={msgs.slice(-6)} busy={busy} problem={problem} chips={last?.role === 'assistant' ? last.choices : []} onChip={send}
      onClose={() => setShown(false)} onFull={() => full()} />
  ) : null;
  return { send, busy, panel };
}

export function AiBar() {
  const { open, use, setSlot } = useAi();
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const planner = usePlannerInline();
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
  const busy = use ? !!use.busy : planner.busy;
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    box.current?.blur();
    if (use) use.send(t);
    else planner.send(t);
  };
  const lines = text.length > 30 || text.includes('\n');
  return (
    <>
      <div className="ai-slot" ref={setSlot}>{!use && planner.panel}</div>
      <form className={`ai-bar${lines ? ' lines' : ''}`} onSubmit={(e) => { e.preventDefault(); send(); }} role="search" aria-label="Ask the AI">
        <label htmlFor="ai-text" className="sr">{use?.placeholder || 'Ask anything'}</label>
        <textarea id="ai-text" ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={use?.placeholder || 'Ask anything'}
          autoComplete="off" enterKeyHint="send" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="submit" aria-label="Send" disabled={!text.trim() || busy}
          onPointerDown={(e) => e.preventDefault() /* keep the keyboard up while sending */}>{busy ? <span className="ai-spin" aria-hidden="true" /> : <IconUp />}</button>
      </form>
    </>
  );
}
