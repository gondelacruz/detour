import { NavLink, useLocation } from 'react-router-dom';
import { AiBar, useAi } from './AiBar';
import { IconBoard, IconPlane, IconSearch, IconSpark, IconTrend } from './Icons';

const TABS = [
  { to: '/board', label: 'Board', icon: <IconBoard /> },
  { to: '/explore', label: 'Explore', icon: <IconSearch /> },
  { to: '', label: 'AI', icon: <IconSpark /> },
  { to: '/roam', label: 'Roam', icon: <IconPlane /> },
  { to: '/track', label: 'Track', icon: <IconTrend /> },
];

/** The frame every screen sits in: the screen itself (which draws its own top), the AI bar and the floating tab bar. */
export function Shell({ children }: { children: React.ReactNode }) {
  const ai = useAi();
  const { pathname } = useLocation();
  const onTrip = pathname.startsWith('/trip/') || pathname === '/add';
  return (
    <div className={`shell${pathname.startsWith('/trip/') ? ' under-photo' : ''}`}>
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
