import { Link } from 'react-router-dom';
import { useAccount } from '../lib/account';
import { IconUser } from './Icons';

/** The round button by a screen's title: your picture or initial, and the way to your account (or to sign in). */
export function MeButton() {
  const account = useAccount();
  const initial = account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : '';
  return (
    <Link className="me" to="/account" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
      {account.picture ? <img src={account.picture} alt="" /> : initial || <IconUser />}
    </Link>
  );
}
