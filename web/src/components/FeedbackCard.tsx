import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { FeedbackKind, sendFeedback } from '../lib/feedback';

/** "Tell us": a problem or an idea, straight to the team. Signed out, an email to answer to is asked for (optional). */
export function FeedbackCard({ signedIn }: { signedIn: boolean }) {
  const [kind, setKind] = useState<FeedbackKind>('problem');
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim()) { setNote(kind === 'problem' ? 'Say what went wrong first.' : 'Write your idea first.'); return; }
    setBusy(true);
    try { await sendFeedback(kind, text, contact); setText(''); setNote('Thank you! It went straight to the Detour team.'); }
    catch (e) { setNote(e instanceof ApiError ? e.message : 'It could not be sent. Check the connection and try again.'); }
    finally { setBusy(false); }
  };
  return (
    <section className="card acc-card fb-card">
      <h3>Tell us</h3>
      <p className="small muted">Something broken, confusing or missing? It goes straight to the people making Detour.</p>
      <div className="chips fb-kinds" role="group" aria-label="What is it">
        {([['problem', 'Something\u2019s wrong'], ['idea', 'An idea']] as const).map(([k, label]) => (
          <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>
      <label htmlFor="fb-text" className="sr">What happened</label>
      <textarea id="fb-text" className="field" rows={4} maxLength={4000} value={text} onChange={(e) => { setText(e.target.value); setNote(''); }}
        placeholder={kind === 'problem' ? 'What happened, and where? (e.g. "The map stays grey on Roam")' : 'What would make Detour better for you?'} />
      {!signedIn && <input className="field" type="email" placeholder="Your email for an answer (optional)" value={contact} onChange={(e) => setContact(e.target.value)} />}
      <div className="acc-actions"><span className="acc-ok">{note}</span><button className="btn" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send'}</button></div>
      <p className="small muted fb-privacy"><Link to="/privacy">How Detour uses your information</Link></p>
    </section>
  );
}
