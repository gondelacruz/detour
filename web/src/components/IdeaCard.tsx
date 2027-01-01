import { useEffect, useState } from 'react';
import { cityInfo, countryInfo } from '../lib/api';
import { daysBetween } from '../lib/dates';
import { countryOptions } from '../lib/plan';
import { Idea } from '../lib/trips';
import { IconClose, IconHeart } from './Icons';
import { Picture } from './Picture';

export interface IdeaStop { name: string; country?: string; from: number; to: number; highlights: string[] }

// What the trip would look like, from the city guides: the stops with their days and what to see there
const previews = new Map<string, Promise<IdeaStop[]>>();
export function previewOf(idea: Idea, dates?: { start: string; end: string }): Promise<IdeaStop[]> {
  const key = `${idea.kind}:${idea.place}:${dates?.start || ''}:${dates?.end || ''}`;
  if (!previews.has(key)) {
    const days = dates ? daysBetween(dates.start, dates.end) + 1 : 0;
    const got = idea.kind === 'city'
      ? cityInfo(idea.place).then((c) => [{ name: c.name, country: c.country, from: 1, to: days || 4, highlights: c.highlights.slice(0, 4) }])
      : countryInfo(idea.place).then((info) => {
        const options = countryOptions(info, dates);
        const pick = options.find((o) => o.id === 'B') || options[0];
        let day = 1;
        return pick.stops.map((s, i) => {
          // a stop's days run until the morning it is left; the last one keeps the day home
          const last = i === pick.stops.length - 1;
          const stop = { name: s.name, country: info.country, from: day, to: day + s.nights - (last ? 0 : 1), highlights: (info.places || []).find((p) => p.name === s.name)?.highlights.slice(0, 3) || [] };
          day += s.nights;
          return stop;
        });
      });
    previews.set(key, got.catch(() => { previews.delete(key); return []; }));
  }
  return previews.get(key)!;
}

/** An idea in the sideways row: its picture, why it fits, the days it would have, and a button to go with it. */
export function IdeaCard({ idea, dates, saved, onToggleSave, onChoose, onDismiss, onWays, busy }: {
  idea: Idea; dates?: { start: string; end: string }; saved: boolean;
  onToggleSave: () => void; onChoose: () => void; onDismiss?: () => void; onWays?: () => void; busy?: boolean;
}) {
  const written = idea.days?.length ? idea.days : null;
  const [stops, setStops] = useState<IdeaStop[] | null>(null);
  useEffect(() => {
    if (written) return;
    let live = true;
    previewOf(idea, dates).then((s) => { if (live) setStops(s); });
    return () => { live = false; };
  }, [idea.place, idea.kind, dates?.start, dates?.end, !!written]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastDay = (d: string) => Math.max(...d.split(/[-–]/).map((n) => parseInt(n, 10) || 0));
  const total = written ? Math.max(...written.map((d) => lastDay(d.days))) : stops && stops.length ? stops[stops.length - 1].to : 0;
  const country = idea.kind === 'city' ? idea.country : undefined;
  return (
    <article className="idea-card" aria-label={idea.place}>
      <div className="idea-top">
        <Picture name={idea.place} country={country} style={{ position: 'absolute', inset: 0 }} />
        <div className="idea-shade">
          <small>{idea.kind === 'city' ? idea.country : 'Country'}{total ? ` · ${total} days` : ''}</small>
          <b>{idea.place}</b>
        </div>
        <span className="idea-acts">
          {onDismiss && <button className="idea-save idea-no" aria-label={`Not ${idea.place}`} title="Not for me" onClick={onDismiss}><IconClose size={15} /></button>}
          <button className={`idea-save${saved ? ' on' : ''}`} aria-pressed={saved} aria-label={`Keep ${idea.place} on the shortlist`} onClick={onToggleSave}><IconHeart on={saved} /></button>
        </span>
      </div>
      <div className="idea-body">
        <p className="idea-why">{idea.why}</p>
        {idea.tags.length > 0 && <div className="idea-tags">{idea.tags.map((t) => <span key={t}>{t}</span>)}</div>}
        <span className="k" style={{ display: 'block', margin: '12px 0 6px' }}>The trip</span>
        {written ? (
          <ol className="idea-days idea-written">
            {written.map((d, i) => (
              <li key={i} className="idea-day">
                <Picture name={d.place || idea.place} country={idea.country} className="idea-day-pic" />
                <div>
                  <span className="idea-when">{/[-–]/.test(d.days) ? `Days ${d.days.replace('-', '–')}` : `Day ${d.days}`}{d.place && d.place !== idea.place ? ` · ${d.place}` : ''}</span>
                  <small>{d.text}</small>
                </div>
              </li>
            ))}
          </ol>
        ) : (
        <ol className="idea-days" aria-busy={!stops}>
          {!stops && [0, 1].map((i) => <li key={i} className="idea-day skeleton"><span /><div><i /><i /></div></li>)}
          {stops && !stops.length && <li className="small muted">Detour has no city guide here yet: the days are planned once you pick it.</li>}
          {stops && stops.map((s) => (
            <li key={s.name} className="idea-day">
              <Picture name={s.name} country={s.country} className="idea-day-pic" />
              <div>
                <span className="idea-when">{s.from === s.to ? `Day ${s.from}` : `Days ${s.from}–${s.to}`}</span>
                <b>{s.name}</b>
                {s.highlights.length > 0 && <small>{s.highlights.join(' · ')}</small>}
              </div>
            </li>
          ))}
        </ol>
        )}
        <div className="idea-go">
          {onWays && <button className="btn line" onClick={onWays}>Other ways</button>}
          <button className="btn" disabled={busy} onClick={onChoose}>{busy ? 'Opening…' : `Go with ${idea.place}`}</button>
        </div>
      </div>
    </article>
  );
}

/** The ideas side by side, scrolled sideways. */
export function IdeaRail({ children }: { children: React.ReactNode }) {
  return <div className="idea-rail scroll" role="list">{children}</div>;
}
