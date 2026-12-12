// Line icons, drawn with currentColor. Decorative: the button or link around them carries the name.
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export const IconBoard = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><rect x="4" y="4" width="16" height="12" rx="3" /><path d="M8 20h8" /></svg>;
export const IconSearch = ({ size = 22 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" {...P}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>;
export const IconSpark = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 16v4M17 18h4" /></svg>;
export const IconPlane = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><path d="M21 3 3 10.5l7 2.5 2.5 7z" /><path d="m10 13 5-5" /></svg>;
export const IconTrend = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></svg>;
export const IconBell = () => <svg width="19" height="19" viewBox="0 0 24 24" {...P}><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
export const IconUser = () => <svg width="19" height="19" viewBox="0 0 24 24" {...P}><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20.5c1.4-3.6 4.1-5.5 7.5-5.5s6.1 1.9 7.5 5.5" /></svg>;
export const IconBack = () => <svg width="18" height="18" viewBox="0 0 24 24" {...P}><path d="M15 5l-7 7 7 7" /></svg>;
export const IconCal = () => <svg width="15" height="15" viewBox="0 0 24 24" {...P}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
export const IconList = () => <svg width="15" height="15" viewBox="0 0 24 24" {...P}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>;
export const IconPin = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>;
export const IconSun = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
export const IconClock = () => <svg width="22" height="22" viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const IconPencil = () => <svg width="15" height="15" viewBox="0 0 24 24" {...P}><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>;
