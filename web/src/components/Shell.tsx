import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAccount } from '../lib/account';
import { AiBar, useAi } from './AiBar';
import { IconBell, IconBoard, IconPlane, IconSearch, IconSpark, IconTrend, IconUser } from './Icons';
import { useToast } from './Toast';

const TABS = [
  { to: '/board', label: 'Board', icon: <IconBoard /> },
  { to: '/explore', label: 'Explore', icon: <IconSearch /> },
  { to: '', label: 'AI', icon: <IconSpark /> },
  { to: '/roam', label: 'Roam', icon: <IconPlane /> },
  { to: '/track', label: 'Track', icon: <IconTrend /> },
];

/** The green header with the logo and the account button, the panel the screen sits in, the AI bar and the tab bar, which is
    always there, as on the current site. */
export function Shell({ children }: { children: React.ReactNode }) {
  const account = useAccount();
  const toast = useToast();
  const ai = useAi();
  const { pathname } = useLocation();
  const onTrip = pathname.startsWith('/trip/') || pathname === '/add';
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
      <AiBar />
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => t.to ? (
          <NavLink key={t.label} to={t.to} onClick={() => ai.setOpen(false)}
            className={({ isActive }) => `tab${isActive || (onTrip && t.to === '/board') ? ' on' : ''}`}>
            {t.icon}<span>{t.label}</span>
          </NavLink>
        ) : (
          <button key={t.label} type="button" className={`tab is-ai${ai.open ? ' on' : ''}`} aria-expanded={ai.open} onClick={() => ai.setOpen(!ai.open)}>
            {t.icon}<span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
