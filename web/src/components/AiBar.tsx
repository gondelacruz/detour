import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Account } from '../lib/account';
import { AiCard, AiTurn, ApiError } from '../lib/api';
import { HelperTurn, NEW_TRIP_WORDS, ScreenAction, screenAsk, ScreenSpec, str, today, tripsBrief } from '../lib/screenAi';
import { useTrips } from '../lib/trips';
import { IconClose, IconExpand, IconShrink, IconSpark, IconUp } from './Icons';

/* The one AI bar of the app, as on the first app: tapping AI in the tab bar raises it above the tab bar. What is typed is about the
   screen on show: a small bubble over the bar says "Thinking…", then the answer, and the screen changes as asked (with an undo). The
   question itself is not shown; the bubble's corner button opens the whole conversation, and its cross puts it away. Holding AI down
   opens the full-screen planner, and so does asking for a whole new trip. A screen can also take the bar over entirely (the planner
   and the idea questions do). The bubble, the bar and the tab bar sit in one stack at the bottom, so the bar never covers the tab bar. */

export interface AiUse {
  placeholder: string;
  send: (text: string) => void;
  busy?: boolean;
  /** rise as soon as the screen opens */
  open?: boolean;
}
interface Held extends AiUse { token: object }
type SpecRef = { current: ScreenSpec | null };
interface AiState { open: boolean; setOpen: (open: boolean) => void; use: Held | null; take: (u: Held) => void; drop: (token: object) => void;
  /** the screens that said what they are, newest last: the newest is the one the AI is asked about */
  register: (token: object, spec: SpecRef) => void; unregister: (token: object) => void; current: () => ScreenSpec | null; specs: number }

const AiContext = createContext<AiState>({ open: false, setOpen: () => {}, use: null, take: () => {}, drop: () => {}, register: () => {}, unregister: () => {}, current: () => null, specs: 0 });
export const useAi = () => useContext(AiContext);

export function AiBarProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [use, setUse] = useState<Held | null>(null);
  const stack = useRef<{ token: object; spec: SpecRef }[]>([]);
  const [specs, setSpecs] = useState(0);
  const register = useCallback((token: object, spec: SpecRef) => { stack.current = [...stack.current.filter((x) => x.token !== token), { token, spec }]; setSpecs((n) => n + 1); }, []);
  const unregister = useCallback((token: object) => { stack.current = stack.current.filter((x) => x.token !== token); setSpecs((n) => n + 1); }, []);
  const current = useCallback(() => { for (let i = stack.current.length - 1; i >= 0; i--) { const s = stack.current[i].spec.current; if (s) return s; } return null; }, []);
  const take = useCallback((u: Held) => setUse(u), []);
  const drop = useCallback((token: object) => {
    setUse((u) => (u && u.token === token ? null : u));
    setOpen(false);
  }, []);
  const value = useMemo(() => ({ open, setOpen, use, take, drop, register, unregister, current, specs }), [open, use, take, drop, register, unregister, current, specs]);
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


/** While the calling screen is shown, the AI is asked about it: what is on it (`state`) and what it can do (`actions`). Give null
    while there is nothing to say yet. */
export function useScreenAi(spec: ScreenSpec | null) {
  const { register, unregister } = useAi();
  const ref = useRef(spec);
  ref.current = spec;
  const token = useRef({}).current;
  useEffect(() => { register(token, ref); return () => unregister(token); }, [register, unregister, token]);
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
/** A card in a few words, sent back with the conversation so the AI knows what was shown. */
export function cardWords(c: AiCard): string {
  if (c.type === 'flights') return `Flights ${c.origin} to ${c.destination}`;
  if (c.type === 'destinations' || c.type === 'meet') return `Places: ${(c.items || []).map((i: { name: string }) => i.name).slice(0, 6).join(', ')}`;
  if (c.type === 'trip') return `Trip: ${(c.stops || []).map((s: { name: string }) => s.name).join(', ')}`;
  return c.type;
}

const HELPER_KEY = 'detour.v2.helper';
const FORGET = 30 * 60 * 1000;
const loadTurns = (): HelperTurn[] => {
  try { const t: HelperTurn[] = JSON.parse(sessionStorage.getItem(HELPER_KEY) || '[]'); return t.length && Date.now() - t[t.length - 1].at < FORGET ? t : []; } catch { return []; }
};
const NOT_A_CHANGE = new Set(['open', 'open_trip', 'open_place', 'plan_new_trip']);

/** What every screen can do besides its own: open a screen, a trip or a place, or start planning a new trip */
function useEverywhere() {
  const navigate = useNavigate();
  const trips = useTrips();
  const actions: Record<string, ScreenAction> = {
    open: { does: 'Opens a screen of the app: board (the trips), explore (trip ideas), roam (a map of where to go and prices), track (flight price tracking), account, ai (the full-screen planner).', args: '{to}',
      run: (a) => { const to = str(a.to).toLowerCase(); if (!['board', 'explore', 'roam', 'track', 'account', 'ai'].includes(to)) return `There is no ${to} screen.`; navigate(`/${to}`); } },
    open_trip: { does: 'Opens one of the person\'s trips, on one of its tabs (vision, schedule, places, bookings, expenses).', args: '{id, tab?}',
      run: (a) => { const t = trips.find((x) => x.id === a.id); if (!t) return 'I could not find that trip.'; const tab = str(a.tab); navigate(`/trip/${t.id}${['schedule', 'places', 'bookings', 'expenses'].includes(tab) ? `/${tab}` : ''}`); } },
    open_place: { does: 'Opens the page of a city or a country: what it is like, flights there, prices, an itinerary.', args: '{name, kind: "city" or "country", country?}',
      run: (a) => { const name = str(a.name, 80); if (!name) return; navigate(a.kind === 'country' ? `/roam/country/${encodeURIComponent(name)}` : `/roam/city/${encodeURIComponent(name)}${str(a.country) ? `?country=${encodeURIComponent(str(a.country))}` : ''}`); } },
    plan_new_trip: { does: 'Starts planning a whole new trip with the full-screen planner, with the person\'s request.', args: '{request}',
      run: (a) => { navigate('/ai', { state: { ask: str(a.request, 1500) } }); } },
  };
  return { actions, trips: tripsBrief(trips) };
}

/** The conversation with the screen: asked, answered in the bubble, and acted on */
function useHelper() {
  const { current, setOpen } = useAi();
  const everywhere = useEverywhere();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [turns, setTurns] = useState<HelperTurn[]>(loadTurns);
  const [shown, setShown] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [full, setFull] = useState(false);
  const [undo, setUndo] = useState<null | (() => void)>(null);
  const moved = useRef(0);
  useEffect(() => { try { sessionStorage.setItem(HELPER_KEY, JSON.stringify(turns.slice(-30))); } catch { /* fine */ } }, [turns]);
  // Another screen: the bubble goes away, unless the answer itself opened it
  useEffect(() => { if (Date.now() - moved.current > 2500) { setShown(false); setFull(false); } }, [pathname]);

  async function ask(text: string) {
    if (NEW_TRIP_WORDS.test(text)) { setOpen(true); navigate('/ai', { state: { ask: text } }); return; }
    const spec = current();
    const actions = { ...everywhere.actions, ...(spec?.actions || {}) };
    const before = turns;
    setShown(true); setThinking(true); setUndo(null);
    let say = '';
    try {
      const state = { screen: spec ? spec.state() : { path: pathname }, my_trips: everywhere.trips };
      const r = await screenAsk({
        screen: spec?.screen || 'app', about: spec?.about || 'A screen of Detour, a trip planner.', state,
        actions: Object.entries(actions).map(([name, a]) => ({ name, does: a.does.slice(0, 300), args: (a.args || '').slice(0, 300) })),
        history: before.slice(-12).map((t) => ({ role: t.role, text: t.text.slice(0, 1900) })), text, today: today(),
      });
      say = r.say;
      const restore = r.actions.some((a) => !NOT_A_CHANGE.has(a.name)) ? spec?.snapshot?.() : undefined;
      const problems: string[] = [];
      let changed = 0;
      for (const a of r.actions) {
        const act = actions[a.name];
        if (!act) continue;
        try {
          if (NOT_A_CHANGE.has(a.name)) moved.current = Date.now();
          const p = await act.run(a.args || {});
          if (p) problems.push(p); else if (!NOT_A_CHANGE.has(a.name)) changed++;
        } catch { problems.push(`Something went wrong with ${a.name.replace(/_/g, ' ')}.`); }
      }
      if (changed) { try { spec?.after?.(); } catch { /* the changes stand */ } }
      if (problems.length) say = `${say} ${changed ? 'Some of it did not work' : 'That did not work'}: ${problems[0]}`.trim();
      if (changed && restore) setUndo(() => () => { restore(); setUndo(null); });
    } catch (err) {
      say = err instanceof ApiError ? err.message : 'The AI did not answer in time. Try again.';
    } finally {
      setThinking(false);
    }
    const at = Date.now();
    setTurns([...before, { role: 'user' as const, text, at }, { role: 'assistant' as const, text: say, at }].slice(-30));
  }
  const last = [...turns].reverse().find((t) => t.role === 'assistant');
  const bubble = shown ? (
    <section className={`ai-reply${thinking ? ' thinking' : ''}${full ? ' full' : ''}`} role="status" aria-live="polite">
      <header>
        <IconSpark /><span>AI</span>
        <button type="button" aria-label={full ? 'Smaller' : 'The whole conversation'} onClick={() => setFull(!full)}>{full ? <IconShrink /> : <IconExpand />}</button>
        <button type="button" aria-label="Close" onClick={() => { setShown(false); setFull(false); }}><IconClose /></button>
      </header>
      {full ? (
        <Convo turns={turns} thinking={thinking} />
      ) : (
        <p className="ai-reply-text">{thinking ? 'Thinking…' : last?.text}</p>
      )}
      {!thinking && undo && <div className="ai-reply-actions"><button type="button" onClick={undo}>Undo</button></div>}
    </section>
  ) : null;
  return { ask, busy: thinking, bubble };
}

function Convo({ turns, thinking }: { turns: HelperTurn[]; thinking: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, thinking]);
  return (
    <div className="ai-convo">
      {!turns.length && !thinking && <p className="ai-msg assistant muted">Ask anything about this screen.</p>}
      {turns.map((t, i) => <p key={i} className={`ai-msg ${t.role}`}>{t.text}</p>)}
      {thinking && <p className="ai-msg assistant ai-think">Thinking…</p>}
      <div ref={end} />
    </div>
  );
}

export function AiBar() {
  const { open, use, current, specs } = useAi();
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const helper = useHelper();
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
  void specs;
  const busy = use ? !!use.busy : helper.busy;
  const placeholder = use?.placeholder || current()?.placeholder || 'Ask anything';
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    box.current?.blur();
    if (use) use.send(t);
    else helper.ask(t);
  };
  const lines = text.length > 30 || text.includes('\n');
  return (
    <>
      <div className="ai-slot">{!use && helper.bubble}</div>
      <form className={`ai-bar${lines ? ' lines' : ''}`} onSubmit={(e) => { e.preventDefault(); send(); }} role="search" aria-label="Ask the AI">
        <label htmlFor="ai-text" className="sr">{placeholder}</label>
        <textarea id="ai-text" ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder}
          autoComplete="off" enterKeyHint="send" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="submit" aria-label="Send" disabled={!text.trim() || busy}
          onPointerDown={(e) => e.preventDefault() /* keep the keyboard up while sending */}>{busy ? <span className="ai-spin" aria-hidden="true" /> : <IconUp />}</button>
      </form>
    </>
  );
}
