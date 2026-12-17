import { Link } from 'react-router-dom';
import { useAccount } from '../lib/account';
import { useUnseen } from '../lib/notes';
import { IconBell, IconUser } from './Icons';

/** By a screen's title: the bell (what is new, no background, a count when there is something not opened) and the round
    button with your picture or initial, the way to your account (or to sign in). */
export function MeButton() {
  const account = useAccount();
  const unseen = useUnseen();
  const initial = account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : '';
  return (
    <span className="me-row">
      <Link className="bell" to="/notifications" aria-label={unseen ? `Notifications: ${unseen} new` : 'Notifications'}>
        <IconBell />{unseen > 0 && <i className="bell-n">{unseen > 9 ? '9+' : unseen}</i>}
      </Link>
      <Link className="me" to="/account" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
        {account.picture ? <img src={account.picture} alt="" /> : initial || <IconUser />}
      </Link>
    </span>
  );
}
