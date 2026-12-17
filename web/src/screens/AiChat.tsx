import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAiBarFor } from '../components/AiBar';
import { IconSpark } from '../components/Icons';
import { MeButton } from '../components/MeButton';
import { Picture } from '../components/Picture';
import { aiChat, AiCard, AiTurn, ApiError } from '../lib/api';
import { rangeText } from '../lib/dates';
import { useAccount } from '../lib/account';

// The AI tab: a conversation with Detour's planner (the same one as the first app), here in the new app. What it finds comes as cards
// built from Detour's own numbers (real flights with a Book button, places with their price, hotels, restaurants, visas), and its
// questions come with answers to tap. Typed in the AI bar; the conversation stays for the visit.

type Msg = AiTurn & { cards?: AiCard[]; choices?: string[] };
const KEY = 'detour.v2.aichat';
const load = (): Msg[] => { try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; } };
const STARTERS = ['Where can I go for a long weekend in March?', 'Cheapest flights to Istanbul next month', 'Plan 10 days in Japan', 'A warm beach in February under €600', 'Do I need a visa for Vietnam?'];
const eur = (n?: number | null) => (n == null ? '—' : `€${Math.round(n).toLocaleString('en')}`);
const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export default function AiChat() {
  const account = useAccount();
  const [msgs, setMsgs] = useState<Msg[]>(load);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* fine */ } }, [msgs]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs.length, busy]);

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', text: t }];
    setMsgs(next); setBusy(true); setProblem('');
    const travellers = [{ name: account.name && account.name !== 'You' ? account.name : 'Me', origin: account.homeCity || '', passports: account.passports, you: true },
      ...account.friends.slice(0, 6).map((f) => ({ name: f.name, origin: f.from || '', passports: f.passports || [] }))];
    try {
      const r = await aiChat({ messages: next.slice(-20).map((m) => ({ role: m.role, text: m.text.slice(0, 1900), shown: (m.cards || []).map(cardWords).slice(0, 4) })), travellers });
      setMsgs([...next, { role: 'assistant', text: r.say || '', cards: r.cards || [], choices: r.choices || [] }]);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'The AI did not answer in time. Try again.');
    } finally {
      setBusy(false);
    }
  }
  // A question typed in the AI bar on another screen arrives with the way here
  const first = (location.state as { ask?: string } | null)?.ask;
  useEffect(() => {
    if (!first) return;
    navigate('.', { replace: true, state: null });
    send(first);
  }, [first]); // eslint-disable-line react-hooks/exhaustive-deps
  useAiBarFor({ placeholder: msgs.length ? 'Reply…' : 'Ask anything about a trip', send, busy, open: true });

  const last = msgs[msgs.length - 1];
  return (
    <div className="screen scroll aic">
      <div className="screen-top">
        <div><h1>AI</h1><p>Plans, prices, flights and visas, with Detour's numbers</p></div>
        <MeButton />
      </div>
      {!msgs.length && (
        <div className="aic-start">
          <span className="aic-ico"><IconSpark /></span>
          <p>Ask for a trip, a price, flights or a visa. Try:</p>
          {STARTERS.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}
        </div>
      )}
      <div className="aic-list">
        {msgs.map((m, i) => (
          <div key={i} className={`aic-msg ${m.role}`}>
            {m.text && <div className="aic-bubble"><Text text={m.text} /></div>}
            {(m.cards || []).map((c, k) => <Card key={k} card={c} />)}
          </div>
        ))}
        {busy && <div className="aic-msg assistant"><div className="aic-bubble aic-wait"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Thinking…</div></div>}
        {problem && <p className="aic-problem" role="alert">{problem} <button onClick={() => { const q = [...msgs].reverse().find((m) => m.role === 'user'); if (q) { setMsgs(msgs.slice(0, msgs.lastIndexOf(q))); send(q.text); } }}>Try again</button></p>}
        {!busy && last?.role === 'assistant' && (last.choices || []).length > 0 && (
          <div className="aic-choices">{last.choices!.map((c) => <button key={c} onClick={() => send(c)}>{c}</button>)}</div>
        )}
        {msgs.length > 0 && !busy && <button className="aic-new" onClick={() => { setMsgs([]); setProblem(''); }}>New conversation</button>}
        <div ref={end} className="aic-end" />
      </div>
    </div>
  );
}

/** A card in a few words, sent back with the conversation so the AI knows what was shown. */
function cardWords(c: AiCard): string {
  if (c.type === 'flights') return `Flights ${c.origin} to ${c.destination}`;
  if (c.type === 'destinations' || c.type === 'meet') return `Places: ${(c.items || []).map((i: { name: string }) => i.name).slice(0, 6).join(', ')}`;
  if (c.type === 'trip') return `Trip: ${(c.stops || []).map((s: { name: string }) => s.name).join(', ')}`;
  return c.type;
}

/** The answer's words: paragraphs, lists and **bold** */
function Text({ text }: { text: string }) {
  const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  const blocks = text.split(/\n{2,}/);
  return <>{blocks.map((b, i) => {
    const lines = b.split('\n');
    if (lines.every((l) => /^\s*([-*•]|\d+\.)\s/.test(l))) return <ul key={i}>{lines.map((l, k) => <li key={k}>{bold(l.replace(/^\s*([-*•]|\d+\.)\s/, ''))}</li>)}</ul>;
    return <p key={i}>{lines.map((l, k) => <span key={k}>{k > 0 && <br />}{bold(l)}</span>)}</p>;
  })}</>;
}

function Card({ card: c }: { card: AiCard }) {
  const navigate = useNavigate();
  const open = (url?: string | null) => url && window.open(url, '_blank', 'noopener');
  switch (c.type) {
    case 'flights':
      return (
        <div className="aic-card">
          <small className="fo-head">{c.origin} → {c.destination} · {c.return ? rangeText(c.depart, c.return) : c.depart} · per person</small>
          {(c.options || []).map((o: { price: number; carrier: string; stops: number; minutes: number; depart: number; arrive: number; hubs?: string[]; google_url?: string }, k: number) => (
            <div key={k} className="fo-opt">
              <span className="fo-times"><b>{clock(o.depart)} → {clock(o.arrive)}</b><small>{o.carrier} · {o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''}${o.hubs?.length ? ` in ${o.hubs.join(', ')}` : ''}` : 'Direct'} · {Math.floor(o.minutes / 60)}h{o.minutes % 60 ? ` ${String(o.minutes % 60).padStart(2, '0')}` : ''}</small></span>
              <span className="fo-buy"><b>{eur(o.price)}</b><button className="btn" onClick={() => open(o.google_url || c.google_url)}>Book</button></span>
            </div>
          ))}
          {c.google_url && <button className="btn line fo-all" onClick={() => open(c.google_url)}>All flights on Google Flights</button>}
        </div>
      );
    case 'destinations':
    case 'meet':
      return (
        <div className="aic-card aic-places">
          {(c.items || []).slice(0, 8).map((i: { name: string; country?: string; avg_pp_eur?: number }) => (
            <button key={i.name} onClick={() => navigate(`/roam/city/${encodeURIComponent(i.name)}`)}>
              <Picture name={i.name} country={i.country} alt="" />
              <span><b>{i.name}</b><small>{i.country}</small></span>
              <b className="aic-eur">{eur(i.avg_pp_eur)}<small>each</small></b>
            </button>
          ))}
          {c.note && <p className="small muted">{c.note}</p>}
        </div>
      );
    case 'trip':
      return (
        <div className="aic-card">
          <b className="aic-title">{(c.stops || []).map((s: { name: string; nights: number }) => `${s.name} (${s.nights})`).join(' → ')}</b>
          {(c.cost?.lines || []).map((l: { label: string; eur: number }) => <div key={l.label} className="aic-line"><span>{l.label}</span><b>{eur(l.eur)}</b></div>)}
          {c.cost?.total_eur != null && <div className="aic-line total"><span>Each, in all</span><b>{eur(c.cost.total_eur)}</b></div>}
        </div>
      );
    case 'hotels':
    case 'restaurants':
      return (
        <div className="aic-card aic-places">
          {(c.items || []).slice(0, 6).map((h: { name: string; per_night?: number; rating?: number; category?: string; type?: string; maps_url?: string; website?: string; images?: string[]; photo?: string }) => (
            <button key={h.name} onClick={() => open(h.website || h.maps_url)}>
              {(h.images?.[0] || h.photo) ? <img className="pic" src={h.images?.[0] || h.photo} alt="" loading="lazy" /> : <Picture name={h.name} alt="" />}
              <span><b>{h.name}</b><small>{[h.rating ? `★ ${h.rating}` : '', h.category || h.type].filter(Boolean).join(' · ')}</small></span>
              {h.per_night != null && <b className="aic-eur">{eur(h.per_night)}<small>a night</small></b>}
            </button>
          ))}
          {c.google_url && <button className="btn line fo-all" onClick={() => open(c.google_url)}>More on Google</button>}
        </div>
      );
    case 'visa':
      return (
        <div className="aic-card">
          <b className="aic-title">Entering {c.country || c.destination}</b>
          {(c.rows || []).map((r: { name: string; label: string; passport?: string }) => <div key={r.name} className="aic-line"><span>{r.name}{r.passport ? ` (${r.passport})` : ''}</span><b>{r.label}</b></div>)}
          {c.note && <p className="small muted">{c.note}</p>}
        </div>
      );
    default:
      return null;
  }
}
