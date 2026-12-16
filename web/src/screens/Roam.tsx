import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CityFlights } from '../components/CityFlights';
import { IconClose, IconExpand, IconPlus, IconSearch, IconShrink, IconSpark } from '../components/Icons';
import { MeButton } from '../components/MeButton';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { MixIcon, PlaceOverview, usePlaceData, usePlacePrice } from '../components/PlaceOverview';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { MapDot, MapPin, TripMap } from '../components/TripMap';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { WhenPicker } from '../components/WhenPicker';
import { useAccount } from '../lib/account';
import { CountryInfo, exploreAsk, Layovers, layovers, MeetCity, PairCity, PlaceHit, PlacePrice, RoamCountry, roamMeet, roamPair, roamPlaces, RoamWorld, roamWorld, searchPlaces } from '../lib/api';
import { useWhereIs } from '../lib/geo';
import { countryPictures } from '../lib/pictures';
import { Ask, euros, getCountry, Layer, LongWeekend, Mix, Place, Timing, tripsPrefix, useRoam, useRoamGroup, VISA_COLOURS, VISA_TEXT, When, Where, whenText } from '../lib/roamState';
import { Idea, Person, updateTrip, useTrips } from '../lib/trips';

// Roam: where can you go, and for how much (v1's "Explore the map"). One search bar, compact until tapped: where (one box for a
// country, a city, a region or a few words for the AI: "somewhere warm in March"), when (specific dates, or flexible: weekends,
// holidays, leaving on a weekday evening, in any months) and who (each with the city they fly from and their passports).
// Below it, a map or a list (the button by the title). The map shows a layer (nothing, visas for the whole group, or prices) and,
// once a country is searched or tapped, its cities as dots with the group's price; only those are named then. A country opens a
// sheet with everything v1's card said; a city opens its own page. A city searched for is its flights, without a map.

const SUGGEST = '#3b82f6';
const LAYERS: { id: Layer; title: string }[] = [{ id: 'none', title: 'Nothing' }, { id: 'visa', title: 'Visa requirements' }, { id: 'price', title: 'Prices' }];
type View = 'map' | 'list';
export const cityPath = (p: Place) => `/roam/city/${encodeURIComponent(p.name)}${p.country ? `?country=${encodeURIComponent(p.country)}` : ''}`;

export default function Roam() {
  const navigate = useNavigate();
  const [saved, set] = useRoam();
  const { me, people, flying, apart, holidays, timing, month, group } = useRoamGroup();
  const view: View = saved.view === 'list' ? 'list' : 'map';
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<'' | 'where' | 'when' | 'who'>('');
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState<string | null>(null);         // the country whose sheet is open
  const mix = saved.mix || null;
  const [mixOpen, setMixOpen] = useState(false);
  const [mixDots, setMixDots] = useState<MapDot[]>([]);
  const openPlace = (p: Place) => { if (p.kind === 'city') navigate(cityPath(p)); else setOpen(p.name); };

  // The visas and prices of every country for these people and dates
  const [world, setWorld] = useState<RoamWorld | null>(null);
  const ask = JSON.stringify({ people: group, ...timing });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => roamWorld(JSON.parse(ask)).then((w) => live && setWorld(w)).catch(() => live && setWorld(null)), 150);
    return () => { live = false; clearTimeout(t); };
  }, [ask]);
  const byName = useMemo(() => new Map(Object.values(world?.countries || {}).map((c) => [c.name, c])), [world]);

  // The country zoomed into: the one tapped, else the one searched
  const w = saved.where;
  const [tapped, setTapped] = useState<string | null>(null);
  const focus = tapped || (w?.kind === 'country' ? w.name : null);
  useEffect(() => { setTapped(null); }, [w?.name]);
  const [info, setInfo] = useState<CountryInfo | null>(null);
  useEffect(() => {
    let live = true;
    setInfo(null);
    if (focus) getCountry(focus, month).then((i) => live && setInfo(i)).catch(() => {});
    return () => { live = false; };
  }, [focus, month]);
  // The group's price to each city of that country
  const [cityPrices, setCityPrices] = useState<Record<string, PlacePrice>>({});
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
  const pins: MapPin[] = useMemo(() => people.filter((p) => p.from && homes[p.from!]).map((p) => ({ key: `home:${p.id}`, lat: homes[p.from!]!.lat, lon: homes[p.from!]!.lon,
    label: p.me ? 'You' : p.name, sub: p.from, picture: '', initial: (p.me ? 'Y' : p.name[0] || '?').toUpperCase() })),
  [JSON.stringify(people.map((p) => [p.id, p.from])), homes]); // eslint-disable-line react-hooks/exhaustive-deps

  // The dots: the mixed trip's places when one is showing, else the cities of the country zoomed into
  const dots: MapDot[] = useMemo(() => {
    if (mix && mixDots.length) return mixDots;
    if (!info || info.country !== focus) return [];
    return info.dots.map((d, i) => ({ key: `city:${d.name}`, lat: d.lat, lon: d.lon, label: d.name, big: i === 0 || !!d.curated,
      note: cityPrices[d.name] ? euros(cityPrices[d.name].each) : '' }));
  }, [info, focus, cityPrices, mix, mixDots]);

  useEffect(() => { document.body.classList.toggle('map-open', full); return () => document.body.classList.remove('map-open'); }, [full]);

  const others = saved.people.length;
  const whoText = others ? `${others + 1} people` : 'Only me';
  const startMix = (m: Mix) => {
    if (!me.from) { setOpen(null); setEditing('who'); return; }
    setOpen(null); setMixDots([]); set({ mix: m }); setMixOpen(true);
  };
  const mixTitle = !mix ? '' : mix.kind === 'layover' ? `Layovers on the way to ${mix.target}` : mix.kind === 'pair' ? `${mix.target} and another city` : `Meet in the middle${mix.country ? ` in ${mix.country}` : ''}`;
  const city = w?.kind === 'city' && !mix ? w : null;
  const sameCity = flying.length >= 2 && !apart ? flying[0].from : '';
  const views: ViewOption<View>[] = [
    { id: 'map', title: 'Map', line: 'The world, coloured by visas or prices', demo: <span className="ex-demo-card roam-demo-map"><i /><i /><i /></span> },
    { id: 'list', title: 'List', line: 'Places one under another, cheapest first', demo: <>{['Lisbon', 'Rome', 'Prague'].map((n) => <span key={n} className="ex-demo-line"><Picture name={n} alt="" /><i /></span>)}</> },
  ];
  const mixList = mix && (
    <MixList mix={mix} me={me} people={people} group={group} timing={timing}
      onDots={setMixDots}
      onOpen={(p) => { setMixOpen(false); openPlace(p); }}
      onExplore={(q) => navigate(`/explore?q=${encodeURIComponent(q)}`)}
      onShow={view === 'map' ? () => setMixOpen(false) : undefined} />
  );

  return (
    <div className={`screen roam roam-${city ? 'city' : view}${editing ? ' editing' : ''}`}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Roam{!city && <ViewButton view={view} onClick={() => setPicking(true)} />}</h1>
          <p>Where can you go, and for how much?</p>
        </div>
        <MeButton />
      </div>

      <div className="roam-bar-row">
        <button className="roam-bar" onClick={() => setEditing('where')} aria-label={`Search: ${w ? w.name : 'Anywhere'}, ${whenText(saved.when)}, ${whoText}. Change`}>
          <IconSearch />
          <span><b>{w ? w.name : saved.ask ? saved.ask.text : 'Anywhere'}</b><small>{whenText(saved.when)} · {whoText}</small></span>
        </button>
        {(w || saved.ask) && <button className="roam-bar-x" aria-label="Clear where" onClick={() => set({ where: null, ask: null })}><IconClose size={14} /></button>}
      </div>

      {city ? (
        <CityResult city={city} onOpen={() => navigate(cityPath(city))} onPlan={() => navigate(`/add?place=${encodeURIComponent(city.name)}`)}
          onExplore={() => navigate(`/explore?q=${encodeURIComponent(`${tripsPrefix(saved.when)} around ${city.name}`)}`)} />
      ) : view === 'list' ? (
        <div className="pad roam-list-wrap scroll">
          {mix ? (
            <section className="roam-list-mix">
              <div className="between"><h2 className="ex-h" style={{ margin: 0 }}>{mixTitle}</h2><button className="back" aria-label="Close" onClick={() => { set({ mix: null }); setMixDots([]); }}><IconClose /></button></div>
              {mixList}
            </section>
          ) : (
            <RoamList world={world} focus={focus} info={info} cityPrices={cityPrices} ask={saved.ask || null} flying={flying.length}
              onCountry={(c) => setOpen(c)} onCity={openPlace} onBack={() => (tapped ? setTapped(null) : set({ where: null }))}
              onMeet={apart ? () => startMix({ kind: 'meet', target: '' }) : undefined} />
          )}
        </div>
      ) : (
        <div className={`roam-map${full ? ' full' : ''}`}>
          <TripMap center={{ lat: 30, lon: 12 }} frame="center" pins={pins}
            maxZoom={focus ? 3.4 : full ? 1 : 0.35} height={400}
            gestures="full" labels numbers={false} line={false} countries={paint} outlined={focus || undefined} dots={dots}
            onDot={(key) => {
              const [, name] = key.split(/:(.*)/);
              openPlace({ name, kind: 'city', country: key.startsWith('mix:') ? undefined : focus || undefined });
            }}
            onPick={(p) => {
              if (p.kind === 'country') { setTapped(p.name); set({ mix: null }); setMixDots([]); setOpen(p.name); }
              else openPlace({ name: p.name, kind: 'city', country: focus || undefined });
            }} />
          <button className="roam-full" onClick={() => setFull(!full)} aria-label={full ? 'Leave full screen' : 'Full screen'}>{full ? <IconShrink /> : <IconExpand />}</button>
          {mix ? (
            <div className="roam-chip roam-mixchip">
              <button onClick={() => setMixOpen(true)}><span className="roam-chip-ic"><MixIcon kind={mix.kind} /></span><span>{mixTitle}</span><small>{mixDots.length ? `${mixDots.length} places · see the list` : 'Working it out…'}</small></button>
              <button className="back" aria-label="Close" onClick={() => { set({ mix: null }); setMixDots([]); }}><IconClose /></button>
            </div>
          ) : focus ? (
            <div className="roam-chip roam-mixchip">
              <button onClick={() => setOpen(focus)}>
                <Picture name={focus} country={focus} alt="" />
                <span>{focus}</span><small>{info ? `${info.dots.length} cities · tap a dot, or here for the country` : 'Finding the cities…'}</small>
              </button>
              <button className="back" aria-label="Close" onClick={() => (tapped ? setTapped(null) : set({ where: null }))}><IconClose /></button>
            </div>
          ) : apart ? (
            <button className="roam-meet" onClick={() => startMix({ kind: 'meet', target: '' })}><MixIcon kind="meet" />Meet in the middle</button>
          ) : sameCity ? (
            <button className="roam-meet" onClick={() => set({ view: 'list' })}><IconSearch />Cheapest from {sameCity}</button>
          ) : null}
          <Legend layer={saved.layer} range={range} world={world} ask={saved.ask} onClearAsk={() => set({ ask: null })} />
          <Layers layer={saved.layer} onPick={(layer) => set({ layer })} />
        </div>
      )}

      {editing && (
        <SearchPanel step={editing} setStep={setEditing} people={people} where={w} ask={saved.ask || null}
          when={saved.when} holidays={holidays}
          onWhere={(where) => set({ where, ask: null, mix: null })} onWhen={(when) => set({ when })}
          onAsk={(a, m) => {
            const now = new Date();
            const months = m ? [`${m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear()}-${String(m).padStart(2, '0')}`] : null;
            set({ ask: a, where: null, mix: null, ...(months ? { when: { kind: 'any', months } } : {}) });
          }}
          onMe={(p) => set({ me: { from: p.from, passports: p.passports } })}
          onPeople={(list) => set({ people: list })}
          onClear={() => set({ people: [], where: null, when: { kind: 'any' }, ask: null, mix: null })}
          onClose={() => setEditing('')} />
      )}
      {open && (
        <CountrySheet name={open} month={month} facts={byName.get(open)} cityPrices={open === focus ? cityPrices : {}} people={people.length} flying={flying.length} apart={apart}
          group={group} timing={timing} when={saved.when}
          onOpen={(p) => { if (p.kind === 'city') { setOpen(null); navigate(cityPath(p)); } else setOpen(p.name); }}
          onClose={() => setOpen(null)}
          onMix={startMix}
          onExplore={(q) => navigate(`/explore?q=${encodeURIComponent(q)}`)} />
      )}
      {mix && mixOpen && view === 'map' && <Sheet title={mixTitle} onClose={() => setMixOpen(false)}>{mixList}</Sheet>}
      {picking && <ViewPicker title="How should Roam look?" view={view} options={views} onPick={(v) => { set({ view: v }); setPicking(false); }} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** A city searched for: no map, its flights (v1), and what to do next */
function CityResult({ city, onOpen, onPlan, onExplore }: { city: NonNullable<Where>; onOpen: () => void; onPlan: () => void; onExplore: () => void }) {
  return (
    <div className="pad roam-cityres scroll">
      <button className="roam-cityhead" onClick={onOpen}>
        <Picture name={city.name} country={city.country} alt="" />
        <span><b>{city.name}</b><small>{city.country} · see everything about it</small></span>
        <i className="acc-chev" aria-hidden="true">›</i>
      </button>
      <h2 className="ex-h">Flights</h2>
      <CityFlights city={city.name} />
      <div className="ex-actions two">
        <button className="btn big" onClick={onPlan}>Plan a trip</button>
        <button className="btn ghost big" onClick={onExplore}>Explore</button>
      </div>
    </div>
  );
}

/** The list view: countries cheapest first (the AI's suggestions on top), or a country's cities once one is chosen */
function RoamList({ world, focus, info, cityPrices, ask, flying, onCountry, onCity, onBack, onMeet }: {
  world: RoamWorld | null; focus: string | null; info: CountryInfo | null; cityPrices: Record<string, PlacePrice>; ask: Ask | null; flying: number;
  onCountry: (c: string) => void; onCity: (p: Place) => void; onBack: () => void; onMeet?: () => void;
}) {
  const [limit, setLimit] = useState(40);
  if (focus) {
    const cities = (info?.dots || []).slice().sort((a, b) => (cityPrices[a.name]?.each ?? 1e9) - (cityPrices[b.name]?.each ?? 1e9));
    return (
      <>
        <div className="roam-list-head"><button className="back" aria-label="Back to every country" onClick={onBack}><IconClose /></button><h2 className="ex-h">Cities in {focus}</h2><button className="acc-link" onClick={() => onCountry(focus)}>About {focus}</button></div>
        {!info && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the cities…</p>}
        <div className="roam-rows">
          {cities.map((d) => (
            <button key={d.name} className="roam-row" onClick={() => onCity({ name: d.name, kind: 'city', country: focus })}>
              <Picture name={d.name} country={focus} alt="" />
              <span><b>{d.name}</b><small>{d.curated ? 'A favourite' : focus}</small></span>
              <b className="roam-row-eur">{cityPrices[d.name] ? euros(cityPrices[d.name].each) : flying ? '…' : ''}</b>
            </button>
          ))}
        </div>
      </>
    );
  }
  const all = Object.values(world?.countries || {});
  const suggested = new Set(ask?.countries || []);
  const sorted = all.slice().sort((a, b) => Number(suggested.has(b.name)) - Number(suggested.has(a.name)) || (a.price ?? 1e9) - (b.price ?? 1e9) || a.name.localeCompare(b.name));
  return (
    <>
      {ask && <p className="roam-said">{ask.say}</p>}
      {onMeet && <button className="roam-meet inline" onClick={onMeet}><MixIcon kind="meet" />Meet in the middle</button>}
      {!world && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Pricing every country…</p>}
      <div className="roam-rows">
        {sorted.slice(0, limit).map((c: RoamCountry) => (
          <button key={c.name} className={`roam-row${suggested.has(c.name) ? ' suggested' : ''}`} onClick={() => onCountry(c.name)}>
            <Picture name={c.name} country={c.name} wide alt="" />
            <span><b>{c.name}</b><small>{c.visa ? <><i className="roam-dot" style={{ background: VISA_COLOURS[c.visa.group] }} />{VISA_TEXT[c.visa.group]}</> : null}{c.city ? `${c.visa ? ' · ' : ''}to ${c.city}` : ''}</small></span>
            <b className="roam-row-eur">{c.price != null ? euros(c.price) : ''}</b>
          </button>
        ))}
      </div>
      {sorted.length > limit && <button className="btn ghost big" style={{ marginTop: 12 }} onClick={() => setLimit(limit + 40)}>Show more countries</button>}
      {world && !world.priced && <p className="small muted">Add where you fly from (under Who) to see prices.</p>}
    </>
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

/** Where: one box. As it is typed it finds countries and cities; anything else (a region, "somewhere warm in March") goes to the
    AI, which colours the countries that fit. Its hint rolls through what it can take. */
function WhereSearch({ people, onPick, onAsk, autoFocus }: {
  people: Person[]; onPick: (h: PlaceHit) => void; onAsk: (a: Ask, month: number | null) => void; autoFocus: boolean;
}) {
  const hints = ['A country, like Japan', 'A city, like Lisbon', 'A region, like the Balkans', 'Somewhere warm in March', 'Beaches 3 hours away', 'Cheap places to ski'];
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [at, setAt] = useState(0);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState('');
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (q) return;
    const t = setInterval(() => setAt((n) => (n + 1) % hints.length), 2600);
    return () => clearInterval(t);
  }, [q, hints.length]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => searchPlaces(q).then((h) => live && setHits(h.slice(0, 5))).catch(() => live && setHits([])), 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const askAi = async () => {
    const text = q.trim();
    if (!text) return;
    setAsking(true); setSaid(''); setHits([]);
    try {
      const got = await exploreAsk(text, people.map((p) => p.from || '').filter(Boolean));
      if (got.countries.length) { onAsk({ text, countries: got.countries, say: got.say }, got.month); setQ(''); }
      else setSaid(got.say || 'Nothing fits that yet. Try other words.');
    } catch { setSaid('That could not be answered right now. Try again in a moment.'); }
    setAsking(false);
  };
  const submit = () => {
    const exact = hits.find((h) => h.name.toLowerCase() === q.trim().toLowerCase());
    if (exact) onPick(exact); else askAi();
  };
  return (
    <div className="roam-where">
      <form className="roam-where-box" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <IconSearch />
        <label htmlFor="roam-where" className="sr">Where to: a country, a city, a region, or describe it</label>
        <input id="roam-where" ref={box} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoFocus={autoFocus} enterKeyHint="search" />
        {!q && <span className="roam-where-hint" key={at} aria-hidden="true">{hints[at]}</span>}
        {q && <button type="button" className="roam-where-x" aria-label="Clear" onClick={() => { setQ(''); box.current?.focus(); }}><IconClose size={13} /></button>}
      </form>
      {(hits.length > 0 || q.trim().length >= 3) && !asking && (
        <div className="roam-where-hits" role="listbox">
          {hits.map((h) => (
            <button key={`${h.kind}-${h.name}-${h.country_code}`} role="option" aria-selected="false" onClick={() => onPick(h)}>
              <Picture name={h.name} country={h.kind === 'country' ? h.name : h.country} wide={h.kind === 'country'} alt="" />
              <span><b>{h.name}</b><small>{h.kind === 'country' ? 'Country' : `City · ${h.country}`}</small></span>
            </button>
          ))}
          {q.trim().length >= 3 && (
            <button className="ai" onClick={askAi}><span className="roam-where-ai"><IconSpark /></span><span><b>Ask Detour: “{q.trim()}”</b><small>Finds the countries that fit, on the map</small></span></button>
          )}
        </div>
      )}
      {asking && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding places that fit…</p>}
      {said && !asking && <p className="roam-said">{said}</p>}
    </div>
  );
}

/** The search bar open: where, when and who, one open at a time. */
function SearchPanel({ step, setStep, people, where, ask, when, holidays, onWhere, onWhen, onAsk, onMe, onPeople, onClear, onClose }: {
  step: 'where' | 'when' | 'who'; setStep: (s: 'where' | 'when' | 'who') => void; people: Person[]; where: Where; ask: Ask | null;
  when: When; holidays: LongWeekend[];
  onWhere: (w: Where) => void; onWhen: (w: When) => void; onAsk: (a: Ask, month: number | null) => void;
  onMe: (p: Person) => void; onPeople: (p: Person[]) => void; onClear: () => void; onClose: () => void;
}) {
  const account = useAccount();
  const [edit, setEdit] = useState('');          // the id of the person being edited, or "new"
  const others = people.filter((p) => !p.me);
  const saved: Person[] = account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from, passports: f.passports }))
    .filter((f) => !others.some((p) => p.id === f.id));
  const whoText = others.length ? `${others.length + 1} people` : 'Only me';
  return (
    <div className="roam-panel-back" onClick={onClose}>
      <div className="roam-panel" onClick={(e) => e.stopPropagation()}>
        <div className="roam-panel-top"><button className="back" aria-label="Close" onClick={onClose}><IconClose /></button></div>

        <section className={`roam-sec${step === 'where' ? ' on' : ''}`}>
          {step !== 'where' ? <button className="roam-sec-head" onClick={() => setStep('where')}><span>Where</span><b>{where ? where.name : ask ? ask.text : 'Anywhere'}</b></button> : (
            <>
              <h2>Where to?</h2>
              <WhereSearch people={people} autoFocus={!where && !ask}
                onPick={(h) => { onWhere({ name: h.name, kind: h.kind, country: h.country, lat: h.lat, lon: h.lon }); setStep('when'); }}
                onAsk={(a, m) => { onAsk(a, m); setStep('when'); }} />
              <div className="roam-opts">
                <button aria-pressed={!where && !ask} onClick={() => { onWhere(null); setStep('when'); }}>Anywhere</button>
                {where && <button aria-pressed="true">{where.name}</button>}
                {ask && <button aria-pressed="true"><IconSpark />{ask.text}</button>}
              </div>
            </>
          )}
        </section>

        <section className={`roam-sec${step === 'when' ? ' on' : ''}`}>
          {step !== 'when' ? <button className="roam-sec-head" onClick={() => setStep('when')}><span>When</span><b>{whenText(when)}</b></button> : (
            <>
              <h2>When?</h2>
              <WhenPicker when={when} onWhen={onWhen} holidays={holidays} onDone={() => setStep('who')} />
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
    </div>
  );
}

/** A country, full: v1's card, as a screen from the bottom, with the two ways on: plan a trip there, or explore trips there */
function CountrySheet({ name, month, facts, cityPrices, people, flying, apart, group, timing, when, onOpen, onClose, onMix, onExplore }: {
  name: string; month?: number; facts?: RoamCountry; cityPrices: Record<string, PlacePrice>; people: number; flying: number; apart: boolean;
  group: { from?: string; passports?: string[] }[]; timing: Timing; when: When;
  onOpen: (p: Place) => void; onClose: () => void; onMix: (m: Mix) => void; onExplore: (q: string) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const place: Place = { name, kind: 'country' };
  const data = usePlaceData(place, month);
  const best = data.country ? (data.country.best_place?.name || data.country.places?.[0]?.name || data.country.cities[0]) : null;
  const price = usePlacePrice(best, { people: group, ...timing }, best ? cityPrices[best] : undefined);
  const [pics, setPics] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setPics([]);
    countryPictures(name, 8).then((p) => live && setPics(p));
    return () => { live = false; };
  }, [name]);
  const ideaTrips = useTrips().filter((t) => !t.destination);
  const [saving, setSaving] = useState(false);
  const idea: Idea = { place: name, country: name, kind: 'country', why: '', tags: [] };
  const keep = (tripId: string) => {
    updateTrip(tripId, (t) => (t.vibe?.ideas?.some((i) => i.place === idea.place) ? t : { ...t, vibe: { ...(t.vibe || { regions: [], feelings: [] }), ideas: [...(t.vibe?.ideas || []), idea] } }));
    toast(`${name} added`); setSaving(false); onClose();
  };
  return (
    <Sheet title={name} onClose={onClose}>
      <div className="ex-pics">
        {(pics.length ? pics : [null]).map((u, i) => u ? <img key={u} src={u} alt="" loading={i ? 'lazy' : undefined} /> : <Picture key="one" name={name} country={name} wide alt="" />)}
      </div>
      <PlaceOverview place={place} data={data} month={month} facts={facts} price={price} cityPrices={cityPrices} people={people} flying={flying} apart={apart}
        onOpen={onOpen} onMix={onMix} />
      <div className="ex-actions two">
        <button className="btn big" onClick={() => navigate(`/add?place=${encodeURIComponent(name)}`)}>Plan a trip</button>
        <button className="btn ghost big" onClick={() => onExplore(`${tripsPrefix(when)} in ${name}`)}>Explore</button>
      </div>
      {ideaTrips.length > 0 && <button className="acc-link roam-idea-link" onClick={() => setSaving(!saving)}>Add to an idea</button>}
      {saving && <div className="roam-ideas">{ideaTrips.map((t) => <button key={t.id} onClick={() => keep(t.id)}>{t.title}<small>{(t.vibe?.ideas || []).length} places</small></button>)}</div>}
    </Sheet>
  );
}

/** The results of mixing a trip, as a list (the map shows them as dots). */
function MixList({ mix, me, people, group, timing, onDots, onOpen, onExplore, onShow }: {
  mix: Mix; me: Person; people: Person[]; group: { from?: string; passports?: string[]; name?: string }[]; timing: Timing;
  onDots: (d: MapDot[]) => void; onOpen: (p: Place) => void; onExplore: (q: string) => void; onShow?: () => void;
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

      {(lay || pairs || meet) && onShow && <button className="btn big" style={{ marginTop: 12 }} onClick={onShow}>See them on the map</button>}
      <p className="small muted">Prices are estimates from stored fares, per person.</p>
    </div>
  );
}
