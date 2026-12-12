import { useEffect, useRef, useState } from 'react';
import { ApiError, tripIdeas } from '../lib/api';
import { ChatMsg, Idea } from '../lib/trips';
import { IconHeart, IconSend, IconSpark } from './Icons';
import { Picture } from './Picture';

export interface IdeasContext { start?: string; end?: string; months?: number[]; origins: string[]; people: number }

/** A short conversation that ends in a few destinations: questions with answers to tap (or type), then idea cards. */
export function IdeasChat({ context, chat, ideas, saved, onChange, onChoose, onToggleSave }: {
  context: IdeasContext; chat: ChatMsg[]; ideas: Idea[]; saved: string[];
  onChange: (chat: ChatMsg[], ideas: Idea[], title?: string) => void;
  onChoose: (idea: Idea) => void; onToggleSave: (place: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const asking = chat.length > 0 && chat[chat.length - 1].role === 'assistant' && !!chat[chat.length - 1].choices && !ideas.length;

  async function send(next: ChatMsg[], ideasNow = false) {
    setBusy(true); setError('');
    onChange(next, ideasNow ? [] : ideas);
    try {
      const got = await tripIdeas({ messages: next.map(({ role, text: t }) => ({ role, text: t })), ...context, ideas_now: ideasNow || ideas.length > 0 });
      if (got.ask) onChange([...next, { role: 'assistant', text: got.ask.question, choices: got.ask.choices }], []);
      else onChange([...next, { role: 'assistant', text: got.say || 'A few places that fit.' }], got.ideas || [], got.title || undefined);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not go through. Check the connection and try again.');
      onChange(next, ideas);
    } finally {
      setBusy(false);
    }
  }
  const answer = (t: string) => { if (t.trim() && !busy) { send([...chat, { role: 'user', text: t.trim() }]); setText(''); } };

  useEffect(() => { if (!chat.length) send([]); }, []);   // the first question
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [chat.length, ideas.length, busy]);

  const last = chat[chat.length - 1];
  return (
    <div className="ideas">
      {chat.map((m, i) => (
        <div key={i} className={`bubble ${m.role}`}>
          {m.role === 'assistant' && <span className="bubble-ico" aria-hidden="true"><IconSpark /></span>}
          <p>{m.text}</p>
        </div>
      ))}
      {asking && last.choices && !busy && (
        <div className="choices" role="group" aria-label="Answers">
          {last.choices.map((c) => <button key={c} className="chip" onClick={() => answer(c)}>{c}</button>)}
        </div>
      )}
      {busy && <div className="bubble assistant"><span className="bubble-ico" aria-hidden="true"><IconSpark /></span><p className="dots" aria-label="Thinking"><i /><i /><i /></p></div>}
      {error && <p className="small" role="alert" style={{ color: 'var(--red)', margin: '4px 2px' }}>{error} <button className="btn ghost" style={{ padding: 0, textDecoration: 'underline' }} onClick={() => send(chat)}>Try again</button></p>}
      {ideas.length > 0 && (
        <div className="idea-list">
          {ideas.map((idea) => (
            <div key={idea.place} className="card idea-card">
              <Picture name={idea.place} country={idea.kind === 'city' ? idea.country : undefined} style={{ height: 150 }} />
              <button className={`idea-save${saved.includes(idea.place) ? ' on' : ''}`} aria-pressed={saved.includes(idea.place)} aria-label={`Keep ${idea.place} on the shortlist`} onClick={() => onToggleSave(idea.place)}><IconHeart on={saved.includes(idea.place)} /></button>
              <div style={{ padding: '12px 14px 14px' }}>
                <b className="serif" style={{ display: 'block', fontSize: 21 }}>{idea.place}</b>
                <span className="small muted">{idea.kind === 'city' ? `City in ${idea.country}` : 'A trip through the country'}</span>
                <p style={{ fontSize: 13.5, margin: '8px 0 10px', lineHeight: 1.45 }}>{idea.why}</p>
                {idea.tags.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>{idea.tags.map((t) => <span key={t} className="pill" style={{ background: '#f1efe8' }}>{t}</span>)}</div>}
                <button className="btn" style={{ width: '100%' }} onClick={() => onChoose(idea)}>Go with {idea.place}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <form className="ask-bar" onSubmit={(e) => { e.preventDefault(); answer(text); }}>
        <label htmlFor="ideas-text" className="sr">Your answer</label>
        <input id="ideas-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={ideas.length ? 'Not quite? Tell me more…' : 'Or type your own answer…'} autoComplete="off" />
        <button type="submit" aria-label="Send" disabled={!text.trim() || busy}><IconSend /></button>
      </form>
      {asking && !busy && chat.filter((m) => m.role === 'user').length > 0 && (
        <button className="btn ghost" style={{ alignSelf: 'center', fontSize: 13, textDecoration: 'underline' }} onClick={() => send(chat, true)}>Skip the questions, show me ideas</button>
      )}
      <div ref={end} />
    </div>
  );
}
