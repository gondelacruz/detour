import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconSearch, IconSend } from '../components/Icons';
import { Picture } from '../components/Picture';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import { CityInfo, cityInfo, CountryInfo, countryInfo, ExploreAnswer, exploreAsk, faresFrom, PlaceHit, searchPlaces } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { useWhereIs } from '../lib/geo';
import { countryPictures, picturesOf } from '../lib/pictures';
import { Idea, updateTrip, useTrips } from '../lib/trips';

// Explore: finding somewhere to go. Search any city or country; ask in your own words ("a beach in March"); or start from a mood.
// Below, the places at their best next month and the cheapest flights from home. Any place opens with its pictures, weather, cost
// and what to do, to plan a trip there or keep it in a trip that is still looking for its place.

type Place = { name: string; kind: 'city' | 'country'; country?: string };

const MOODS: { label: string; ask: string }[] = [
  { label: 'Beach', ask: 'a beach holiday' }, { label: 'Mountains', ask: 'mountains and hiking' }, { label: 'City break', ask: 'a city break with culture' },
  { label: 'Food', ask: 'a trip for great food' }, { label: 'Snow', ask: 'skiing and snow' }, { label: 'Nature', ask: 'nature and wildlife' },
  { label: 'Road trip', ask: 'a road trip' }, { label: 'Islands', ask: 'island hopping' },
];

/** Answers kept for the day, so opening Explore again asks nothing */
const KEY = 'detour.v2.explore';
function remembered(key: string): ExploreAnswer | null {
  try { const all = JSON.parse(localStorage.getItem(KEY) || '{}'); const hit = all[key]; return hit && hit.day === new Date().toDateString() ? hit.answer : null; } catch { return null; }
}
function remember(key: string, answer: ExploreAnswer) {
  try { const all = JSON.parse(localStorage.getItem(KEY) || '{}'); all[key] = { day: new Date().toDateString(), answer }; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* a cache */ }
}
async function ask(text: string, origins: string[], month?: number): Promise<ExploreAnswer> {
  const key = `${text}|${origins.join(',')}|${month || ''}`;
  const had = remembered(key);
  if (had) return had;
  const got = await exploreAsk(text, origins, month);
  remember(key, got);
  return got;
}

export default function Explore() {
  const account = useAccount();
  const trips = useTrips();
  // Where they leave from: their account's city, or else where they said they leave from on a trip
  const home = account.homeCity || trips.flatMap((t) => t.people || []).find((p) => p.me && p.from)?.from;
  const origins = home ? [home] : [];
  const next = (new Date().getMonth() + 1) % 12 + 1;
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ asked: string; got: ExploreAnswer } | null>(null);
  const [asking, setAsking] = useState('');
  const [best, setBest] = useState<ExploreAnswer | null>(null);
  const [open, setOpen] = useState<Place | null>(null);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => searchPlaces(q).then((r) => live && setHits(r)).catch(() => live && setHits([])), 220);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  useEffect(() => { ask(`the best countries to visit in ${MONTHS[next - 1]}`, origins, next).then(setBest).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(text: string, label = text) {
    if (!text.trim()) return;
    setAsking(label);
    try { setAnswer({ asked: label, got: await ask(text, origins) }); }
    catch { setAnswer({ asked: label, got: { say: 'Could not get ideas just now. Try again in a moment.', countries: [], cities: [], month: null, by_ai: false } }); }
    finally { setAsking(''); }
  }

  return (
    <div className="screen scroll explore">
      <div className="screen-top"><div><h1>Explore</h1><p>Find your next place</p></div></div>

      <div className="search-row">
        <div className="search" role="search">
          <IconSearch size={18} />
          <label htmlFor="ex-search" className="sr">Search a city or country</label>
          <input id="ex-search" type="search" placeholder="Search a city or country" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        </div>
      </div>
      {q.trim().length >= 2 && (
        <div className="card ex-hits">
          {hits.length ? hits.slice(0, 6).map((h) => (
            <button key={`${h.name}-${h.country}`} onClick={() => { setOpen({ name: h.name, kind: h.kind, country: h.country }); setQ(''); }}>
              <Picture name={h.name} country={h.kind === 'city' ? h.country : undefined} wide={h.kind === 'country'} alt="" />
              <span><b>{h.name}</b><small>{h.kind === 'country' ? 'Country' : h.country}</small></span>
            </button>
          )) : <p className="small muted" style={{ padding: 12 }}>Nothing found for “{q}”.</p>}
        </div>
      )}

      <form className="ex-ask" onSubmit={(e) => { e.preventDefault(); run(question); }}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask: warm in March, cheap long weekend…" aria-label="Ask where to go" />
        <button aria-label="Ask" disabled={!question.trim() || !!asking}><IconSend /></button>
      </form>
      <div className="chips ex-moods">
        {MOODS.map((m) => <button key={m.label} className={answer?.asked === m.label ? 'active' : ''} onClick={() => run(m.ask, m.label)}>{m.label}</button>)}
      </div>

      {(asking || answer) && (
        <section className="ex-sec">
          {asking ? <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Looking for {asking.toLowerCase()}…</p> : answer && (
            <>
              <div className="ex-h"><h2>{answer.asked[0].toUpperCase() + answer.asked.slice(1)}</h2><button className="vb-link" onClick={() => setAnswer(null)}>Clear</button></div>
              {answer.got.say && <p className="ex-say">{answer.got.say.replace(/ They are marked in blue\.?/, '')}</p>}
              <Countries names={answer.got.countries} onOpen={setOpen} map />
              {answer.got.cities.length > 0 && <Rail places={answer.got.cities.map((c) => ({ name: c, kind: 'city' as const }))} onOpen={setOpen} />}
            </>
          )}
        </section>
      )}

      {best && best.countries.length > 0 && (
        <section className="ex-sec">
          <div className="ex-h"><h2>At their best in {MONTHS[next - 1]}</h2></div>
          <Countries names={best.countries} onOpen={setOpen} />
        </section>
      )}

      {home && <Cheap from={home} onOpen={setOpen} />}

      {open && <PlaceSheet place={open} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Countries side by side, each its picture and name; with `map`, also on a map of the world. */
function Countries({ names, onOpen, map }: { names: string[]; onOpen: (p: Place) => void; map?: boolean }) {
  const at = useWhereIs(map ? names : []);
  const pins: MapPin[] = names.filter((n) => at[n]).map((n) => ({ key: n, ...at[n]!, label: n, picture: n }));
  return (
    <>
      {map && pins.length > 1 && <div className="ex-map"><TripMap center={pins[0]} pins={pins} line={false} numbers={false} labels={false} height={200} maxZoom={4} /></div>}
      <Rail places={names.map((n) => ({ name: n, kind: 'country' as const }))} onOpen={onOpen} />
    </>
  );
}

function Rail({ places, onOpen, prices }: { places: Place[]; onOpen: (p: Place) => void; prices?: Record<string, string> }) {
  return (
    <div className="ex-rail">
      {places.map((p) => (
        <button key={p.name} className="ex-card" onClick={() => onOpen(p)}>
          <Picture name={p.name} country={p.kind === 'city' ? p.country : undefined} wide={p.kind === 'country'} alt="" />
          {prices?.[p.name] && <span className="ex-price">{prices[p.name]}</span>}
          <span className="ex-card-txt">{p.country && <small>{p.country}</small>}<b>{p.name}</b></span>
        </button>
      ))}
    </div>
  );
}

/** The cheapest return flights from home, for a long weekend. */
function Cheap({ from, onOpen }: { from: string; onOpen: (p: Place) => void }) {
  const [list, setList] = useState<{ name: string; flight: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    faresFrom(from, 3).then((r) => {
      if (!live) return;
      setList(Object.entries(r.fares).filter(([name, f]) => name !== from && f.flight > 0).map(([name, f]) => ({ name, flight: f.flight })).sort((a, b) => a.flight - b.flight).slice(0, 12));
    }).catch(() => live && setList([]));
    return () => { live = false; };
  }, [from]);
  if (!list?.length) return null;
  return (
    <section className="ex-sec">
      <div className="ex-h"><h2>Cheap from {from}</h2></div>
      <p className="small muted" style={{ margin: '-6px 20px 10px' }}>Return flights, per person</p>
      <Rail places={list.map((x) => ({ name: x.name, kind: 'city' as const }))} prices={Object.fromEntries(list.map((x) => [x.name, `€${x.flight}`]))} onOpen={onOpen} />
    </section>
  );
}

/** A place in full: its pictures, what it is like, what it costs, what to do, and what to do next. */
function PlaceSheet({ place, onOpen, onClose }: { place: Place; onOpen: (p: Place) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const month = new Date().getMonth() + 2 > 12 ? 1 : new Date().getMonth() + 2;
  const [info, setInfo] = useState<CityInfo | CountryInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [pics, setPics] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const ideaTrips = useTrips().filter((t) => !t.destination);
  useEffect(() => {
    let live = true;
    setInfo(null); setFailed(false); setPics([]);
    (place.kind === 'city' ? cityInfo(place.name, month) : countryInfo(place.name)).then((i) => live && setInfo(i)).catch(() => live && setFailed(true));
    (place.kind === 'country' ? countryPictures(place.name, 8) : picturesOf(place.name, 8)).then((p) => live && setPics(p));
    return () => { live = false; };
  }, [place.name, place.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const city = info && 'highlights' in info ? info as CityInfo : null;
  const country = info && 'cities' in info ? info as CountryInfo : null;
  const where = city?.country || place.country;
  const climate = info?.climate;
  const day = info?.costs ? info.costs.stay + info.costs.food + info.costs.transport : null;
  const idea: Idea = useMemo(() => ({ place: place.name, country: place.kind === 'city' ? (where || '') : place.name, kind: place.kind, why: '', tags: [] }), [place, where]);
  const keep = (tripId: string) => {
    updateTrip(tripId, (t) => (t.vibe?.ideas?.some((i) => i.place === idea.place) ? t : { ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...(t.vibe?.ideas || []), idea] } }));
    toast(`${place.name} added`); setSaving(false); onClose();
  };
  return (
    <Sheet title={place.name} onClose={onClose}>
      <div className="ex-pics">
        {(pics.length ? pics : [null]).map((u, i) => u ? <img key={u} src={u} alt="" loading={i ? 'lazy' : undefined} /> : <Picture key="one" name={place.name} country={where} wide={place.kind === 'country'} alt="" />)}
      </div>
      <p className="small muted" style={{ margin: '10px 0 12px' }}>{place.kind === 'city' ? where : 'Country'}{info?.safety && info.safety.level > 0 ? ` · ${info.safety.label}` : ''}</p>
      {failed && <p className="small muted">No details for this place yet.</p>}
      {!info && !failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Getting the details…</p>}
      {info && (
        <div className="ex-facts">
          {climate?.month && <div><small>{climate.month.name}</small><b>{Math.round(climate.month.high)}° / {Math.round(climate.month.low)}°</b><span>{climate.month.rain_mm > 100 ? 'Rainy' : climate.month.rain_mm < 30 ? 'Dry' : 'Some rain'}</span></div>}
          {climate?.best_months?.length ? <div><small>Best months</small><b>{climate.best_months.map((m) => m.slice(0, 3)).join(', ')}</b></div> : null}
          {day != null && <div><small>A day, each</small><b>about €{Math.round(day)}</b><span>stay, food and getting around</span></div>}
        </div>
      )}
      {city && city.highlights.length > 0 && (
        <>
          <h3 className="ex-sub">What to do</h3>
          <div className="ex-todo">{city.highlights.slice(0, 6).map((h) => <figure key={h}><Picture name={h} country={place.name} alt="" /><figcaption>{h}</figcaption></figure>)}</div>
        </>
      )}
      {country && country.cities.length > 0 && (
        <>
          <h3 className="ex-sub">Where to go</h3>
          <div className="ex-cities">{country.cities.map((c) => <button key={c} onClick={() => onOpen({ name: c, kind: 'city', country: country.country })}><Picture name={c} country={country.country} alt="" /><span>{c}</span></button>)}</div>
        </>
      )}
      <div className="ex-actions">
        <button className="btn big" onClick={() => navigate(`/add?place=${encodeURIComponent(place.name)}`)}>Plan a trip here</button>
        {ideaTrips.length > 0 && <button className="btn ghost big" onClick={() => setSaving(!saving)}>Add to an idea</button>}
        {saving && <div className="ex-ideas">{ideaTrips.map((t) => <button key={t.id} onClick={() => keep(t.id)}>{t.title}<small>{(t.vibe?.ideas || []).length} places</small></button>)}</div>}
      </div>
    </Sheet>
  );
}
