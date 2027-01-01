import { useEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useLongPress } from '../lib/longPress';
import { AiBar, useAi } from './AiBar';
import { SaveNotice } from './SaveNotice';
import { IconBoard, IconGlobe, IconPlus, IconSearch, IconSpark, IconTrend } from './Icons';

const TABS = [
  { to: '/board', label: 'Board', icon: <IconBoard /> },
  { to: '/explore', label: 'Explore', icon: <IconSearch /> },
  { to: '', label: 'AI', icon: <IconSpark /> },
  { to: '/roam', label: 'Roam', icon: <IconGlobe /> },
  { to: '/track', label: 'Track', icon: <IconTrend /> },
];

/** The frame every screen sits in: the screen itself (which draws its own top), the AI bar and the floating tab bar. On a laptop
    the tab bar becomes a menu down the left (the rail), and the AI bar sits at the foot of the page beside it. */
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
    const set = () => {
      const r = el.getBoundingClientRect();
      if (document.documentElement.classList.contains('ai-typing')) return;
      // On a laptop the tab bar is hidden (the rail is the menu): the AI bar sits on the bottom of the page
      document.documentElement.style.setProperty('--tabbar-top', r.height ? `${Math.round(window.innerHeight - r.top)}px` : '14px');
    };
    set();
    // (again once the styles and fonts are in, and when the page moves under it)
    const later = [100, 600, 1500].map((ms) => window.setTimeout(set, ms));
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener('resize', set);
    return () => { later.forEach(clearTimeout); ro.disconnect(); window.removeEventListener('resize', set); };
  }, [pathname, ai.open]);
  const tab = (t: typeof TABS[number], cls: string) => t.to ? (
    <NavLink key={t.label} to={t.to} onClick={() => ai.setOpen(false)}
      className={({ isActive }) => `${cls}${isActive || (onTrip && t.to === '/board') ? ' on' : ''}`}>
      {t.icon}<span>{t.label}</span>
    </NavLink>
  ) : (
    <button key={t.label} type="button" className={`${cls} is-ai${ai.open || pathname === '/ai' ? ' on' : ''}`} aria-expanded={ai.open} title="Click to ask here, hold for the full screen"
      {...hold.handlers} onClick={() => ai.setOpen(pathname === '/ai' || !ai.open)}>
      {t.icon}<span>{cls === 'rail-item' ? 'Ask AI' : t.label}</span>
    </button>
  );
  return (
    <div className="shell">
      <aside className="rail" aria-label="Menu">
        <NavLink to="/board" className="rail-logo" aria-label="Detour, your trips">Detour<i /></NavLink>
        <nav className="rail-nav" aria-label="Main">{TABS.map((t) => tab(t, 'rail-item'))}</nav>
        <NavLink to="/ai" className="rail-item rail-chat" onClick={() => ai.setOpen(false)}><IconSpark /><span>Plan with AI</span></NavLink>
        <NavLink to="/add" className="btn rail-add"><IconPlus size={16} />Add a trip</NavLink>
      </aside>
      <main className="panel"><SaveNotice /><div className="panel-inner">{children}</div></main>
      <div className="dock">
      <AiBar />
      <nav className="tabbar" aria-label="Main" ref={bar}>{TABS.map((t) => tab(t, 'tab'))}</nav>
      </div>
    </div>
  );
}
