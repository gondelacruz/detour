import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { retrySaving, useSaveState } from '../lib/trips';

const WAIT = 8000;     // a failed try is often fixed by the next one: say nothing for the first few seconds

/** A line at the top of the screen while something is not saved: no connection, a trip too big for the account, or a full
    browser. Nothing shows while everything is saved. */
export function SaveNotice() {
  const s = useSaveState();
  const [, tick] = useState(0);
  const waiting = s.failingSince ? WAIT - (Date.now() - s.failingSince) : 0;
  useEffect(() => {
    if (waiting <= 0) return undefined;
    const t = setTimeout(() => tick((n) => n + 1), waiting + 50);
    return () => clearTimeout(t);
  }, [waiting]);

  let text = '';
  let action: JSX.Element | null = null;
  if (s.refused.length) {
    const name = s.refused.length === 1 ? `“${s.refused[0]}” is` : `${s.refused.length} trips are`;
    text = `${name} too big to save to your account. Remove some photos or files from it; it stays on this device meanwhile.`;
  } else if (s.unsaved && s.failingSince && waiting <= 0) {
    text = `${s.unsaved === 1 ? '1 trip isn\u2019t' : `${s.unsaved} trips aren\u2019t`} saved to your account yet. ${s.unsaved === 1 ? 'It\u2019s' : 'They\u2019re'} safe on this device, and Detour keeps trying.`;
    action = <button className="save-act" onClick={retrySaving}>Try now</button>;
  } else if (s.localFull && !s.signedIn) {
    text = 'This browser is out of space, so your latest changes may not be kept.';
    action = <Link className="save-act" to="/account">Sign in to keep them</Link>;
  }
  if (!text) return null;
  return <div className="save-notice" role="status"><span>{text}</span>{action}</div>;
}
