import { useEffect, useRef, useState } from 'react';
import { ApiError, tripIdeas } from '../lib/api';
import { ChatMsg, Idea } from '../lib/trips';
import { useAiBarFor } from './AiBar';
import { IdeaCard, IdeaRail } from './IdeaCard';
import { IconPlus, IconSpark } from './Icons';

export interface IdeasContext { start?: string; end?: string; months?: number[]; origins: string[]; people: number; names?: string[]; occasion?: string }

/** A short conversation that ends in a few destinations. The questions show here with answers to tap; anything else is typed in
    the app's AI bar, which rises for it. The ideas come side by side, each with its days: hearted to keep, × to turn down, and
    "More ideas" for a few different ones after them. */
export function IdeasChat({ context, chat, ideas, saved, dismissed = [], onChange, onChoose, onToggleSave, onDismiss, onWays, picking }: {
  context: IdeasContext; chat: ChatMsg[]; ideas: Idea[]; saved: string[]; dismissed?: string[];
  onChange: (chat: ChatMsg[], ideas: Idea[], title?: string) => void;
  onChoose: (idea: Idea) => void; onToggleSave: (place: string) => void; onDismiss?: (place: string) => void; onWays?: (idea: Idea) => void; picking?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const shown = ideas.filter((i) => !dismissed.includes(i.place));
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const last = chat[chat.length - 1];
  const asking = !!last && last.role === 'assistant' && !!last.choices && !ideas.length;
  const dates = context.start && context.end ? { start: context.start, end: context.end } : undefined;

  async function send(next: ChatMsg[], ideasNow = false) {
    setBusy(true); setError('');
    onChange(next, ideasNow ? [] : ideas);
    try {
      const got = await tripIdeas({ messages: next.map(({ role, text: t }) => ({ role, text: t })), ...context, ideas_now: ideasNow || ideas.length > 0, exclude: dismissed });
      if (got.ask) onChange([...next, { role: 'assistant', text: got.ask.question, choices: got.ask.choices }], []);
      else onChange([...next, { role: 'assistant', text: got.say || 'A few places that fit.' }], got.ideas || [], got.title || undefined);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not go through. Check the connection and try again.');
      onChange(next, ideas);
    } finally {
      setBusy(false);
    }
  }
  /** A few more ideas, unlike every one shown so far, after them */
  async function loadMore() {
    setMore(true); setError('');
    try {
      const got = await tripIdeas({ messages: chat.map(({ role, text: t }) => ({ role, text: t })), ...context, ideas_now: true, exclude: [...new Set([...ideas.map((i) => i.place), ...dismissed])] });
      const fresh = (got.ideas || []).filter((i) => !ideas.some((x) => x.place === i.place));
      if (!fresh.length) setError('No more ideas that fit just now. Say what else you would like in the bar below.');
      else onChange(chat, [...ideas, ...fresh]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not go through. Check the connection and try again.');
    } finally {
      setMore(false);
    }
  }
  const answer = (t: string) => { if (t.trim() && !busy) send([...chat, { role: 'user', text: t.trim() }]); };

  useAiBarFor({ placeholder: ideas.length ? 'Not quite? Say what to change…' : 'Type your own answer…', send: answer, busy, open: true });
  useEffect(() => { if (!chat.length) send([]); }, []);   // the first question
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [chat.length, ideas.length, busy]);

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
      {asking && !busy && (
        <p className="small muted" style={{ paddingLeft: 38 }}>
          Or type anything in the bar below.{chat.some((m) => m.role === 'user') && <> <button className="btn ghost" style={{ padding: 0, fontSize: 12.5, textDecoration: 'underline' }} onClick={() => send(chat, true)}>Skip to the ideas</button></>}
        </p>
      )}
      {ideas.length > 0 && (
        <IdeaRail>
          {shown.map((idea) => (
            <IdeaCard key={idea.place} idea={idea} dates={dates} saved={saved.includes(idea.place)} busy={picking === idea.place}
              onToggleSave={() => onToggleSave(idea.place)} onChoose={() => onChoose(idea)}
              onDismiss={onDismiss && (() => onDismiss(idea.place))} onWays={onWays && (() => onWays(idea))} />
          ))}
          <div className="idea-card idea-more">
            <button disabled={more || busy} onClick={loadMore}>
              {more ? <span className="dots" aria-label="Finding more"><i /><i /><i /></span> : <IconPlus size={22} />}
              <b>{more ? 'Finding more…' : 'More ideas'}</b>
              <small>{dismissed.length ? `Not ${dismissed.slice(0, 2).join(' or ')}${dismissed.length > 2 ? '…' : ''}: something else` : 'A few different places'}</small>
            </button>
          </div>
        </IdeaRail>
      )}
      {ideas.length > 0 && (
        <p className="small muted idea-hint">
          {saved.length ? `${saved.length} kept · ` : ''}Tap ♥ on the ones you like and × on the ones you don't.
        </p>
      )}
      <div ref={end} />
    </div>
  );
}
