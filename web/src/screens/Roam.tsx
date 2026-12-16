import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconClose, IconNext, IconUser } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import { ApiError, CityInfo, cityInfo, CountryInfo, countryInfo, exploreAsk, searchPlaces } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { useWhereIs } from '../lib/geo';
import { countryPictures, picturesOf } from '../lib/pictures';
import { Idea, updateTrip, useTrips } from '../lib/trips';

// Roam: the world map under one search bar, to wander. Tap any country or city on the map to see what it is like (pictures, the
// weather next month, what a day costs, what to do or where to go), or search: a place flies the map there, a question ("beaches in
// March", "cheap places near Madrid") marks the countries that answer it. From any place: find trips there on Explore, plan a trip,
// or add it to a trip that is still choosing where to go.

type Place = { name: string; kind: 'city' | 'country'; country?: string };
const NEXT_MONTH = (new Date().getMonth() + 1) % 12 + 1;

export default function Roam() {
  const account = useAccount();
  const trips = useTrips();
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState('');
  const [marked, setMarked] = useState<string[]>([]);          // the countries answering a question
  const [spot, setSpot] = useState<(Place & { lat: number; lon: number }) | null>(null);   // a place searched for
  const [open, setOpen] = useState<Place | null>(null);
  const where = useWhereIs(marked);

  const pins: MapPin[] = useMemo(() => {
    if (spot) return [{ key: `${spot.kind}:${spot.name}`, lat: spot.lat, lon: spot.lon, label: spot.name, picture: spot.name, country: spot.country }];
    return marked.filter((n) => where[n]).map((n) => ({ key: `country:${n}`, lat: where[n]!.lat, lon: where[n]!.lon, label: n, picture: n }));
  }, [spot, marked, where]);

  async function submit() {
    const t = text.trim();
    if (!t || busy) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setBusy(true); setSay('');
    try {
      // A place by its name flies there; anything else is a question for the AI
      const hit = (await searchPlaces(t).catch(() => [])).find((h) => h.name.toLowerCase() === t.toLowerCase());
      if (hit) {
        setMarked([]); setSpot({ name: hit.name, kind: hit.kind, country: hit.country, lat: hit.lat, lon: hit.lon });
        setOpen({ name: hit.name, kind: hit.kind, country: hit.country });
      } else {
        const got = await exploreAsk(t, home ? [home] : []);
        setSpot(null); setMarked(got.countries);
        setSay(got.say.replace(/ They are marked in blue\.?/, '') || (got.countries.length ? '' : 'Nothing to mark for that. Try a place or a kind of trip.'));
      }
      setText('');
    } catch (err) {
      setSay(err instanceof ApiError ? err.message : 'Couldn’t look just now. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }
  const clear = () => { setMarked([]); setSpot(null); setSay(''); };

  return (
    <div className="screen roam">
      <div className="screen-top">
        <div><h1>Roam</h1><p>Tap anywhere on the map, or search</p></div>
        <a className="me" href="/#account/profile" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
          {account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : <IconUser />}
        </a>
      </div>
      <RoamBar text={text} setText={setText} onSubmit={submit} busy={busy} />
      <div className="ex-world">
        <TripMap center={{ lat: 28, lon: 12 }} pins={pins} height={400} maxZoom={pins.length === 1 ? (spot?.kind === 'city' ? 9 : 4.5) : pins.length ? 4 : 1.25}
          gestures="full" labels={false} numbers={false} line={false} padBottom={70}
          onPin={(key) => { const [kind, name] = key.split(/:(.*)/); setOpen({ name, kind: kind as Place['kind'], country: spot?.country }); }}
          onPick={(p) => setOpen({ name: p.name, kind: p.kind })} />
        {(marked.length > 0 || spot) && !busy && <button className="roam-clear" onClick={clear}><IconClose />Clear the map</button>}
      </div>
      {(busy || say) && (
        <div className="ex-ai" role="status" aria-live="polite">
          {busy ? <p className="ex-ai-busy"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Looking…</p> : (
            <>
              <p>{say}</p>
              <button className="ex-ai-x" aria-label="Close" onClick={() => setSay('')}><IconClose /></button>
            </>
          )}
        </div>
      )}
      {open && <PlaceSheet place={open} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RoamBar({ text, setText, onSubmit, busy }: { text: string; setText: (t: string) => void; onSubmit: () => void; busy: boolean }) {
  const hints = useMemo(() => ['Japan', `Beaches in ${MONTHS[(NEXT_MONTH + 1) % 12]}`, 'Lisbon', 'Cheapest countries in Europe', 'Where is warm in winter?', 'Patagonia'], []);
  const [at, setAt] = useState(0);
  const [focus, setFocus] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus || text) return;
    const t = setInterval(() => setAt((n) => (n + 1) % hints.length), 2800);
    return () => clearInterval(t);
  }, [focus, text, hints.length]);
  return (
    <form className="ex-bar" role="search" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label htmlFor="roam-q" className="sr">Search a place, or ask</label>
      <div className="ex-bar-in">
        <input id="roam-q" ref={box} value={text} enterKeyHint="search" autoComplete="off" className="roam-input"
          onChange={(e) => setText(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} />
        {!text && (
          <span className="ex-hints" aria-hidden="true">
            <span key={at} className="ex-hint in">{hints[at]}</span>
            <span key={`o${at}`} className="ex-hint out">{hints[(at - 1 + hints.length) % hints.length]}</span>
          </span>
        )}
      </div>
      <button type="submit" aria-label="Search" disabled={!text.trim() || busy}><IconNext /></button>
    </form>
  );
}

/** A place in full: its pictures, what it is like, what it costs, what to do, and what to do next. */
function PlaceSheet({ place, onOpen, onClose }: { place: Place; onOpen: (p: Place) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [info, setInfo] = useState<CityInfo | CountryInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [pics, setPics] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const ideaTrips = useTrips().filter((t) => !t.destination);
  useEffect(() => {
    let live = true;
    setInfo(null); setFailed(false); setPics([]);
    (place.kind === 'city' ? cityInfo(place.name, NEXT_MONTH) : countryInfo(place.name)).then((i) => live && setInfo(i)).catch(() => live && setFailed(true));
    (place.kind === 'country' ? countryPictures(place.name, 8) : picturesOf(place.name, 8)).then((p) => live && setPics(p));
    return () => { live = false; };
  }, [place.name, place.kind]);
  const city = info && 'highlights' in info ? info as CityInfo : null;
  const country = info && 'cities' in info ? info as CountryInfo : null;
  const where = city?.country || place.country;
  const climate = info?.climate;
  const day = info?.costs ? info.costs.stay + info.costs.food + info.costs.transport : null;
  const idea: Idea = { place: place.name, country: place.kind === 'city' ? (where || '') : place.name, kind: place.kind, why: '', tags: [] };
  const keep = (tripId: string) => {
    updateTrip(tripId, (t) => (t.vibe?.ideas?.some((i) => i.place === idea.place) ? t : { ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...(t.vibe?.ideas || []), idea] } }));
    toast(`${place.name} added`); setSaving(false); onClose();
  };
  return (
    <Sheet title={place.name} onClose={onClose}>
      <div className="ex-pics">
        {(pics.length ? pics : [null]).map((u, i) => u ? <img key={u} src={u} alt="" loading={i ? 'lazy' : undefined} /> : <Picture key="one" name={place.name} country={where} wide={place.kind === 'country'} alt="" />)}
      </div>
      <p className="small muted" style={{ margin: '0 0 12px' }}>{place.kind === 'city' ? where : 'Country'}{info?.safety && info.safety.level > 0 ? ` · ${info.safety.label}` : ''}</p>
      {failed && <p className="small muted">No details for this place yet.</p>}
      {!info && !failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Getting the details…</p>}
      {info && (
        <div className="roam-facts">
          {climate?.month && <div><small>{climate.month.name}</small><b>{Math.round(climate.month.high)}° / {Math.round(climate.month.low)}°</b><span>{climate.month.rain_mm > 100 ? 'Rainy' : climate.month.rain_mm < 30 ? 'Dry' : 'Some rain'}</span></div>}
          {climate?.best_months?.length ? <div><small>Best months</small><b>{climate.best_months.map((m) => m.slice(0, 3)).join(', ')}</b></div> : null}
          {day != null && <div><small>A day, each</small><b>about €{Math.round(day)}</b><span>stay, food and getting around</span></div>}
        </div>
      )}
      {city && city.highlights.length > 0 && (
        <>
          <h3 className="ex-sub">What to do</h3>
          <div className="roam-todo">{city.highlights.slice(0, 6).map((h) => <figure key={h}><Picture name={h} country={place.name} alt="" /><figcaption>{h}</figcaption></figure>)}</div>
        </>
      )}
      {country && country.cities.length > 0 && (
        <>
          <h3 className="ex-sub">Where to go</h3>
          <div className="roam-cities">{country.cities.map((c) => <button key={c} onClick={() => onOpen({ name: c, kind: 'city', country: country.country })}><Picture name={c} country={country.country} alt="" /><span>{c}</span></button>)}</div>
        </>
      )}
      <div className="ex-actions">
        <button className="btn big" onClick={() => navigate(`/explore?q=${encodeURIComponent(`Trips ${place.kind === 'country' ? 'in' : 'around'} ${place.name}`)}`)}>Find trips here</button>
        <button className="btn ghost big" onClick={() => navigate(`/add?place=${encodeURIComponent(place.name)}`)}>Plan a trip here</button>
        {ideaTrips.length > 0 && <button className="btn ghost big" onClick={() => setSaving(!saving)}>Add to an idea</button>}
        {saving && <div className="roam-ideas">{ideaTrips.map((t) => <button key={t.id} onClick={() => keep(t.id)}>{t.title}<small>{(t.vibe?.ideas || []).length} places</small></button>)}</div>}
      </div>
    </Sheet>
  );
}
