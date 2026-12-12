import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAccount } from '../lib/account';
import { IconBell, IconBoard, IconPlane, IconSearch, IconSpark, IconTrend, IconUser } from './Icons';
import { useToast } from './Toast';

const TABS = [
  { to: '/board', label: 'Board', icon: <IconBoard /> },
  { to: '/explore', label: 'Explore', icon: <IconSearch /> },
  { to: '/ai', label: 'AI', icon: <IconSpark /> },
  { to: '/roam', label: 'Roam', icon: <IconPlane /> },
  { to: '/track', label: 'Track', icon: <IconTrend /> },
];

/** The green header with the logo and the account button, the panel the screen sits in, and the tab bar. */
export function Shell({ children, tabs = true }: { children: React.ReactNode; tabs?: boolean }) {
  const account = useAccount();
  const toast = useToast();
  const { pathname } = useLocation();
  const onTrip = pathname.startsWith('/trip/');
  return (
    <div className="shell">
      <header className="top">
        <Link to="/board" className="logo" aria-label="Detour, the Board">DETOUR</Link>
        <div className="top-actions">
          <button className="round-btn soft" aria-label="Notifications" onClick={() => toast('Nothing new. Changes to your trips will show here.')}><IconBell /></button>
          <a className="round-btn" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'} href="/#account/profile"><IconUser /></a>
        </div>
      </header>
      <main className="panel"><div className="panel-inner">{children}</div></main>
      {tabs && (
        <nav className="tabbar" aria-label="Main">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab${isActive || (onTrip && t.to === '/board') ? ' on' : ''}`}>
              {t.icon}<span>{t.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
