import { useEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useLongPress } from '../lib/longPress';
import { AiBar, useAi } from './AiBar';
import { IconBoard, IconGlobe, IconSearch, IconSpark, IconTrend } from './Icons';

const TABS = [
  { to: '/board', label: 'Board', icon: <IconBoard /> },
  { to: '/explore', label: 'Explore', icon: <IconSearch /> },
  { to: '', label: 'AI', icon: <IconSpark /> },
  { to: '/roam', label: 'Roam', icon: <IconGlobe /> },
  { to: '/track', label: 'Track', icon: <IconTrend /> },
];

/** The frame every screen sits in: the screen itself (which draws its own top), the AI bar and the floating tab bar. */
export function Shell({ children }: { children: React.ReactNode }) {
  const ai = useAi();
  const { pathname } = useLocation();
  const onTrip = pathname.startsWith('/trip/') || pathname === '/add';
  const navigate = useNavigate();
  // AI: a tap raises the bar here (answers come over it); held down, the full-screen conversation opens
  const hold = useLongPress(() => { ai.setOpen(true); navigate('/ai'); }, 450);
  // Where the tab bar's top is, for the AI bar to sit right on it
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const set = () => { const r = el.getBoundingClientRect(); if (r.height && !document.documentElement.classList.contains('ai-typing')) document.documentElement.style.setProperty('--tabbar-top', `${Math.round(window.innerHeight - r.top)}px`); };
    set();
    // (again once the styles and fonts are in, and when the page moves under it)
    const later = [100, 600, 1500].map((ms) => window.setTimeout(set, ms));
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener('resize', set);
    return () => { later.forEach(clearTimeout); ro.disconnect(); window.removeEventListener('resize', set); };
  }, [pathname, ai.open]);
  return (
    <div className="shell">
      <main className="panel"><div className="panel-inner">{children}</div></main>
      <div className="dock">
      <AiBar />
      <nav className="tabbar" aria-label="Main" ref={bar}>
        {TABS.map((t) => t.to ? (
          <NavLink key={t.label} to={t.to} onClick={() => ai.setOpen(false)}
            className={({ isActive }) => `tab${isActive || (onTrip && t.to === '/board') ? ' on' : ''}`}>
            {t.icon}<span>{t.label}</span>
          </NavLink>
        ) : (
          <button key={t.label} type="button" className={`tab is-ai${ai.open || pathname === '/ai' ? ' on' : ''}`} aria-expanded={ai.open} title="Tap to ask here, hold for the full screen"
            {...hold.handlers} onClick={() => ai.setOpen(pathname === '/ai' || !ai.open)}>
            {t.icon}<span>{t.label}</span>
          </button>
        ))}
      </nav>
      </div>
    </div>
  );
}
