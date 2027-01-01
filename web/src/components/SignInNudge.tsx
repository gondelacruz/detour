import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAccount } from '../lib/account';
import { useTrips } from '../lib/trips';

const KEY = 'detour.v2.nudge';          // when "Later" was tapped
const AGAIN_DAYS = 14;

/** On the Board, for someone with trips and no account: they live only in this browser until they sign in */
export function SignInNudge() {
  const account = useAccount();
  const trips = useTrips();
  const [later, setLater] = useState(() => { try { return Number(localStorage.getItem(KEY) || 0); } catch { return 0; } });
  if (!account.ready || account.signedIn || !trips.length || Date.now() - later < AGAIN_DAYS * 86400000) return null;
  const n = trips.length;
  return (
    <div className="card nudge" role="note">
      <div>
        <b>{n === 1 ? 'Your trip is' : `Your ${n} trips are`} only on this device</b>
        <p className="small muted">Make a free account to keep {n === 1 ? 'it' : 'them'} safe and see {n === 1 ? 'it' : 'them'} on your phone and laptop.</p>
      </div>
      <div className="nudge-acts">
        <Link className="btn small" to="/account">Make an account</Link>
        <button className="btn ghost small" onClick={() => { const t = Date.now(); try { localStorage.setItem(KEY, String(t)); } catch { /* fine */ } setLater(t); }}>Later</button>
      </div>
    </div>
  );
}
