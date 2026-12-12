import { useState } from 'react';
import { IconHeart, IconPin, IconSpark } from '../components/Icons';
import { IdeasChat } from '../components/IdeasChat';
import { Picture } from '../components/Picture';
import { useToast } from '../components/Toast';
import { cityInfo, PlaceHit, searchPlaces } from '../lib/api';
import { withDestination } from '../lib/destination';
import { MONTHS_SHORT } from '../lib/dates';
import { Idea, Trip, updateTrip } from '../lib/trips';
import { Options, TypePlace } from '../screens/AddTrip';

/** A trip with no destination yet: the shortlist from the conversation, more ideas, or the place typed in. */
export function FindDestination({ trip }: { trip: Trip }) {
  const toast = useToast();
  const vibe = trip.vibe || { regions: [], feelings: [] };
  const ideas = vibe.ideas || [];
  const saved = vibe.saved || [];
  const shortlist = saved.length ? [...ideas.filter((i) => saved.includes(i.place)), ...ideas.filter((i) => !saved.includes(i.place))] : ideas;
  const [chatting, setChatting] = useState(!ideas.length);
  const [typing, setTyping] = useState(false);
  const [country, setCountry] = useState<PlaceHit | null>(null);
  const [busy, setBusy] = useState('');
  const setVibe = (patch: Partial<NonNullable<Trip['vibe']>>) => updateTrip(trip.id, (t) => ({ ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ...patch } }));

  async function take(hit: PlaceHit) {
    if (hit.kind === 'country') { setCountry(hit); return; }
    setBusy(hit.name);
    const info = await cityInfo(hit.name).catch(() => null);
    setBusy('');
    updateTrip(trip.id, (t) => withDestination(t, hit, { city: info }));
    toast(`${hit.name} it is`);
  }
  async function choose(idea: Idea) {
    setBusy(idea.place);
    const hits = await searchPlaces(idea.place).catch(() => []);
    setBusy('');
    const hit = hits.find((h) => h.kind === idea.kind && h.country === idea.country) || hits.find((h) => h.name === idea.place);
    if (!hit) { toast(`Couldn't find ${idea.place}. Type it instead.`); setTyping(true); return; }
    take(hit);
  }
  const people = trip.people;
  const context = {
    start: trip.dates?.start, end: trip.dates?.end,
    months: (trip.dateLimits?.months || []).map((m) => MONTHS_SHORT.indexOf(m) + 1).filter((n) => n > 0),
    origins: people.map((p) => p.from).filter(Boolean) as string[], people: people.length,
  };

  return (
    <section className="find-dest" aria-label="Where to?">
      <div className="between" style={{ alignItems: 'flex-end', marginBottom: 10 }}>
        <span>
          <span className="k" style={{ color: 'var(--green)' }}>No destination yet</span>
          <h2 className="serif" style={{ fontSize: 26, lineHeight: 1.1, marginTop: 2 }}>Where to?</h2>
        </span>
        <button className="btn line" style={{ padding: '7px 12px', fontSize: 13 }} onClick={() => setTyping(!typing)}><IconPin />I know where</button>
      </div>
      {typing && (
        <div className="card" style={{ padding: '4px 14px 14px', marginBottom: 12 }}>
          <TypePlace onPick={(h) => { setTyping(false); take(h); }} />
        </div>
      )}
      {shortlist.length > 0 && (
        <>
          <p className="small muted" style={{ margin: '0 2px 10px' }}>{saved.length ? `Your favourites first. Tap the heart to keep one, or go with one.` : 'Ideas from your answers. Tap the heart to keep one, or go with one.'}</p>
          <div className="shortlist scroll">
            {shortlist.map((idea) => (
              <div key={idea.place} className="card short-card">
                <Picture name={idea.place} country={idea.kind === 'city' ? idea.country : undefined} style={{ height: 128 }} />
                <button className={`idea-save${saved.includes(idea.place) ? ' on' : ''}`} aria-pressed={saved.includes(idea.place)} aria-label={`Keep ${idea.place}`}
                  onClick={() => setVibe({ saved: saved.includes(idea.place) ? saved.filter((x) => x !== idea.place) : [...saved, idea.place] })}><IconHeart on={saved.includes(idea.place)} /></button>
                <div style={{ padding: '10px 12px 12px', display: 'flex', flexDirection: 'column', flex: 1 }}>
                  <b className="serif" style={{ fontSize: 19 }}>{idea.place}</b>
                  <span className="small muted" style={{ flex: 1, margin: '4px 0 10px', lineHeight: 1.4 }}>{idea.why}</span>
                  <button className="btn" style={{ padding: '9px 12px', fontSize: 13 }} disabled={!!busy} onClick={() => choose(idea)}>{busy === idea.place ? 'Opening…' : `Go with ${idea.place}`}</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {chatting ? (
        <div className="card" style={{ padding: 14, marginTop: 12, background: '#fbfaf6' }}>
          <IdeasChat context={context} chat={vibe.chat || []} ideas={[]} saved={saved}
            onChange={(chat, found, title) => {
              if (!found.length) { setVibe({ chat }); return; }
              const known = new Set(ideas.map((i) => i.place));
              setVibe({ chat, ideas: [...found.filter((i) => !known.has(i.place)), ...ideas].slice(0, 12) });
              if (title && /\?$/.test(trip.title)) updateTrip(trip.id, (t) => ({ ...t, title }));
              setChatting(false);
              toast(`${found.length} ideas added to the shortlist`);
            }}
            onToggleSave={() => {}} onChoose={choose} />
        </div>
      ) : (
        <button className="find-more" onClick={() => setChatting(true)}><IconSpark />{ideas.length ? 'Not feeling these? Get more ideas' : 'Find a destination with AI'}</button>
      )}
      {country && (
        <div className="sheet-back" onClick={() => setCountry(null)}>
          <div className="sheet scroll" role="dialog" aria-label={`A ${country.name} trip`} onClick={(e) => e.stopPropagation()}>
            <Options hit={country} dates={trip.dates} onBuild={(option, info) => {
              updateTrip(trip.id, (t) => withDestination(t, country, { option, info }));
              setCountry(null);
              toast(`${country.name} it is`);
            }} />
          </div>
        </div>
      )}
    </section>
  );
}
