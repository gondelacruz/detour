import { IconCards, IconGrid, IconList, IconCal, IconMap } from './Icons';
import { Sheet } from './Sheet';

// How a screen's trips are shown, chosen from a sheet the way a vision board's layout is: a little drawing of each.

export interface ViewOption<V extends string> { id: V; title: string; line: string; demo: React.ReactNode; off?: string }

export function ViewPicker<V extends string>({ title, view, options, onPick, onClose }: {
  title: string; view: V; options: ViewOption<V>[]; onPick: (v: V) => void; onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className={`lp-grid ex-lp n${options.length}`}>
        {options.map((o) => (
          <button key={o.id} className={`lp ${view === o.id ? 'on' : ''}`} aria-pressed={view === o.id} disabled={!!o.off} onClick={() => onPick(o.id)}>
            <span className={`lp-demo ex-demo ${o.id}`} aria-hidden="true">{o.demo}</span>
            <b>{o.title}</b>
            <small>{o.off || o.line}</small>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** The button by a screen's title that opens the picker, showing the view in use */
export function ViewButton({ view, onClick }: { view: string; onClick: () => void }) {
  const Icon = view === 'cards' ? IconCards : view === 'list' ? IconList : view === 'calendar' ? IconCal : view === 'map' ? IconMap : IconGrid;
  return <button className="ex-view" aria-label="Change the view" onClick={onClick}><Icon /></button>;
}
