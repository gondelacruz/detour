import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AiPanel, useAi, useAiBarFor } from '../components/AiBar';
import { ApiError } from '../lib/api';
import { applyOps, ItinOp, itineraryChat, NEW_TRIP, toDocument } from '../lib/tripAi';
import { Trip, updateTrip } from '../lib/trips';

/* The AI on a trip's page, as in the first app: what is typed in the AI bar is about this trip ("take out the touristy things, it's
   Christmas at home", "26 to 30 I'm in Galicia"), and the answer comes right over the bar with the changes it would make, to apply
   or not (a small clear change is made at once, with an undo). The page stays where it is. A whole new trip goes to the AI tab. */

interface Msg { role: 'user' | 'assistant'; text: string; hidden?: boolean }
interface Proposal { summary: string; ops: ItinOp[]; state: 'open' | 'applied' | 'dropped'; before?: Pick<Trip, 'schedule' | 'plan'> }

const keyOf = (id: string) => `detour.v2.tripai.${id}`;
const loadMsgs = (id: string): Msg[] => { try { return JSON.parse(sessionStorage.getItem(keyOf(id)) || '[]'); } catch { return []; } };

function opWords(op: ItinOp): string {
  switch (op.op) {
    case 'add': return `Day ${op.day}: ${op.item?.name}`;
    case 'remove': return op.day ? `Day ${op.day}: ${op.name}` : `${op.name}`;
    case 'move': return `${op.name} → ${op.day ? `day ${op.day}` : ''}${op.day && op.when ? ', ' : ''}${op.when ? op.when.toLowerCase() : ''}`;
    case 'title': return `Day ${op.day} is now “${op.title}”`;
    case 'place': return `Days ${op.from}${op.to && op.to !== op.from ? `–${op.to}` : ''} in ${op.name}`;
  }
}

export function TripAi({ trip }: { trip: Trip }) {
  const { slot, open } = useAi();
  const navigate = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>(() => loadMsgs(trip.id));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [chips, setChips] = useState<string[]>([]);
  const [prop, setProp] = useState<Proposal | null>(null);
  const [shown, setShown] = useState(false);
  const can = !!trip.destination && !!trip.schedule?.days.length;
  useEffect(() => { try { sessionStorage.setItem(keyOf(trip.id), JSON.stringify(msgs.slice(-20))); } catch { /* fine */ } }, [msgs, trip.id]);
  useEffect(() => { if (!open) setShown(false); }, [open]);

  const apply = (p: Proposal) => {
    const before = { schedule: trip.schedule, plan: trip.plan };
    updateTrip(trip.id, (t) => applyOps(t, p.ops));
    setProp({ ...p, state: 'applied', before });
    setMsgs((m) => [...m, { role: 'user', text: 'I applied the changes.', hidden: true }]);
  };
  const undo = (p: Proposal) => {
    if (p.before) updateTrip(trip.id, (t) => ({ ...t, schedule: p.before!.schedule, plan: p.before!.plan }));
    setProp({ ...p, state: 'dropped', before: undefined });
    setMsgs((m) => [...m, { role: 'user', text: 'I undid those changes.', hidden: true }]);
  };

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    if (NEW_TRIP.test(t)) { navigate('/ai', { state: { ask: t } }); return; }
    if (prop?.state === 'open') setProp({ ...prop, state: 'dropped' });
    const next: Msg[] = [...msgs, { role: 'user', text: t }];
    setMsgs(next); setShown(true); setBusy(true); setProblem(''); setChips([]);
    try {
      const r = await itineraryChat(toDocument(trip), next.slice(-20).map((m) => ({ role: m.role, text: m.text.slice(0, 1900) })));
      setMsgs([...next, { role: 'assistant', text: r.say || '' }]);
      setChips(r.suggestions || []);
      if (r.proposal?.ops?.length) {
        const p: Proposal = { summary: r.proposal.summary, ops: r.proposal.ops, state: 'open' };
        if (r.proposal.auto) apply(p); else setProp(p);
      } else setProp(null);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'The AI did not answer in time. Try again.');
    } finally { setBusy(false); }
  }

  useAiBarFor(can ? { placeholder: 'Change this trip…', send, busy } : null);
  if (!can || !shown || !slot) return null;
  return createPortal(
    <AiPanel title={`AI · ${trip.title}`} msgs={msgs.filter((m) => !m.hidden).slice(-6)} busy={busy} problem={problem} chips={chips} onChip={send}
      onClose={() => setShown(false)} onFull={() => navigate('/ai')}>
      {prop && prop.state !== 'dropped' && (
        <div className={`ai-prop${prop.state === 'applied' ? ' done' : ''}`}>
          <b>{prop.state === 'applied' ? 'Done: ' : ''}{prop.summary}</b>
          <ul>{prop.ops.map((o, i) => <li key={i} className={o.op}>{opWords(o)}</li>)}</ul>
          <div className="row">
            {prop.state === 'open'
              ? <><button type="button" className="no" onClick={() => setProp({ ...prop, state: 'dropped' })}>Not now</button><button type="button" className="yes" onClick={() => apply(prop)}>Apply</button></>
              : <button type="button" className="no" onClick={() => undo(prop)}>Undo</button>}
          </div>
        </div>
      )}
    </AiPanel>,
    slot,
  );
}
