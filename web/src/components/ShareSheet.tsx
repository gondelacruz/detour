import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useAccount } from '../lib/account';
import { inviteLink, leaveTrip, newInvite, removeMember, shareTrip, stopSharing } from '../lib/sharing';
import { Trip } from '../lib/trips';
import { IconClose, IconLink } from './Icons';
import { Sheet } from './Sheet';
import { AVATARS } from '../trip/VisionBoard';
import { useToast } from './Toast';

/** Plan a trip together: a link to send, who is in, and what they changed lately. Everyone in it sees and edits the same trip. */
export function ShareSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const account = useAccount();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const s = trip.shared;
  const owner = s?.role === 'owner';
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setProblem('');
    try { await fn(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Detour could not be reached. Try again.'); }
    setBusy(false);
  };
  async function send(invite: string) {
    const url = inviteLink(invite);
    const text = `Plan "${trip.title}" with me on Detour`;
    try {
      if (navigator.share) { await navigator.share({ title: trip.title, text, url }); return; }
    } catch { /* closed the share sheet: copy instead */ }
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast(url); }
  }

  if (!account.signedIn) {
    return (
      <Sheet title="Plan it together" onClose={onClose}>
        <p className="small muted" style={{ margin: '0 0 14px' }}>Share this trip so friends see it and can change it with you: the days, places, bookings and money, all in one place.</p>
        <p className="small" style={{ margin: '0 0 14px' }}>Sharing needs a Detour account, so each person's changes reach the others.</p>
        <Link className="btn" to="/account" onClick={onClose} style={{ justifyContent: 'center', width: '100%' }}>Log in or create an account</Link>
      </Sheet>
    );
  }
  return (
    <Sheet title={s ? 'Planned together' : 'Plan it together'} onClose={onClose}>
      {!s ? (
        <>
          <p className="small muted" style={{ margin: '0 0 14px' }}>Anyone with the link can join with their Detour account. Then you all see and change the same trip: the days, places, bookings, to dos and money. Changes reach everyone within seconds.</p>
          <button className="btn" disabled={busy} style={{ width: '100%', justifyContent: 'center' }} onClick={() => run(async () => { const t = await shareTrip(trip); if (t.shared?.invite) await send(t.shared.invite); })}>
            <IconLink />{busy ? 'One moment…' : 'Make an invite link'}
          </button>
        </>
      ) : (
        <>
          {s.invite && (
            <div className="share-link">
              <span className="mono">{inviteLink(s.invite).replace(/^https?:\/\//, '')}</span>
              <button className="btn small" onClick={() => send(s.invite!)}>Send</button>
            </div>
          )}
          <span className="k" style={{ display: 'block', margin: '16px 0 6px' }}>In this trip</span>
          <div className="share-people">
            {(s.members || []).map((m, i) => (
              <div key={m.id} className="share-person">
                <span className="avatar" style={{ background: AVATARS[i % AVATARS.length], width: 30, height: 30, fontSize: 12 }}>{m.name[0]?.toUpperCase()}</span>
                <span style={{ flex: 1 }}><b>{m.you ? `${m.name} (you)` : m.name}</b><small>{m.role === 'owner' ? 'Started it' : 'Can edit'}</small></span>
                {owner && !m.you && <button className="back" aria-label={`Take ${m.name} off the trip`} onClick={() => confirm(`Take ${m.name} off this trip? They keep their own copy.`) && run(() => removeMember(trip, m.id))}><IconClose /></button>}
              </div>
            ))}
          </div>
          {!!s.activity?.length && (
            <>
              <span className="k" style={{ display: 'block', margin: '16px 0 6px' }}>Lately</span>
              <ul className="share-activity">{s.activity.slice(0, 5).map((a, i) => <li key={i}><b>{a.who}</b> {a.text}</li>)}</ul>
            </>
          )}
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 18, gap: 8, flexWrap: 'wrap' }}>
            {owner ? (
              <>
                <button className="btn ghost small" disabled={busy} onClick={() => run(() => newInvite(trip))}>New link</button>
                <button className="btn ghost small" style={{ color: 'var(--red)' }} disabled={busy} onClick={() => confirm('Stop sharing? Everyone keeps their own copy, but changes no longer reach the others.') && run(async () => { await stopSharing(trip); onClose(); })}>Stop sharing</button>
              </>
            ) : <button className="btn ghost small" style={{ color: 'var(--red)' }} disabled={busy} onClick={() => confirm('Leave this trip? You keep your own copy.') && run(async () => { await leaveTrip(trip); onClose(); })}>Leave the trip</button>}
          </div>
        </>
      )}
      {problem && <p className="acc-error" role="alert" style={{ marginTop: 10 }}>{problem}</p>}
    </Sheet>
  );
}
