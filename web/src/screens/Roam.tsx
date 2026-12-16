import { useEffect, useMemo, useState } from 'react';
import { MeButton } from '../components/MeButton';
import { useNavigate } from 'react-router-dom';
import { IconCal, IconClose, IconExpand, IconPin, IconPlus, IconSearch, IconShrink, IconSpark } from '../components/Icons';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { PlaceSearch } from '../components/PlaceSearch';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { MapDot, MapPin, TripMap } from '../components/TripMap';
import { useAccount } from '../lib/account';
import {
  CityInfo, cityInfo, ClimateMonth, CountryInfo, countryInfo, exploreAsk, holidaysFor, Layovers, layovers, MeetCity, PairCity,
  RoamCountry, roamMeet, roamPair, roamPlaces, RoamWorld, roamWorld, searchPlaces,
} from '../lib/api';
import { addDays, daysBetween, MONTHS, MONTHS_SHORT, pad, rangeText, shortDate, todayIso, weekday } from '../lib/dates';
import { useWhereIs } from '../lib/geo';
import { countryPictures, picturesOf } from '../lib/pictures';
import { Idea, Person, updateTrip, useTrips } from '../lib/trips';
import { PickDates } from './AddTrip';

// Roam: the world map of where you can go (v1's "Explore the map"). One search bar, compact until tapped: who is going (each with the
// city they fly from and their passports), where (anywhere, a country or a city, or a few words for the AI: "warm beaches in March")
// and when (any dates, weekends only, holidays and long weekends, a month or exact dates, and how long). The map under it, a rounded
// square down to the tab bar, can go full screen and shows a layer: nothing, visa requirements for the whole group, or what flying to
// each country costs each person. A country tapped or searched zooms in with a dot (and the group's price) on each city worth flying
// to. A country or city opens a screen from the bottom with everything v1's card said: visa and prices for the group, safety, the
// weather month by month, the facts, a day's costs, and the ways to mix the trip: a layover on the way, a second city, or meeting
// in the middle.

type Place = { name: string; kind: 'city' | 'country'; country?: string };
type Where = (Place & { lat: number; lon: number }) | null;
type Len = 'any' | 'short' | 'week' | 'two';
type When =
  | { kind: 'any'; len?: Len }
  | { kind: 'weekends'; start?: string }
  | { kind: 'holidays'; start?: string; end?: string; name?: string }
  | { kind: 'month'; month: number; year: number; len?: Len }
  | { kind: 'dates'; start: string; end: string };
type Layer = 'none' | 'visa' | 'price';
type Ask = { text: string; countries: string[]; say: string };
type Saved = { people: Person[]; me?: Pick<Person, 'from' | 'passports'>; where: Where; when: When; layer: Layer; ask?: Ask | null };
type Mix = { kind: 'layover' | 'pair' | 'meet'; target: string; country?: string };
type LongWeekend = { start: string; end: string; name: string };

const KEY = 'detour.v2.roam';
const VISA_COLOURS = { free: '#1f9e83', electronic: '#8cc98a', visa: '#c62839', banned: '#6d6c66' } as const;
const VISA_TEXT = { free: 'Visa free', electronic: 'e-Visa or ETA', visa: 'Visa needed', banned: 'Not allowed' } as const;
const SUGGEST = '#3b82f6';
const LAYERS: { id: Layer; title: string }[] = [{ id: 'none', title: 'Nothing' }, { id: 'visa', title: 'Visa requirements' }, { id: 'price', title: 'Prices' }];
const LEN: Record<Len, { text: string; nights: number }> = { any: { text: 'Any length', nights: 0 }, short: { text: 'A few days', nights: 3 }, week: { text: 'A week', nights: 7 }, two: { text: 'Two weeks', nights: 14 } };

function loadSaved(): Saved {
  const empty: Saved = { people: [], where: null, when: { kind: 'any' }, layer: 'none', ask: null };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && typeof v === 'object' ? { ...empty, ...v } : empty;
  } catch { return empty; }
}

const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;
const lenText = (l?: Len) => (l && l !== 'any' ? ` · ${LEN[l].text.toLowerCase()}` : '');

/** The Friday of the next weekend (today when it is Friday) */
function nextFriday(from = todayIso()) {
  let d = from;
  while (weekday(d) !== 4) d = addDays(d, 1);
  return d;
}

/** A public holiday stretched to the weekend it touches: a Monday or Tuesday holiday starts on the Saturday before, a Thursday or
    Friday one ends on the Sunday after. */
function longWeekend(start: string, end: string): { start: string; end: string } {
  let s = start, e = end;
  const ws = weekday(s);
  if (ws === 0) s = addDays(s, -2); else if (ws === 1) s = addDays(s, -3); else if (ws === 6) s = addDays(s, -1);
  const we = weekday(e);
  if (we === 3) e = addDays(e, 3); else if (we === 4) e = addDays(e, 2); else if (we === 5) e = addDays(e, 1);
  return { start: s, end: e };
}

function useLongWeekends(country: string | undefined): LongWeekend[] {
  const [list, setList] = useState<LongWeekend[]>([]);
  useEffect(() => {
    if (!country) return;
    let live = true;
    holidaysFor(country).then((d) => {
      if (!live) return;
      const today = todayIso();
      const out: LongWeekend[] = [];
      d.holidays.forEach((h) => {
        const w = longWeekend(h.start, h.end);
        if (w.end < today) return;
        const last = out[out.length - 1];
        if (last && w.start <= addDays(last.end, 1)) { last.end = w.end > last.end ? w.end : last.end; last.name = `${last.name}, ${h.name}`; }
        else out.push({ ...w, name: h.name });
      });
      setList(out.slice(0, 12));
    }).catch(() => live && setList([]));
    return () => { live = false; };
  }, [country]);
  return list;
}

function whenText(w: When) {
  if (w.kind === 'month') return `${MONTHS[w.month - 1]}${w.year !== new Date().getFullYear() ? ` ${w.year}` : ''}${lenText(w.len)}`;
  if (w.kind === 'dates') return rangeText(w.start, w.end);
  if (w.kind === 'weekends') return w.start ? `Weekend of ${shortDate(w.start)}` : 'Weekends only';
  if (w.kind === 'holidays') return w.start && w.end ? `${w.name ? `${w.name.split(',')[0]} · ` : ''}${rangeText(w.start, w.end)}` : 'Holidays and long weekends';
  return `Any dates${lenText(w.len)}`;
}

/** What the server prices with: a month is a stay from its middle; weekends are Friday to Sunday; a holiday is its long weekend. */
function departOf(w: When, holidays: LongWeekend[]): { depart?: string; nights?: number } {
  if (w.kind === 'month') return { depart: `${w.year}-${pad(w.month)}-15`, nights: LEN[w.len || 'any'].nights || 7 };
  if (w.kind === 'dates') return { depart: w.start, nights: Math.max(0, daysBetween(w.start, w.end)) };
  if (w.kind === 'weekends') return { depart: w.start || nextFriday(addDays(todayIso(), 1)), nights: 2 };
  if (w.kind === 'holidays') {
    const h = w.start && w.end ? { start: w.start, end: w.end } : holidays[0];
    return h ? { depart: h.start, nights: Math.max(1, daysBetween(h.start, h.end)) } : { nights: 3 };
  }
  return LEN[w.len || 'any'].nights ? { nights: LEN[w.len || 'any'].nights } : {};
}

function monthOf(w: When, holidays: LongWeekend[]): number | undefined {
  const d = departOf(w, holidays).depart;
  return d ? Number(d.slice(5, 7)) : undefined;
}

// What the map knows about a country, kept for the visit
const countryCache = new Map<string, Promise<CountryInfo>>();
const getCountry = (name: string, month?: number) => {
  const k = `${name}|${month || ''}`;
  if (!countryCache.has(k)) countryCache.set(k, countryInfo(name, month).catch((e) => { countryCache.delete(k); throw e; }));
  return countryCache.get(k)!;
};

export default function Roam() {
  const account = useAccount();
  const navigate = useNavigate();
  const [saved, setSaved] = useState<Saved>(loadSaved);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(saved)); }, [saved]);
  const set = (patch: Partial<Saved>) => setSaved((s) => ({ ...s, ...patch }));

  const me: Person = { id: 'me', me: true, name: account.name && account.name !== 'You' ? account.name : 'You',
    from: saved.me?.from ?? account.homeCity, passports: saved.me?.passports ?? account.passports };
  const people = [me, ...saved.people];
  const flying = people.filter((p) => p.from);
  const [editing, setEditing] = useState<'' | 'where' | 'when' | 'who'>('');
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState<Place | null>(null);
  const [mix, setMix] = useState<Mix | null>(null);
  const [mixOpen, setMixOpen] = useState(false);
  const [mixDots, setMixDots] = useState<MapDot[]>([]);
  const [homeCode, setHomeCode] = useState<string | undefined>();
  useEffect(() => {
    let live = true;
    setHomeCode(undefined);
    if (me.from) searchPlaces(me.from).then((r) => live && setHomeCode(r[0]?.country_code || undefined)).catch(() => {});
    return () => { live = false; };
  }, [me.from]);
  const holidays = useLongWeekends(me.from ? homeCode : account.homeCountry);
  const timing = departOf(saved.when, holidays);
  const month = monthOf(saved.when, holidays);
  const group = people.map((p) => ({ from: p.from, passports: p.passports, name: p.me ? 'You' : p.name }));

  // The visas and prices of every country for these people and dates
  const [world, setWorld] = useState<RoamWorld | null>(null);
  const ask = JSON.stringify({ people: group, ...timing });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => roamWorld(JSON.parse(ask)).then((w) => live && setWorld(w)).catch(() => live && setWorld(null)), 150);
    return () => { live = false; clearTimeout(t); };
  }, [ask]);
  const byName = useMemo(() => new Map(Object.values(world?.countries || {}).map((c) => [c.name, c])), [world]);

  // The country zoomed into: the one tapped, else the one searched (or the searched city's)
  const w = saved.where;
  const [tapped, setTapped] = useState<string | null>(null);
  const focus = tapped || (w ? (w.kind === 'country' ? w.name : w.country || null) : null);
  useEffect(() => { setTapped(null); }, [w?.name]);
  const [info, setInfo] = useState<CountryInfo | null>(null);
  useEffect(() => {
    let live = true;
    setInfo(null);
    if (focus) getCountry(focus, month).then((i) => live && setInfo(i)).catch(() => {});
    return () => { live = false; };
  }, [focus, month]);
  // The group's price to each city of that country
  const [cityPrices, setCityPrices] = useState<Record<string, { each: number; total: number }>>({});
  const dotNames = (info?.dots || []).map((d) => d.name).join('|');
  useEffect(() => {
    let live = true;
    setCityPrices({});
    if (!dotNames || !flying.length) return;
    roamPlaces({ ...JSON.parse(ask), places: dotNames.split('|') }).then((r) => live && setCityPrices(r.places)).catch(() => {});
    return () => { live = false; };
  }, [dotNames, ask]); // eslint-disable-line react-hooks/exhaustive-deps

  const paint = useMemo(() => {
    const out: Record<string, string> = {};
    if (world && saved.layer !== 'none') {
      const all = Object.values(world.countries);
      if (saved.layer === 'visa') all.forEach((c) => { if (c.visa) out[c.name] = VISA_COLOURS[c.visa.group]; });
      else {
        const priced = all.filter((c) => c.price != null).sort((a, b) => a.price! - b.price!);
        priced.forEach((c, i) => { out[c.name] = `rgba(15,122,69,${(1 - 0.86 * (priced.length > 1 ? i / (priced.length - 1) : 0)).toFixed(3)})`; });
      }
    }
    (saved.ask?.countries || []).forEach((c) => { out[c] = SUGGEST; });
    return out;
  }, [world, saved.layer, saved.ask]);
  const range = useMemo(() => {
    const p = Object.values(world?.countries || {}).map((c) => c.price).filter((x): x is number => x != null);
    return p.length ? [Math.min(...p), Math.max(...p)] : null;
  }, [world]);

  // Where everyone flies from, as dots with their initial
  const homes = useWhereIs(people.map((p) => p.from || '').filter(Boolean));
  const pins: MapPin[] = useMemo(() => {
    const out: MapPin[] = people.filter((p) => p.from && homes[p.from!]).map((p) => ({ key: `home:${p.id}`, lat: homes[p.from!]!.lat, lon: homes[p.from!]!.lon,
      label: p.me ? 'You' : p.name, sub: p.from, picture: '', initial: (p.me ? 'Y' : p.name[0] || '?').toUpperCase() }));
    if (w && w.kind === 'city') out.push({ key: `city:${w.name}`, lat: w.lat, lon: w.lon, label: w.name, picture: w.name, country: w.country });
    return out;
  }, [JSON.stringify(people.map((p) => [p.id, p.from])), homes, w]); // eslint-disable-line react-hooks/exhaustive-deps

  // The dots: the mixed trip's places when one is showing, else the cities of the country zoomed into
  const dots: MapDot[] = useMemo(() => {
    if (mix && mixDots.length) return mixDots;
    if (!info || info.country !== focus) return [];
    return info.dots.filter((d) => !(w?.kind === 'city' && d.name === w.name)).map((d, i) => ({
      key: `city:${d.name}`, lat: d.lat, lon: d.lon, label: d.name, big: i === 0 || !!d.curated,
      note: cityPrices[d.name] ? euros(cityPrices[d.name].each) : '' }));
  }, [info, focus, cityPrices, mix, mixDots, w]);

  useEffect(() => { document.body.classList.toggle('map-open', full); return () => document.body.classList.remove('map-open'); }, [full]);

  const others = saved.people.length;
  const whoText = others ? `${others + 1} people` : 'Only me';
  const startMix = (m: Mix) => {
    if (!me.from) { setOpen(null); setEditing('who'); return; }
    setOpen(null); setMixDots([]); setMix(m); setMixOpen(true);
  };
  const mixTitle = !mix ? '' : mix.kind === 'layover' ? `Layovers on the way to ${mix.target}` : mix.kind === 'pair' ? `${mix.target} and another city` : `Meet in the middle${mix.country ? ` in ${mix.country}` : ''}`;
  const cityShown = w && w.kind === 'city' && !tapped;
  return (
    <div className={`screen roam${editing ? ' editing' : ''}`}>
      <div className="screen-top">
        <div><h1>Roam</h1><p>Where can you go, and for how much?</p></div>
        <MeButton />
      </div>

      <button className="roam-bar" onClick={() => setEditing('where')} aria-label={`Search: ${w ? w.name : 'Anywhere'}, ${whenText(saved.when)}, ${whoText}. Change`}>
        <IconSearch />
        <span><b>{w ? w.name : saved.ask ? saved.ask.text : 'Anywhere'}</b><small>{whenText(saved.when)} · {whoText}</small></span>
      </button>

      <div className={`roam-map${full ? ' full' : ''}`}>
        <TripMap center={w ? { lat: w.lat, lon: w.lon } : { lat: 30, lon: 12 }} frame="center" pins={pins}
          maxZoom={w ? (w.kind === 'city' ? 7 : 3.4) : full ? 1 : 0.35} height={400}
          gestures="full" labels numbers={false} line={false} countries={paint} outlined={focus || undefined} dots={dots}
          onDot={(key) => {
            const [kind, name] = key.split(/:(.*)/);
            if (kind === 'mix') { setOpen({ name, kind: 'city' }); return; }
            setOpen({ name, kind: 'city', country: focus || undefined });
          }}
          onPin={(key) => { const [kind, name] = key.split(/:(.*)/); if (kind === 'city') setOpen({ name, kind: 'city', country: w?.country }); }}
          onPick={(p) => {
            if (p.kind === 'country') { setTapped(p.name); setMix(null); setMixDots([]); }
            setOpen({ name: p.name, kind: p.kind, country: p.kind === 'city' ? focus || undefined : undefined });
          }} />
        <button className="roam-full" onClick={() => setFull(!full)} aria-label={full ? 'Leave full screen' : 'Full screen'}>{full ? <IconShrink /> : <IconExpand />}</button>
        {mix ? (
          <div className="roam-chip roam-mixchip">
            <button onClick={() => setMixOpen(true)}><span className="roam-chip-ic"><MixIcon kind={mix.kind} /></span><span>{mixTitle}</span><small>{mixDots.length ? `${mixDots.length} places · see the list` : 'Working it out…'}</small></button>
            <button className="back" aria-label="Close" onClick={() => { setMix(null); setMixDots([]); }}><IconClose /></button>
          </div>
        ) : focus ? (
          <div className="roam-chip roam-mixchip">
            <button onClick={() => setOpen(cityShown ? w! : { name: focus, kind: 'country' })}>
              <Picture name={cityShown ? w!.name : focus} country={focus} alt="" />
              <span>{cityShown ? w!.name : focus}</span><small>{info ? `${info.dots.length} cities · see trips and details` : 'Finding the cities…'}</small>
            </button>
            {tapped && <button className="back" aria-label="Close" onClick={() => setTapped(null)}><IconClose /></button>}
          </div>
        ) : flying.length >= 2 ? (
          <button className="roam-meet" onClick={() => startMix({ kind: 'meet', target: '' })}><MixIcon kind="meet" />Meet in the middle</button>
        ) : null}
        <Legend layer={saved.layer} range={range} world={world} ask={saved.ask} onClearAsk={() => set({ ask: null })} />
        <Layers layer={saved.layer} onPick={(layer) => set({ layer })} />
      </div>

      {editing && (
        <SearchPanel step={editing} setStep={setEditing} people={people} where={w} when={saved.when} holidays={holidays} ask={saved.ask || null}
          onWhere={(where) => set({ where, ask: null })} onWhen={(when) => set({ when })}
          onAsk={(a, m) => {
            const now = new Date();
            set({ ask: a, where: null, ...(m ? { when: { kind: 'month', month: m, year: m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear() } } : {}) });
          }}
          onMe={(p) => set({ me: { from: p.from, passports: p.passports } })}
          onPeople={(list) => set({ people: list })}
          onClear={() => set({ people: [], where: null, when: { kind: 'any' }, ask: null })}
          onClose={() => setEditing('')} />
      )}
      {open && (
        <PlaceSheet place={open} month={month} world={byName} cityPrices={cityPrices} people={people} flying={flying.length} timing={timing}
          when={saved.when}
          onOpen={setOpen} onClose={() => setOpen(null)}
          onMix={startMix}
          onExplore={(q) => navigate(`/explore?q=${encodeURIComponent(q)}`)} />
      )}
      {mix && mixOpen && (
        <Sheet title={mixTitle} onClose={() => setMixOpen(false)}>
          <MixList mix={mix} me={me} people={people} group={group} timing={timing}
            onDots={setMixDots}
            onOpen={(p) => { setMixOpen(false); setOpen(p); }}
            onExplore={(q) => navigate(`/explore?q=${encodeURIComponent(q)}`)}
            onShow={() => setMixOpen(false)} />
        </Sheet>
      )}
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

function Legend({ layer, range, world, ask, onClearAsk }: { layer: Layer; range: number[] | null; world: RoamWorld | null; ask?: Ask | null; onClearAsk: () => void }) {
  const chip = ask ? <span className="roam-suggest"><i style={{ background: SUGGEST }} />Suggested<button aria-label="Clear the suggestions" onClick={onClearAsk}><IconClose size={11} /></button></span> : null;
  if (layer === 'none') return chip ? <div className="roam-legend">{chip}</div> : null;
  if (layer === 'visa') {
    if (world && !world.with_passports) return <div className="roam-legend">{chip}<span>Add a passport in the search bar to see visas</span></div>;
    return <div className="roam-legend">{chip}{(Object.keys(VISA_COLOURS) as (keyof typeof VISA_COLOURS)[]).map((g) => <span key={g}><i style={{ background: VISA_COLOURS[g] }} />{VISA_TEXT[g]}</span>)}</div>;
  }
  if (world && !world.priced) return <div className="roam-legend">{chip}<span>Add where you fly from to see prices</span></div>;
  return (
    <div className="roam-legend">
      {chip}<span>{range ? euros(range[0]) : '…'}</span><i className="roam-scale" /><span>{range ? euros(range[1]) : ''}</span><small>flights, each</small>
    </div>
  );
}

/** The search bar open: where, when and who, one open at a time. */
function SearchPanel({ step, setStep, people, where, when, holidays, ask, onWhere, onWhen, onAsk, onMe, onPeople, onClear, onClose }: {
  step: 'where' | 'when' | 'who'; setStep: (s: 'where' | 'when' | 'who') => void; people: Person[]; where: Where; when: When; holidays: LongWeekend[];
  ask: Ask | null; onWhere: (w: Where) => void; onWhen: (w: When) => void; onAsk: (a: Ask, month: number | null) => void;
  onMe: (p: Person) => void; onPeople: (p: Person[]) => void; onClear: () => void; onClose: () => void;
}) {
  const account = useAccount();
  const [edit, setEdit] = useState('');          // the id of the person being edited, or "new"
  const [dates, setDates] = useState(false);
  const [range, setRange] = useState(when.kind === 'dates' ? { start: when.start, end: when.end } : { start: '', end: '' });
  const [flexible, setFlexible] = useState(false);
  const [text, setText] = useState(ask?.text || '');
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState(ask?.say || '');
  const others = people.filter((p) => !p.me);
  const saved: Person[] = account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from, passports: f.passports }))
    .filter((f) => !others.some((p) => p.id === f.id));
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 9 }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth() + i, 1); return { month: d.getMonth() + 1, year: d.getFullYear() }; });
  }, []);
  const weekends = useMemo(() => {
    const first = nextFriday(addDays(todayIso(), 1));
    return Array.from({ length: 10 }, (_, i) => {
      const start = addDays(first, i * 7), end = addDays(start, 2);
      const h = holidays.find((x) => x.start <= addDays(end, 1) && x.end >= start);
      return { start, end: h && h.end > end ? h.end : end, long: !!h };
    });
  }, [holidays]);
  const whoText = others.length ? `${others.length + 1} people` : 'Only me';
  const len = when.kind === 'any' || when.kind === 'month' ? when.len || 'any' : null;
  const send = async () => {
    const q = text.trim();
    if (!q) return;
    setAsking(true); setSaid('');
    try {
      const got = await exploreAsk(q, people.map((p) => p.from || '').filter(Boolean));
      setSaid(got.say);
      if (got.countries.length) onAsk({ text: q, countries: got.countries, say: got.say }, got.month);
    } catch { setSaid('That could not be answered right now. Try again in a moment.'); }
    setAsking(false);
  };
  return (
    <div className="roam-panel-back" onClick={onClose}>
      <div className="roam-panel" onClick={(e) => e.stopPropagation()}>
        <div className="roam-panel-top"><button className="back" aria-label="Close" onClick={onClose}><IconClose /></button></div>

        <section className={`roam-sec${step === 'where' ? ' on' : ''}`}>
          {step !== 'where' ? <button className="roam-sec-head" onClick={() => setStep('where')}><span>Where</span><b>{where ? where.name : ask ? ask.text : 'Anywhere'}</b></button> : (
            <>
              <h2>Where to?</h2>
              <PlaceSearch id="roam-where" label="Destination" placeholder="Search a country or city" autoFocus={!where && !ask}
                onPick={(h) => { onWhere({ name: h.name, kind: h.kind, country: h.country, lat: h.lat, lon: h.lon }); setStep('when'); }} />
              <div className="roam-opts">
                <button aria-pressed={!where && !ask} onClick={() => { onWhere(null); setStep('when'); }}><IconPin />Anywhere</button>
                {where && <button aria-pressed="true"><IconPin />{where.name}</button>}
              </div>
              <form className="roam-ask" onSubmit={(e) => { e.preventDefault(); send(); }}>
                <IconSpark />
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or describe it: warm beaches in March" aria-label="Describe the trip for the AI" />
                <button className="btn" disabled={!text.trim() || asking}>{asking ? '…' : 'Ask'}</button>
              </form>
              {asking && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding countries that fit…</p>}
              {said && !asking && <p className="roam-said">{said}</p>}
            </>
          )}
        </section>

        <section className={`roam-sec${step === 'when' ? ' on' : ''}`}>
          {step !== 'when' ? <button className="roam-sec-head" onClick={() => setStep('when')}><span>When</span><b>{whenText(when)}</b></button> : (
            <>
              <h2>When?</h2>
              <div className="roam-opts">
                <button aria-pressed={when.kind === 'any'} onClick={() => onWhen({ kind: 'any', len: len || undefined })}>Any dates</button>
                <button aria-pressed={when.kind === 'weekends'} onClick={() => onWhen({ kind: 'weekends' })}>Weekends only</button>
                <button aria-pressed={when.kind === 'holidays'} onClick={() => onWhen({ kind: 'holidays' })}>Holidays and long weekends</button>
                <button aria-pressed={when.kind === 'dates'} onClick={() => setDates(true)}><IconCal />{when.kind === 'dates' ? rangeText(when.start, when.end) : 'Exact dates'}</button>
              </div>
              {when.kind === 'weekends' && (
                <>
                  <p className="roam-small">Any weekend, or pick one{weekends.some((x) => x.long) ? ' (long ones are marked)' : ''}</p>
                  <div className="roam-months roam-wknd">
                    <button aria-pressed={!when.start} onClick={() => onWhen({ kind: 'weekends' })}><b>Any</b><small>weekend</small></button>
                    {weekends.map((x) => (
                      <button key={x.start} aria-pressed={when.start === x.start} className={x.long ? 'long' : ''} onClick={() => onWhen({ kind: 'weekends', start: x.start })}>
                        <b>{shortDate(x.start)}</b><small>{x.long ? 'long weekend' : `to ${shortDate(x.end)}`}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {when.kind === 'holidays' && (
                <>
                  <p className="roam-small">{holidays.length ? 'Public holidays where you live, with the weekend they touch' : 'Add your home city on your profile to see your public holidays.'}</p>
                  <div className="roam-hols">
                    {holidays.length > 0 && <button aria-pressed={!when.start} onClick={() => onWhen({ kind: 'holidays' })}><b>The next one</b><small>{rangeText(holidays[0].start, holidays[0].end)}</small></button>}
                    {holidays.map((h) => (
                      <button key={h.start} aria-pressed={when.start === h.start} onClick={() => onWhen({ kind: 'holidays', start: h.start, end: h.end, name: h.name })}>
                        <b>{h.name}</b><small>{h.start === h.end ? `${["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][weekday(h.start)]} ${shortDate(h.start)} · one day` : `${rangeText(h.start, h.end)} · ${daysBetween(h.start, h.end) + 1} days`}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <p className="roam-small">Or a month</p>
              <div className="roam-months">
                {months.map((m) => (
                  <button key={`${m.year}-${m.month}`} aria-pressed={when.kind === 'month' && when.month === m.month && when.year === m.year}
                    onClick={() => onWhen({ kind: 'month', ...m, len: len || undefined })}><b>{MONTHS_SHORT[m.month - 1]}</b><small>{m.year}</small></button>
                ))}
              </div>
              {len && (
                <>
                  <p className="roam-small">How long</p>
                  <div className="roam-opts" style={{ marginTop: 0 }}>
                    {(Object.keys(LEN) as Len[]).map((l) => (
                      <button key={l} aria-pressed={len === l} onClick={() => onWhen(when.kind === 'month' ? { ...when, len: l } : { kind: 'any', len: l })}>{LEN[l].text}</button>
                    ))}
                  </div>
                </>
              )}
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

/** Twelve small bars, one per month: the height is the average daily temperature, the chosen month darker. */
function WeatherStrip({ months, month }: { months: ClimateMonth[]; month?: number }) {
  const avg = months.map((m) => (m.high + m.low) / 2);
  const lo = Math.min(...avg), hi = Math.max(...avg);
  return (
    <div className="roam-weather" aria-label="Average daily temperature month by month">
      {months.map((m, i) => (
        <span key={m.name} className={month === i + 1 ? 'on' : ''} title={`${m.name}: ${Math.round(avg[i])}° on an average day, ${Math.round(m.rain_mm)} mm of rain`}>
          <b>{Math.round(avg[i])}°</b><i style={{ height: 8 + Math.round(((avg[i] - lo) / Math.max(1, hi - lo)) * 24) }} /><em>{m.name.slice(0, 1)}</em>
        </span>
      ))}
    </div>
  );
}

function punchline(name: string, h: string[]) {
  if (h.length >= 3) return `${h[0]}, ${h[1]} and ${h[2]} in ${name}`;
  if (h.length === 2) return `${h[0]} and ${h[1]} in ${name}`;
  if (h.length === 1) return `${h[0]} in ${name}`;
  return '';
}

/** A country or a city, full: v1's card, as a screen from the bottom. */
function PlaceSheet({ place, month, world, cityPrices, people, flying, timing, when, onOpen, onClose, onMix, onExplore }: {
  place: Place; month?: number; world: Map<string, RoamCountry>; cityPrices: Record<string, { each: number; total: number }>;
  people: Person[]; flying: number; timing: { depart?: string; nights?: number }; when: When;
  onOpen: (p: Place) => void; onClose: () => void; onMix: (m: Mix) => void; onExplore: (q: string) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [city, setCity] = useState<CityInfo | null>(null);
  const [country, setCountry] = useState<CountryInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [pics, setPics] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [price, setPrice] = useState<{ each: number; total: number } | null>(null);
  const ideaTrips = useTrips().filter((t) => !t.destination);
  useEffect(() => {
    let live = true;
    setCity(null); setCountry(null); setFailed(false); setPics([]); setPrice(null);
    if (place.kind === 'city') cityInfo(place.name, month).then((i) => live && setCity(i)).catch(() => live && setFailed(true));
    else getCountry(place.name, month).then((i) => live && setCountry(i)).catch(() => live && setFailed(true));
    (place.kind === 'country' ? countryPictures(place.name, 8) : picturesOf(place.name, 8)).then((p) => live && setPics(p));
    return () => { live = false; };
  }, [place.name, place.kind, month]);
  const where = place.kind === 'city' ? city?.country || place.country : place.name;
  const facts = where ? world.get(where) : undefined;
  const info = city || country;
  const best = country ? (country.best_place?.name || country.places?.[0]?.name || country.cities[0]) : null;
  // The price for this city, or the country's best destination
  const priceFor = place.kind === 'city' ? place.name : best;
  useEffect(() => {
    let live = true;
    if (!priceFor || !flying) return;
    if (cityPrices[priceFor]) { setPrice(cityPrices[priceFor]); return; }
    roamPlaces({ people: people.map((p) => ({ from: p.from, passports: p.passports })), ...timing, places: [priceFor] })
      .then((r) => live && setPrice(r.places[priceFor] || null)).catch(() => {});
    return () => { live = false; };
  }, [priceFor, flying]); // eslint-disable-line react-hooks/exhaustive-deps

  const climate = info?.climate;
  const day = info?.costs ? info.costs.stay + info.costs.food + info.costs.transport : null;
  const spot = country?.places?.find((p) => p.highlights.length) || null;
  const highlights = city ? city.highlights : spot?.highlights || [];
  const sell = punchline(city ? place.name : spot?.name || '', highlights);
  const target = place.kind === 'city' ? place.name : best || facts?.city || '';
  const idea: Idea = { place: place.name, country: place.kind === 'city' ? (where || '') : place.name, kind: place.kind, why: '', tags: [] };
  const keep = (tripId: string) => {
    updateTrip(tripId, (t) => (t.vibe?.ideas?.some((i) => i.place === idea.place) ? t : { ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...(t.vibe?.ideas || []), idea] } }));
    toast(`${place.name} added`); setSaving(false); onClose();
  };
  const also = country ? country.dots.map((d) => d.name).filter((n) => n !== best && !country.cities.includes(n)).slice(0, 6) : [];
  const line = (label: string, text: string) => <p className="roam-line"><b>{label}</b> {text}</p>;
  const prefix = when.kind === 'weekends' ? 'Weekend trips' : when.kind === 'holidays' ? 'Long weekend trips' : 'Trips';
  const n = people.length;
  return (
    <Sheet title={place.name} onClose={onClose}>
      <div className="ex-pics">
        {(pics.length ? pics : [null]).map((u, i) => u ? <img key={u} src={u} alt="" loading={i ? 'lazy' : undefined} /> : <Picture key="one" name={place.name} country={where} wide={place.kind === 'country'} alt="" />)}
      </div>
      <div className="roam-sub">
        <span>{place.kind === 'city' ? where : 'Country'}</span>
        {info?.safety && (
          country?.safety?.advice_url
            ? <a className={`roam-safety is-${info.safety.level}`} href={country.safety.advice_url} target="_blank" rel="noopener noreferrer" title="A general guide only. Check your own government's advice before booking.">{info.safety.label}</a>
            : <span className={`roam-safety is-${info.safety.level}`}>{info.safety.label}</span>
        )}
      </div>
      {failed && <p className="small muted">No details for this place yet.</p>}
      {!info && !failed && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Getting what we know about this {place.kind}…</p>}
      {sell && <p className="roam-punch">{sell}</p>}

      <div className="roam-facts roam-group">
        {place.kind === 'country' && facts?.city_price != null && facts.city && <div><small>Cheapest flight · {facts.city}</small><b>{euros(facts.city_price)}</b><span>{n > 1 ? 'each, ' : ''}round trip</span></div>}
        {place.kind === 'country' && best && best !== facts?.city && <div><small>Best destination · {best}</small><b>{price ? euros(price.each) : flying ? '…' : '—'}</b><span>{price ? `${n > 1 ? 'each, ' : ''}round trip` : flying ? 'pricing' : 'add where you fly from'}</span></div>}
        {place.kind === 'city' && <div><small>Flight{n > 1 ? ', each' : ''}</small><b>{price ? euros(price.each) : flying ? '…' : '—'}</b><span>{flying ? 'round trip' : 'add where you fly from'}</span></div>}
        {facts?.visa && <div><small>Visa{n > 1 ? ', for everyone' : ''}</small><b><i className="roam-dot" style={{ background: VISA_COLOURS[facts.visa.group] }} />{facts.visa.label}</b></div>}
        {day != null && <div><small>A day there</small><b>{euros(day)}</b><span>each: {euros(info!.costs!.stay)} bed, {euros(info!.costs!.food)} food, {euros(info!.costs!.transport)} around</span></div>}
      </div>
      {n > 1 && (place.kind === 'country' ? facts?.city_price != null : !!price) && (
        <p className="roam-line"><b>Group of {n}:</b> {euros(place.kind === 'country' ? facts!.city_price! * n : price!.total)} in all for the flights</p>
      )}

      {climate && (
        <div className="roam-block">
          <h3 className="ex-sub">When to go</h3>
          {climate.best_months?.length ? line('Best time to visit:', `${climate.best_months.join(', ')}${climate.rough ? ' (a rough guess)' : ''}`) : null}
          {climate.month && line(`${climate.month.name}:`, `${Math.round((climate.month.high + climate.month.low) / 2)}° on an average day, about ${Math.round(climate.month.rain_mm)} mm of rain${climate.place ? ` in ${climate.place}` : ''}`)}
          {climate.months && climate.months.length === 12 && <WeatherStrip months={climate.months} month={month} />}
          <small className="muted">{climate.rough ? 'Best months are a rough guess from the latitude' : 'Typical weather, not a forecast'}</small>
        </div>
      )}

      {highlights.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">{city ? 'What to do' : `A ${Math.min(3, highlights.length)}-day taste of ${spot?.name}`}</h3>
          <div className="roam-todo">{highlights.slice(0, city ? 6 : 4).map((h) => <figure key={h}><Picture name={h} country={where} alt="" /><figcaption>{h}</figcaption></figure>)}</div>
        </div>
      )}

      {country && country.cities.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">Where to go</h3>
          <div className="roam-cities">{country.cities.map((c) => (
            <button key={c} onClick={() => onOpen({ name: c, kind: 'city', country: country.country })}>
              <Picture name={c} country={country.country} alt="" /><span>{c}</span>{cityPrices[c] && <small>{euros(cityPrices[c].each)}</small>}
            </button>
          ))}</div>
        </div>
      )}

      {(country?.facts || also.length > 0 || (city?.airports && city.airports.length > 1)) && (
        <div className="roam-block">
          <h3 className="ex-sub">Good to know</h3>
          {country?.facts && line('Capital:', country.facts.capital)}
          {country?.facts && line('Money and language:', `${country.facts.currency} · ${country.facts.languages}`)}
          {country?.facts?.plugs && line('Plugs:', `type ${country.facts.plugs} · drives on the ${country.facts.drives}`)}
          {city?.airports && city.airports.length > 1 && line('Airports:', city.airports.join(', '))}
          {also.length > 0 && <p className="roam-line"><b>Also try:</b> {also.map((a, i) => <span key={a}>{i ? ', ' : ''}<button className="roam-inline" onClick={() => onOpen({ name: a, kind: 'city', country: country!.country })}>{a}</button></span>)}</p>}
          {info?.safety && <small className="muted">Safety is a general guide, not official advice</small>}
        </div>
      )}

      {city?.nearby_ground && city.nearby_ground.length > 0 && (
        <div className="roam-block">
          <h3 className="ex-sub">Close by, by train or bus</h3>
          <div className="roam-near">
            {city.nearby_ground.map((g) => (
              <button key={g.name} onClick={() => onOpen({ name: g.name, kind: 'city', country: g.country })}>
                <b>{g.name}</b><span>{g.best.name} · {g.best.hours} h · €{g.best.price.low}–{g.best.price.high}</span>{g.day_trip && <small>Day trip</small>}
              </button>
            ))}
          </div>
          <small className="muted">Times and prices are estimates.</small>
        </div>
      )}

      <div className="roam-block">
        <h3 className="ex-sub">Mix the trip</h3>
        <div className="roam-mix">
          <button disabled={!target} onClick={() => onMix({ kind: 'layover', target })}><MixIcon kind="layover" /><b>Find me a layover</b><span>A night or two somewhere on the way{target && place.kind === 'country' ? ` to ${target}` : ''}</span></button>
          <button disabled={!target} onClick={() => onMix({ kind: 'pair', target })}><MixIcon kind="pair" /><b>Combine with another city</b><span>Fly into {target || 'one city'}, home from another</span></button>
          {flying >= 2 && <button onClick={() => onMix({ kind: 'meet', target: '', country: where })}><MixIcon kind="meet" /><b>Meet in the middle</b><span>Where in {where} is cheapest and fairest for everyone</span></button>}
        </div>
      </div>

      <div className="ex-actions">
        <button className="btn big" onClick={() => onExplore(`${prefix} ${place.kind === 'country' ? 'in' : 'around'} ${place.name}`)}>Explore trips here</button>
        <button className="btn ghost big" onClick={() => navigate(`/add?place=${encodeURIComponent(place.name)}`)}>Plan a trip here</button>
        {ideaTrips.length > 0 && <button className="btn ghost big" onClick={() => setSaving(!saving)}>Add to an idea</button>}
        {saving && <div className="roam-ideas">{ideaTrips.map((t) => <button key={t.id} onClick={() => keep(t.id)}>{t.title}<small>{(t.vibe?.ideas || []).length} places</small></button>)}</div>}
      </div>
    </Sheet>
  );
}

function MixIcon({ kind }: { kind: Mix['kind'] }) {
  const p = { viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, 'aria-hidden': true };
  if (kind === 'layover') return <svg {...p}><circle cx="5" cy="17" r="2" /><circle cx="19" cy="7" r="2" /><circle cx="12" cy="12" r="1.6" /><path d="M6.6 15.6l3.9-2.6M13.6 11l3.8-2.6" /></svg>;
  if (kind === 'pair') return <svg {...p}><circle cx="7" cy="12" r="3" /><circle cx="17" cy="12" r="3" /><path d="M10 12h4" /></svg>;
  return <svg {...p}><circle cx="4.5" cy="6" r="2" /><circle cx="19.5" cy="6" r="2" /><circle cx="12" cy="19" r="2" /><circle cx="12" cy="11" r="2.4" /><path d="M6.2 7.2l3.8 2.6M17.8 7.2 14 9.8M12 17v-3.6" /></svg>;
}

/** The results of mixing a trip, as a list (the map shows them as dots). */
function MixList({ mix, me, people, group, timing, onDots, onOpen, onExplore, onShow }: {
  mix: Mix; me: Person; people: Person[]; group: { from?: string; passports?: string[]; name?: string }[]; timing: { depart?: string; nights?: number };
  onDots: (d: MapDot[]) => void; onOpen: (p: Place) => void; onExplore: (q: string) => void; onShow: () => void;
}) {
  const [nights, setNights] = useState(1);
  const [lay, setLay] = useState<Layovers | null>(null);
  const [pairs, setPairs] = useState<{ first: string; base_each: number; cities: PairCity[] } | null>(null);
  const [meet, setMeet] = useState<MeetCity[] | null>(null);
  const [problem, setProblem] = useState('');
  const passports = [...new Set(people.flatMap((p) => p.passports || []))];
  useEffect(() => {
    let live = true;
    setProblem(''); setLay(null); setPairs(null); setMeet(null);
    const fail = (e: unknown) => live && setProblem(e instanceof Error && e.message ? e.message : 'That could not be worked out right now.');
    if (mix.kind === 'layover') layovers(me.from!, mix.target, nights, timing.depart, passports).then((r) => live && setLay(r)).catch(fail);
    if (mix.kind === 'pair') roamPair({ people: group, ...timing, nights: timing.nights || 6, first: mix.target }).then((r) => live && setPairs(r)).catch(fail);
    if (mix.kind === 'meet') roamMeet({ people: group, ...timing, country: mix.country }).then((r) => live && setMeet(r.cities)).catch(fail);
    return () => { live = false; };
  }, [mix.kind, mix.target, mix.country, nights]); // eslint-disable-line react-hooks/exhaustive-deps

  const hubs = lay ? Object.entries(lay.hubs).slice(0, 10) : [];
  const where = useWhereIs(hubs.map(([name]) => name));
  useEffect(() => {
    if (pairs) onDots(pairs.cities.map((c, i) => ({ key: `mix:${c.name}`, lat: c.lat, lon: c.lon, label: c.name, note: `${c.extra_each >= 0 ? '+' : '−'}${euros(Math.abs(c.extra_each))}`, big: i < 3, tone: 'accent' })));
    else if (meet) onDots(meet.map((c, i) => ({ key: `mix:${c.name}`, lat: c.lat, lon: c.lon, label: c.name, note: `${euros(c.each)} each`, big: i < 3, tone: 'accent' })));
    else if (lay) onDots(hubs.filter(([name]) => where[name]).map(([name, h], i) => ({ key: `mix:${name}`, lat: where[name]!.lat, lon: where[name]!.lon, label: name, note: euros(h.flights_eur), big: i < 3, tone: 'accent' })));
  }, [pairs, meet, lay, Object.keys(where).length]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = !problem && !lay && !pairs && !meet;
  return (
    <div className="roam-mixlist">
      {mix.kind === 'layover' && (
        <>
          <p className="small muted" style={{ margin: '0 0 10px' }}>From {me.from} to {mix.target}, with a stop on two separate tickets.</p>
          <div className="seg" role="group" aria-label="Nights in the stop" style={{ alignSelf: 'flex-start', marginBottom: 12 }}>
            {[0, 1, 2, 3].map((k) => <button key={k} aria-pressed={nights === k} onClick={() => setNights(k)}>{k === 0 ? 'Same day' : `${k} night${k > 1 ? 's' : ''}`}</button>)}
          </div>
        </>
      )}
      {mix.kind === 'pair' && pairs && <p className="small muted" style={{ margin: '0 0 10px' }}>A return trip to {pairs.first} is about {euros(pairs.base_each)} each. Fly into {pairs.first}, get to the second city, and fly home from there:</p>}
      {mix.kind === 'meet' && <p className="small muted" style={{ margin: '0 0 10px' }}>Where {group.filter((g) => g.from).length} of you get together for the least, with fares close for everyone.</p>}
      {busy && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Working it out…</p>}
      {problem && <p className="acc-error">{problem}</p>}

      {lay && (
        <>
          {lay.direct && <div className="roam-res direct"><span className="roam-res-txt"><b>Direct, no stop</b><span>{euros(lay.direct.flight)} one way</span></span></div>}
          {!hubs.length && <p className="small muted">No stop on the way works for these flights.</p>}
          {hubs.map(([name, h]) => (
            <button key={name} className="roam-res" onClick={() => onOpen({ name, kind: 'city' })}>
              <Picture name={name} alt="" />
              <span className="roam-res-txt">
                <b>{name}</b>
                <span>{euros(h.inbound.flight)} + {euros(h.outbound.flight)} = {euros(h.flights_eur)}{h.vs_direct_eur != null ? ` · ${h.vs_direct_eur <= 0 ? `${euros(-h.vs_direct_eur)} less` : `${euros(h.vs_direct_eur)} more`} than direct` : ''}</span>
                {h.nights > 0 && <small>{h.nights} night{h.nights > 1 ? 's' : ''} there: about {euros(h.time_there.eur)} each</small>}
              </span>
              <i className={`roam-risk is-${h.risk}`}>{h.risk === 'high' ? 'Risky' : h.risk === 'medium' ? 'Some risk' : 'Low risk'}</i>
            </button>
          ))}
          {lay.notes.slice(0, 2).map((t) => <p key={t} className="small muted">{t}</p>)}
        </>
      )}

      {pairs && pairs.cities.map((c) => (
        <div key={c.name} className="roam-res">
          <Picture name={c.name} country={c.country} alt="" />
          <button className="roam-res-txt" onClick={() => onOpen({ name: c.name, kind: 'city', country: c.country })}>
            <b>{c.name}</b>
            <span>{c.between.by}{c.between.hours ? ` · ${c.between.hours} h` : ''} · about {euros(c.between.eur)} between</span>
            <small>{c.extra_each >= 0 ? `${euros(c.extra_each)} more` : `${euros(-c.extra_each)} less`} each than {pairs.first} alone</small>
          </button>
          <button className="btn ghost" onClick={() => onExplore(`Trips with ${pairs.first} and ${c.name}`)}>Trips</button>
        </div>
      ))}

      {meet && !meet.length && <p className="small muted">No city works for everyone's flights yet.</p>}
      {meet && meet.map((c) => (
        <button key={c.name} className="roam-res" onClick={() => onOpen({ name: c.name, kind: 'city', country: c.country })}>
          <Picture name={c.name} country={c.country} alt="" />
          <span className="roam-res-txt">
            <b>{c.name}<small> · {c.country}</small></b>
            <span>{euros(c.each)} each · {euros(c.total)} in all</span>
            <small>{c.parts.map((p) => `${p.name} ${euros(p.eur)}`).join(' · ')}</small>
          </span>
        </button>
      ))}

      {(lay || pairs || meet) && <button className="btn big" style={{ marginTop: 12 }} onClick={onShow}>See them on the map</button>}
      <p className="small muted">Prices are estimates from stored fares, per person.</p>
    </div>
  );
}
