import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { ApiError } from '../lib/api';
import { useAccount } from '../lib/account';
import { longDate } from '../lib/dates';
import { InvitePreview, invitePreview, joinTrip } from '../lib/sharing';
import { SignIn } from './Account';

/** An invitation to plan a trip together (/join/<invite>): what the trip is and who asks, then sign in if need be, and join. */
export default function JoinTrip() {
  const { invite = '' } = useParams();
  const account = useAccount();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    invitePreview(invite).then(setPreview).catch((e) => setProblem(e instanceof ApiError ? e.message : 'Detour could not be reached. Try again in a moment.'));
  }, [invite]);
  async function join() {
    setBusy(true); setProblem('');
    try {
      const t = await joinTrip(invite, { name: account.name, from: account.homeCity, passports: account.passports, visas: account.visas });
      navigate(`/trip/${t.id}`, { replace: true });
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not join just now. Try again.');
      setBusy(false);
    }
  }
  const place = preview?.stops[0];
  return (
    <div className="screen scroll join">
      <div className="screen-top"><div><h1>Plan together</h1><p>{preview ? `${preview.owner} invited you to a trip` : problem ? '' : 'One moment…'}</p></div></div>
      <div className="pad">
        {preview && (
          <div className="card join-card">
            {place && <Picture name={place} alt="" className="join-pic" />}
            <div className="join-txt">
              <b className="serif">{preview.title}</b>
              <span className="small muted">{[preview.stops.slice(0, 4).join(' → '), preview.depart ? `from ${longDate(preview.depart)}` : '', `${preview.people} ${preview.people === 1 ? 'person' : 'people'} in it`].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
        )}
        {problem && <p className="acc-error" role="alert" style={{ marginTop: 12 }}>{problem}</p>}
        {preview && account.ready && (account.signedIn ? (
          <button className="btn big" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} disabled={busy} onClick={join}>{busy ? 'Joining…' : `Join ${preview.owner}'s trip`}</button>
        ) : (
          <>
            <p className="small" style={{ margin: '16px 2px 0' }}>Log in or create a free account to join. Then the trip is on your Board, and what any of you change reaches the others.</p>
            <div className="join-sign"><SignIn /></div>
          </>
        ))}
      </div>
    </div>
  );
}
