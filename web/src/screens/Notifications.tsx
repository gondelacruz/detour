import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { openGuide } from '../components/Guide';
import { IconBack, IconCheck, IconPlane, IconShare, IconSpark, IconTrend } from '../components/Icons';
import { markSeen, Note, useNotes, useSeen } from '../lib/notes';

const ICONS: Record<string, JSX.Element> = { 'Flight tracker': <IconTrend />, 'To do': <IconCheck size={16} />, 'Planned together': <IconShare size={17} />, Welcome: <IconSpark /> };

/** The bell's page: what is new, newest kinds first. Opening it counts them all as seen. */
export default function Notifications() {
  const notes = useNotes();
  const seen = useSeen();
  const navigate = useNavigate();
  // Seen once they have been on screen a moment (the dots stay for this visit)
  useEffect(() => { const t = setTimeout(() => markSeen(notes.filter((n) => !n.guide).map((n) => n.key)), 1500); return () => clearTimeout(t); }, [notes.map((n) => n.key).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (n: Note) => {
    markSeen([n.key]);
    if (n.guide) { navigate('/board'); setTimeout(openGuide, 350); return; }
    if (n.to) navigate(n.to);
  };
  return (
    <div className="screen scroll notes-screen">
      <div className="screen-top">
        <div className="row" style={{ gap: 12 }}>
          <button className="round" aria-label="Back" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/board'))}><IconBack /></button>
          <div><h1>Notifications</h1></div>
        </div>
      </div>
      <div className="pad notes-list">
        {notes.map((n) => (
          <button key={n.key} className={`card note is-${n.kind}${seen[n.key] ? '' : ' is-new'}`} onClick={() => open(n)}>
            <span className="note-icon" aria-hidden="true">{ICONS[n.meta] || <IconPlane />}</span>
            <span className="note-words"><b>{n.title}</b><span>{n.text}</span><small>{n.meta}</small></span>
            {!seen[n.key] && <i className="note-dot" aria-label="New" />}
          </button>
        ))}
        {!notes.length && <p className="notes-quiet">Nothing new. Price drops on the flights you track, trips coming up with things left to book, and what friends change on trips you plan together show here.</p>}
        <button className="link-btn notes-tour" onClick={() => { navigate('/board'); setTimeout(openGuide, 350); }}>Show me the tour again</button>
      </div>
    </div>
  );
}
