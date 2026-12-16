import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconCal, IconClose, IconExpand, IconPin, IconPlus, IconSearch, IconShrink, IconUser } from '../components/Icons';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { PlaceSearch } from '../components/PlaceSearch';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import { CityInfo, cityInfo, CountryInfo, countryInfo, RoamCountry, RoamWorld, roamWorld } from '../lib/api';
import { daysBetween, MONTHS, MONTHS_SHORT, pad, rangeText } from '../lib/dates';
import { useWhereIs } from '../lib/geo';
import { countryPictures, picturesOf } from '../lib/pictures';
import { Idea, Person, updateTrip, useTrips } from '../lib/trips';
import { PickDates } from './AddTrip';

// Roam: the world map of where you can go (v1's "Explore the map"). One search bar, compact until tapped: who is going (each with the
// city they fly from and their passports), where (anywhere, or a country or city) and when (any dates, a month or exact dates). The
// map under it, a rounded square down to the tab bar, can go full screen and shows a layer: nothing, visa requirements for the whole
// group, or what flying to each country costs each person. Tap any country or city for what it is like, its visa and price for the
// group, and buttons to find trips there on Explore, plan a trip, or add it to an idea.

type Place = { name: string; kind: 'city' | 'country'; country?: string };
type Where = (Place & { lat: number; lon: number }) | null;
type When = { kind: 'any' } | { kind: 'month'; month: number; year: number } | { kind: 'dates'; start: string; end: string };
type Layer = 'none' | 'visa' | 'price';
type Saved = { people: Person[]; me?: Pick<Person, 'from' | 'passports'>; where: Where; when: When; layer: Layer };

const KEY = 'detour.v2.roam';
const NEXT_MONTH = (new Date().getMonth() + 1) % 12 + 1;
const VISA_COLOURS = { free: '#1f9e83', electronic: '#8cc98a', visa: '#c62839', banned: '#6d6c66' } as const;
const VISA_TEXT = { free: 'Visa free', electronic: 'e-Visa or ETA', visa: 'Visa needed', banned: 'Not allowed' } as const;
const LAYERS: { id: Layer; title: string }[] = [{ id: 'none', title: 'Nothing' }, { id: 'visa', title: 'Visa requirements' }, { id: 'price', title: 'Prices' }];

function loadSaved(): Saved {
  const empty: Saved = { people: [], where: null, when: { kind: 'any' }, layer: 'none' };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && typeof v === 'object' ? { ...empty, ...v } : empty;
  } catch { return empty; }
}

const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;

function whenText(w: When) {
  if (w.kind === 'month') return `${MONTHS[w.month - 1]}${w.year !== new Date().getFullYear() ? ` ${w.year}` : ''}`;
  if (w.kind === 'dates') return rangeText(w.start, w.end);
  return 'Any dates';
}

/** What the server prices with: a month is a week from its middle; exact dates are themselves. */
function departOf(w: When): { depart?: string; nights?: number } {
  if (w.kind === 'month') return { depart: `${w.year}-${pad(w.month)}-15`, nights: 7 };
  if (w.kind === 'dates') return { depart: w.start, nights: Math.max(0, daysBetween(w.start, w.end)) };
  return {};
}

export default function Roam() {
  const account = useAccount();
  const [saved, setSaved] = useState<Saved>(loadSaved);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(saved)); }, [saved]);
  const set = (patch: Partial<Saved>) => setSaved((s) => ({ ...s, ...patch }));

  const me: Person = { id: 'me', me: true, name: account.name && account.name !== 'You' ? account.name : 'You',
    from: saved.me?.from ?? account.homeCity, passports: saved.me?.passports ?? account.passports };
  const people = [me, ...saved.people];
  const [editing, setEditing] = useState<'' | 'where' | 'when' | 'who'>('');
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState<Place | null>(null);

  // The visas and prices of every country for these people and dates
  const [world, setWorld] = useState<RoamWorld | null>(null);
  const ask = JSON.stringify({ people: people.map((p) => ({ from: p.from, passports: p.passports })), ...departOf(saved.when) });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => roamWorld(JSON.parse(ask)).then((w) => live && setWorld(w)).catch(() => live && setWorld(null)), 150);
    return () => { live = false; clearTimeout(t); };
  }, [ask]);
  const byName = useMemo(() => new Map(Object.values(world?.countries || {}).map((c) => [c.name, c])), [world]);

  const paint = useMemo(() => {
    const out: Record<string, string> = {};
    if (!world || saved.layer === 'none') return out;
    const all = Object.values(world.countries);
    if (saved.layer === 'visa') all.forEach((c) => { if (c.visa) out[c.name] = VISA_COLOURS[c.visa.group]; });
    else {
      const priced = all.filter((c) => c.price != null).sort((a, b) => a.price! - b.price!);
      priced.forEach((c, i) => { out[c.name] = `rgba(15,122,69,${(1 - 0.86 * (priced.length > 1 ? i / (priced.length - 1) : 0)).toFixed(3)})`; });
    }
    return out;
  }, [world, saved.layer]);
  const range = useMemo(() => {
    const p = Object.values(world?.countries || {}).map((c) => c.price).filter((x): x is number => x != null);
    return p.length ? [Math.min(...p), Math.max(...p)] : null;
  }, [world]);

  // Where everyone flies from, as dots with their initial
  const homes = useWhereIs(people.map((p) => p.from || '').filter(Boolean));
  const pins: MapPin[] = useMemo(() => {
    const out: MapPin[] = people.filter((p) => p.from && homes[p.from!]).map((p) => ({ key: `home:${p.id}`, lat: homes[p.from!]!.lat, lon: homes[p.from!]!.lon,
      label: p.me ? 'You' : p.name, sub: p.from, picture: '', initial: (p.me ? 'Y' : p.name[0] || '?').toUpperCase() }));
    const w = saved.where;
    if (w && w.kind === 'city') out.push({ key: `city:${w.name}`, lat: w.lat, lon: w.lon, label: w.name, picture: w.name, country: w.country });
    return out;
  }, [JSON.stringify(people.map((p) => [p.id, p.from])), homes, saved.where]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.body.classList.toggle('map-open', full); return () => document.body.classList.remove('map-open'); }, [full]);

  const w = saved.where;
  const others = saved.people.length;
  const whoText = others ? `${others + 1} people` : 'Only me';
  return (
    <div className={`screen roam${editing ? ' editing' : ''}`}>
      <div className="screen-top">
        <div><h1>Roam</h1><p>Where can you go, and for how much?</p></div>
        <a className="me" href="/#account/profile" aria-label={account.signedIn ? `Account: ${account.email}` : 'Sign in'}>
          {account.signedIn && account.name && account.name !== 'You' ? account.name[0].toUpperCase() : <IconUser />}
        </a>
      </div>

      <button className="roam-bar" onClick={() => setEditing('where')} aria-label={`Search: ${w ? w.name : 'Anywhere'}, ${whenText(saved.when)}, ${whoText}. Change`}>
        <IconSearch />
        <span><b>{w ? w.name : 'Anywhere'}</b><small>{whenText(saved.when)} · {whoText}</small></span>
      </button>

      <div className={`roam-map${full ? ' full' : ''}`}>
        <TripMap center={w ? { lat: w.lat, lon: w.lon } : { lat: 30, lon: 12 }} frame="center" pins={pins}
          maxZoom={w ? (w.kind === 'city' ? 7 : 3.4) : full ? 1 : 0.35} height={400}
          gestures="full" labels numbers={false} line={false} countries={paint} outlined={w?.kind === 'country' ? w.name : undefined}
          onPin={(key) => { const [kind, name] = key.split(/:(.*)/); if (kind === 'city') setOpen({ name, kind: 'city', country: w?.country }); }}
          onPick={(p) => setOpen({ name: p.name, kind: p.kind })} />
        <button className="roam-full" onClick={() => setFull(!full)} aria-label={full ? 'Leave full screen' : 'Full screen'}>{full ? <IconShrink /> : <IconExpand />}</button>
        {w && <button className="roam-chip" onClick={() => setOpen(w)}><Picture name={w.name} country={w.country} alt="" /><span>{w.name}</span><small>See trips and details</small></button>}
        <Legend layer={saved.layer} range={range} world={world} />
        <Layers layer={saved.layer} onPick={(layer) => set({ layer })} />
      </div>

      {editing && (
        <SearchPanel step={editing} setStep={setEditing} people={people} where={w} when={saved.when}
          onWhere={(where) => set({ where })} onWhen={(when) => set({ when })}
          onMe={(p) => set({ me: { from: p.from, passports: p.passports } })}
          onPeople={(list) => set({ people: list })}
          onClear={() => set({ people: [], where: null, when: { kind: 'any' } })}
          onClose={() => setEditing('')} />
      )}
      {open && <PlaceSheet place={open} facts={byName.get(open.kind === 'country' ? open.name : (open.country || ''))} who={people.length}
        onOpen={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The layer square in the map's corner: two squares one behind the other; the front one opens the choice of layer. */
function Layers({ layer, onPick }: { layer: Layer; onPick: (l: Layer) => void }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="roam-layers">
      {menu && (
        <div className="roam-layer-menu" role="menu">
          {LAYERS.map((l) => (
            <button key={l.id} role="menuitemradio" aria-checked={layer === l.id} onClick={() => { onPick(l.id); setMenu(false); }}>
              <i className={`roam-thumb is-${l.id}`} /><span>{l.title}</span>{l.id === 'none' && <small>Default</small>}
            </button>
          ))}
        </div>
      )}
      <i className="roam-layer-back" />
      <button className="roam-layer-front" aria-label="Map layers" aria-expanded={menu} onClick={() => setMenu(!menu)}><i className={`roam-thumb is-${layer}`} /></button>
    </div>
  );
}

function Legend({ layer, range, world }: { layer: Layer; range: number[] | null; world: RoamWorld | null }) {
  if (layer === 'none') return null;
  if (layer === 'visa') {
    if (world && !world.with_passports) return <div className="roam-legend"><span>Add a passport in the search bar to see visas</span></div>;
    return <div className="roam-legend">{(Object.keys(VISA_COLOURS) as (keyof typeof VISA_COLOURS)[]).map((g) => <span key={g}><i style={{ background: VISA_COLOURS[g] }} />{VISA_TEXT[g]}</span>)}</div>;
  }
  if (world && !world.priced) return <div className="roam-legend"><span>Add where you fly from to see prices</span></div>;
  return (
    <div className="roam-legend">
      <span>{range ? euros(range[0]) : '…'}</span><i className="roam-scale" /><span>{range ? euros(range[1]) : ''}</span><small>flights, each</small>
    </div>
  );
}

/** The search bar open: where, when and who, one open at a time. */
function SearchPanel({ step, setStep, people, where, when, onWhere, onWhen, onMe, onPeople, onClear, onClose }: {
  step: 'where' | 'when' | 'who'; setStep: (s: 'where' | 'when' | 'who') => void; people: Person[]; where: Where; when: When;
  onWhere: (w: Where) => void; onWhen: (w: When) => void; onMe: (p: Person) => void; onPeople: (p: Person[]) => void; onClear: () => void; onClose: () => void;
}) {
  const account = useAccount();
  const [edit, setEdit] = useState('');          // the id of the person being edited, or "new"
  const [dates, setDates] = useState(false);
  const [range, setRange] = useState(when.kind === 'dates' ? { start: when.start, end: when.end } : { start: '', end: '' });
  const [flexible, setFlexible] = useState(false);
  const others = people.filter((p) => !p.me);
  const saved: Person[] = account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from, passports: f.passports }))
    .filter((f) => !others.some((p) => p.id === f.id));
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 9 }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth() + i, 1); return { month: d.getMonth() + 1, year: d.getFullYear() }; });
  }, []);
  const whoText = others.length ? `${others.length + 1} people` : 'Only me';
  return (
    <div className="roam-panel-back" onClick={onClose}>
      <div className="roam-panel" onClick={(e) => e.stopPropagation()}>
        <div className="roam-panel-top"><button className="back" aria-label="Close" onClick={onClose}><IconClose /></button></div>

        <section className={`roam-sec${step === 'where' ? ' on' : ''}`}>
          {step !== 'where' ? <button className="roam-sec-head" onClick={() => setStep('where')}><span>Where</span><b>{where ? where.name : 'Anywhere'}</b></button> : (
            <>
              <h2>Where to?</h2>
              <PlaceSearch id="roam-where" label="Destination" placeholder="Search a country or city" autoFocus={!where}
                onPick={(h) => { onWhere({ name: h.name, kind: h.kind, country: h.country, lat: h.lat, lon: h.lon }); setStep('when'); }} />
              <div className="roam-opts">
                <button aria-pressed={!where} onClick={() => { onWhere(null); setStep('when'); }}><IconPin />Anywhere</button>
                {where && <button aria-pressed="true"><IconPin />{where.name}</button>}
              </div>
            </>
          )}
        </section>

        <section className={`roam-sec${step === 'when' ? ' on' : ''}`}>
          {step !== 'when' ? <button className="roam-sec-head" onClick={() => setStep('when')}><span>When</span><b>{whenText(when)}</b></button> : (
            <>
              <h2>When?</h2>
              <div className="roam-opts">
                <button aria-pressed={when.kind === 'any'} onClick={() => onWhen({ kind: 'any' })}>Any dates</button>
                <button aria-pressed={when.kind === 'dates'} onClick={() => setDates(true)}><IconCal />{when.kind === 'dates' ? rangeText(when.start, when.end) : 'Exact dates'}</button>
              </div>
              <p className="roam-small">Or a month</p>
              <div className="roam-months">
                {months.map((m) => (
                  <button key={`${m.year}-${m.month}`} aria-pressed={when.kind === 'month' && when.month === m.month && when.year === m.year}
                    onClick={() => onWhen({ kind: 'month', ...m })}><b>{MONTHS_SHORT[m.month - 1]}</b><small>{m.year}</small></button>
                ))}
              </div>
            </>
          )}
        </section>

        <section className={`roam-sec${step === 'who' ? ' on' : ''}`}>
          {step !== 'who' ? <button className="roam-sec-head" onClick={() => setStep('who')}><span>Who</span><b>{whoText}</b></button> : (
            <>
              <h2>Who's going?</h2>
              <div className="roam-people">
                {people.map((p) => edit === p.id ? (
                  <PersonForm key={p.id} person={p} nameLocked={p.me} onCancel={() => setEdit('')}
                    onSave={(np) => { if (p.me) onMe(np); else onPeople(others.map((x) => (x.id === p.id ? np : x))); setEdit(''); }} />
                ) : (
                  <div key={p.id} className="roam-person">
                    <span className="roam-initial">{(p.me ? 'Y' : p.name[0] || '?').toUpperCase()}</span>
                    <button className="roam-person-txt" onClick={() => setEdit(p.id)}>
                      <b>{p.me ? `${p.name === 'You' ? 'You' : `${p.name} (you)`}` : p.name}</b>
                      <small>{personLine(p) || 'Add home city and passport'}</small>
                    </button>
                    {!p.me && <button className="back" aria-label={`Remove ${p.name}`} onClick={() => onPeople(others.filter((x) => x.id !== p.id))}><IconClose /></button>}
                  </div>
                ))}
                {saved.length > 0 && edit !== 'new' && (
                  <div className="roam-opts">{saved.map((f) => <button key={f.id} onClick={() => onPeople([...others, f])}><IconPlus />{f.name}</button>)}</div>
                )}
                {edit === 'new'
                  ? <PersonForm onCancel={() => setEdit('')} onSave={(np) => { onPeople([...others, np]); setEdit(''); }} />
                  : <button className="roam-add" onClick={() => setEdit('new')}><IconPlus />Add someone</button>}
              </div>
            </>
          )}
        </section>

        <div className="roam-panel-foot">
          <button className="btn ghost" onClick={onClear}>Clear all</button>
          <button className="btn" onClick={onClose}><IconSearch />Search</button>
        </div>
      </div>
      {dates && (
        <Sheet title="Your dates" onClose={() => setDates(false)}>
          <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible}
            onNext={() => { onWhen({ kind: 'dates', start: range.start, end: range.end }); setDates(false); setStep('who'); }} />
        </Sheet>
      )}
    </div>
  );
}

/** A place in full: its pictures, what it is like, what it costs, what to do, and what to do next. */
function PlaceSheet({ place, facts, who, onOpen, onClose }: { place: Place; facts?: RoamCountry; who: number; onOpen: (p: Place) => void; onClose: () => void }) {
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
      {facts && (facts.price != null || facts.visa) && (
        <div className="roam-facts roam-group">
          {facts.price != null && <div><small>Flights{who > 1 ? ', each' : ''}</small><b>about {euros(place.kind === 'city' || !facts.city_price ? facts.price : facts.city_price)}</b><span>{place.kind === 'country' ? (facts.city ? `cheapest to ${facts.city}` : 'round trip') : `on average to ${facts.name}`}</span></div>}
          {facts.visa && <div><small>Visa{who > 1 ? ', for everyone' : ''}</small><b><i className="roam-dot" style={{ background: VISA_COLOURS[facts.visa.group] }} />{facts.visa.label}</b></div>}
        </div>
      )}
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
        <button className="btn big" onClick={() => navigate(`/explore?q=${encodeURIComponent(`Trips ${place.kind === 'country' ? 'in' : 'around'} ${place.name}`)}`)}>Explore trips here</button>
        <button className="btn ghost big" onClick={() => navigate(`/add?place=${encodeURIComponent(place.name)}`)}>Plan a trip here</button>
        {ideaTrips.length > 0 && <button className="btn ghost big" onClick={() => setSaving(!saving)}>Add to an idea</button>}
        {saving && <div className="roam-ideas">{ideaTrips.map((t) => <button key={t.id} onClick={() => keep(t.id)}>{t.title}<small>{(t.vibe?.ideas || []).length} places</small></button>)}</div>}
      </div>
    </Sheet>
  );
}
