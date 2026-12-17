import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CityBook } from '../components/BookFlights';
import { QuickPlace } from '../components/QuickPlace';
import { IconClose, IconExpand, IconPlus, IconSearch, IconShrink, IconSpark } from '../components/Icons';
import { MeButton } from '../components/MeButton';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { MixIcon } from '../components/PlaceOverview';
import { Sheet } from '../components/Sheet';
import { placePath } from './PlacePage';
import { MapDot, MapPin, TripMap } from '../components/TripMap';
import { ViewButton, ViewOption, ViewPicker } from '../components/ViewPicker';
import { WhenPicker } from '../components/WhenPicker';
import { useAccount } from '../lib/account';
import { CountryInfo, exploreAsk, Layovers, layovers, MeetCity, PairCity, PlaceHit, PlacePrice, RoamCountry, roamMeet, roamPair, roamPlaces, RoamWorld, roamWorld, searchPlaces } from '../lib/api';
type Quick = { name: string; country?: string; lat: number; lon: number; known?: PlacePrice };
import { useWhereIs } from '../lib/geo';
import { Ask, euros, getCountry, Layer, LongWeekend, Mix, Place, Timing, useRoam, useRoamGroup, VISA_COLOURS, VISA_TEXT, When, Where, whenText } from '../lib/roamState';
import { Person, uid } from '../lib/trips';
import { useScreenAi } from '../components/AiBar';
import { isoDay, str } from '../lib/screenAi';

// Roam: where can you go, and for how much (v1's "Explore the map"). One search bar, compact until tapped: where (one box for a
// country, a city, a region or a few words for the AI: "somewhere warm in March"), when (specific dates, or flexible: weekends,
// holidays, leaving on a weekday evening, in any months) and who (each with the city they fly from and their passports).
// Below it, a map or a list (the button by the title). The map shows a layer (nothing, visas for the whole group, or prices) and,
// once a country is searched or tapped, its cities as dots with the group's price; only those are named then. A country opens a
// sheet with everything v1's card said; a city opens its own page. A city searched for is its flights, without a map.

const SUGGEST = '#3b82f6';
const LAYERS: { id: Layer; title: string }[] = [{ id: 'none', title: 'Nothing' }, { id: 'visa', title: 'Visa requirements' }, { id: 'price', title: 'Prices' }];
type View = 'map' | 'list';
export const cityPath = (p: Place) => placePath({ ...p, kind: 'city' });

export default function Roam() {
  const mapBox = useRef<HTMLDivElement>(null);
  useFitAboveTabbar(mapBox);
  const navigate = useNavigate();
  const [saved, set] = useRoam();
  const { me, people, everyone, meOff, flying, apart, holidays, timing, month, group } = useRoamGroup();
  const view: View = saved.view === 'list' ? 'list' : 'map';
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<'' | 'where' | 'when' | 'who'>('');
  const [full, setFull] = useState(false);
  const mix = saved.mix || null;
  const [mixOpen, setMixOpen] = useState(false);
  const [mixDots, setMixDots] = useState<MapDot[]>([]);
  const openPlace = (p: Place) => navigate(placePath(p));

  // The visas and prices of every country for these people and dates
  const [world, setWorld] = useState<RoamWorld | null>(null);
  const [worldFailed, setWorldFailed] = useState(false);
  const ask = JSON.stringify({ people: group, ...timing });
  const w = saved.where;
  const anywhere = !!saved.anywhere && !w;
  // Nothing searched yet: an empty map, until a country is tapped or a search is made
  const blank = !w && !anywhere && !saved.ask;
  const wantWorld = !blank || saved.layer !== 'none';
  useEffect(() => {
    let live = true;
    setWorld(null); setWorldFailed(false);
    if (!wantWorld) return;
    const t = setTimeout(() => roamWorld(JSON.parse(ask)).then((w) => live && setWorld(w)).catch(() => { if (live) { setWorld(null); setWorldFailed(true); } }), 150);
    return () => { live = false; clearTimeout(t); };
  }, [ask, wantWorld]);
  // The destination tapped: its quick sheet
  const [quick, setQuick] = useState<Quick | null>(null);
  const searchCity = (q: Quick) => { setQuick(null); set({ where: { name: q.name, kind: 'city', country: q.country, lat: q.lat, lon: q.lon }, anywhere: false, ask: null, mix: null }); };

  // The AI bar: what the map shows, and how to change it
  const cheapest = world ? Object.values(world.countries).filter((c) => c.price != null).sort((a, b) => a.price! - b.price!).slice(0, 15) : [];
  useScreenAi({
    screen: 'roam', about: 'Roam: a world map of where the person (and friends) can fly, with each country\'s visa needs and the flight price each, for the dates chosen. Searching a place zooms to it; a country\'s or city\'s page has flights, prices and an itinerary.',
    state: () => ({ from: me.from, friends: people.map((p) => ({ name: p.name, from: p.from })), where: saved.where?.name || (anywhere ? 'anywhere' : 'nothing searched yet'), destination_open: quick?.name, when: whenText(saved.when), layer: saved.layer, view,
      marked_countries: saved.ask?.countries, cheapest_countries: cheapest.map((c) => ({ name: c.name, each_eur: c.price, cheapest_city: c.city, visa: c.visa?.label })) }),
    actions: {
      set_where: { does: 'Zooms the map to a city or a country.', args: '{name}', run: async (a) => {
        const hits = await searchPlaces(str(a.name, 80)).catch(() => [] as PlaceHit[]);
        const h = hits[0];
        if (!h) return `I could not find ${str(a.name, 80)} on the map.`;
        set({ where: { name: h.name, kind: h.kind, country: h.country, lat: h.lat, lon: h.lon }, anywhere: false, ask: null, mix: null });
      } },
      search_anywhere: { does: 'Searches everywhere: the map shows the cheapest destinations (or, for friends flying from different cities, where everyone meets for the least).', args: '{}', run: () => set({ where: null, anywhere: true, ask: null, mix: null }) },
      clear_where: { does: 'Empties the search: an empty map again.', args: '{}', run: () => set({ where: null, anywhere: false, ask: null, mix: null }) },
      mark_countries: { does: 'Marks on the map the countries that fit a wish ("warm in February", "cheap beaches", "no visa"), as the search box does.', args: '{wish}', run: async (a) => {
        const text = str(a.wish, 300);
        const got = await exploreAsk(text, [me.from, ...people.map((p) => p.from)].filter(Boolean) as string[]);
        if (!got.countries.length) return got.say || 'Nothing fits that.';
        const now = new Date(), m = got.month;
        const months = m ? [`${m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear()}-${String(m).padStart(2, '0')}`] : null;
        set({ ask: { text, countries: got.countries, say: got.say }, where: null, mix: null, ...(months ? { when: { kind: 'any', months } } : {}) });
      } },
      set_when: { does: 'Sets when to travel: exact dates, or flexible (any time, weekends, long weekends) in some months, for a length.', args: '{kind: dates, any, weekends or holidays, start?: "YYYY-MM-DD", end?: "YYYY-MM-DD", months?: ["YYYY-MM"], length?: short, week or two}', run: (a) => {
        const kind = str(a.kind), len = (['short', 'week', 'two'].includes(str(a.length)) ? str(a.length) : undefined) as 'short' | 'week' | 'two' | undefined;
        const months = Array.isArray(a.months) ? (a.months as unknown[]).map((x) => str(x)).filter((x) => /^\d{4}-\d{2}$/.test(x)) : undefined;
        if (kind === 'dates') { const st = isoDay(a.start), en = isoDay(a.end); if (!st || !en || en < st) return 'Those dates do not work.'; set({ when: { kind: 'dates', start: st, end: en } }); }
        else if (kind === 'weekends' || kind === 'holidays') set({ when: { kind, months, len } });
        else set({ when: { kind: 'any', months, len } });
      } },
      set_home: { does: 'Sets the city the person flies from.', args: '{city}', run: (a) => { const c = str(a.city, 60); if (c) set({ me: { ...saved.me, from: c } }); } },
      add_friend: { does: 'Adds a friend flying from their own city, so prices are for the group.', args: '{name, from}', run: (a) => { const n = str(a.name, 40); if (n) set({ people: [...saved.people, { id: uid(), name: n, from: str(a.from, 60) || undefined }] }); } },
      remove_friends: { does: 'Takes every friend off, back to just the person.', args: '{}', run: () => set({ people: [] }) },
      show_layer: { does: 'Colours the map by visa needs or by flight price, or neither.', args: '{layer: visa, price or none}', run: (a) => { const l = str(a.layer) as Layer; if (['visa', 'price', 'none'].includes(l)) set({ layer: l }); } },
      show_as: { does: 'Shows the places as a map or a list.', args: '{view: map or list}', run: (a) => { const v = str(a.view); if (v === 'map' || v === 'list') set({ view: v }); } },
    },
  });

  // The country zoomed into: the one tapped, else the one searched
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

  // Friends flying from different cities, no city searched: where everyone meets for the least (in the country, if one)
  const [meet, setMeet] = useState<MeetCity[] | null>(null);
  const meeting = apart && (anywhere || !!saved.ask || !!focus);
  useEffect(() => {
    let live = true;
    setMeet(null);
    if (!meeting) return;
    roamMeet({ ...JSON.parse(ask), country: focus || undefined }).then((r) => live && setMeet(r.cities)).catch(() => live && setMeet([]));
    return () => { live = false; };
  }, [meeting, ask, focus]);
  const meetShown = (meet || []).filter((c) => !saved.ask?.countries?.length || focus || saved.ask.countries.includes(c.country));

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
  const pins: MapPin[] = useMemo(() => (blank && !focus ? [] : people).filter((p) => p.from && homes[p.from!]).map((p) => ({ key: `home:${p.id}`, lat: homes[p.from!]!.lat, lon: homes[p.from!]!.lon,
    label: p.me ? 'You' : p.name, sub: p.from, picture: '', initial: (p.me ? 'Y' : p.name[0] || '?').toUpperCase() })),
  [JSON.stringify(people.map((p) => [p.id, p.from])), homes, blank, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // The dots: the mixed trip's places when one is showing, else the cities of the country zoomed into
  const dots: MapDot[] = useMemo(() => {
    if (mix && mixDots.length) return mixDots;
    if (meeting) return meetShown.map((c, i) => ({ key: `city:${c.name}`, lat: c.lat, lon: c.lon, label: c.name, big: i < 8, note: `${euros(c.each)} each` }));
    // Anywhere: the cheapest city of each country, the cheapest first, as priced dots
    if (!focus && !mix && world && !blank) {
      return Object.values(world.countries)
        .filter((c) => c.city && c.city_price && c.city_lat != null && c.city_lon != null && !(saved.ask?.countries?.length && !saved.ask.countries.includes(c.name)))
        .sort((a, b) => a.city_price! - b.city_price!)
        // The cheapest first, but spread out: a city too close to one already shown is left for the list
        .reduce<RoamCountry[]>((kept, c) => (kept.length < 24 && kept.every((k) => Math.hypot(k.city_lat! - c.city_lat!, (k.city_lon! - c.city_lon!) * Math.cos((c.city_lat! * Math.PI) / 180)) > 7) ? [...kept, c] : kept), [])
        .map((c, i) => ({ key: `city:${c.city}`, lat: c.city_lat!, lon: c.city_lon!, label: c.city!, big: i < 8, note: euros(c.city_price!) }));
    }
    if (!info || info.country !== focus) return [];
    return info.dots.map((d, i) => ({ key: `city:${d.name}`, lat: d.lat, lon: d.lon, label: d.name, big: i === 0 || !!d.curated,
      note: cityPrices[d.name] ? euros(cityPrices[d.name].each) : '' }));
  }, [info, focus, cityPrices, mix, mixDots, world, saved.ask, blank, meeting, meet]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.body.classList.toggle('map-open', full); return () => document.body.classList.remove('map-open'); }, [full]);

  const others = saved.people.length;
  const whoText = others ? `${others + 1} people` : 'Only me';
  const mixTitle = !mix ? '' : mix.kind === 'layover' ? `Layovers on the way to ${mix.target}` : mix.kind === 'pair' ? `${mix.target} and another city` : `Meet in the middle${mix.country ? ` in ${mix.country}` : ''}`;
  const city = w?.kind === 'city' && !mix ? w : null;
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

  // What a dot or a row stands for, to open its quick sheet
  const quickOf = (name: string): Quick => {
    const m = meet?.find((c) => c.name === name);
    if (m) return { name, country: m.country, lat: m.lat, lon: m.lon, known: { each: m.each, total: m.total, people: m.parts.map((p) => ({ name: p.name, from: p.from, eur: p.eur })) } };
    const d = info?.dots.find((x) => x.name === name);
    if (d && focus) return { name, country: focus, lat: d.lat, lon: d.lon, known: cityPrices[name] };
    const c = Object.values(world?.countries || {}).find((x) => x.city === name);
    if (c) return { name, country: c.name, lat: c.city_lat!, lon: c.city_lon! };
    return { name, lat: 0, lon: 0 };
  };
  // The hint on the empty map goes for the rest of the visit once anything is done: a search, a country tapped, a layer chosen
  const [done, setDone] = useState(() => { try { return !!sessionStorage.getItem('detour.v2.roam.done'); } catch { return false; } });
  useEffect(() => {
    if (done || (blank && !focus && saved.layer === 'none' && !quick)) return;
    setDone(true);
    try { sessionStorage.setItem('detour.v2.roam.done', '1'); } catch { /* private mode */ }
  }, [blank, focus, saved.layer, quick, done]);
  const barText = w ? w.name : saved.ask ? saved.ask.text : anywhere ? 'Anywhere' : '';
  const closeFocus = () => (tapped ? setTapped(null) : set({ where: null }));
  const lowest = focus && info?.country === focus ? Math.min(...info.dots.map((d) => cityPrices[d.name]?.each ?? 1e9)) : 1e9;

  return (
    <div className={`screen roam roam-v-${city ? 'city' : view}${editing ? ' editing' : ''}`}>
      <div className="screen-top">
        <div>
          <h1 className="ex-title">Roam{!city && <ViewButton view={view} onClick={() => setPicking(true)} />}</h1>
          <p>Where can you go, and for how much?</p>
        </div>
        <MeButton />
      </div>

      <div className="roam-bar-row">
        <button className={`roam-bar${barText ? '' : ' empty'}`} onClick={() => setEditing('where')} aria-label={`Search: ${barText || 'nothing yet'}, ${whenText(saved.when)}, ${whoText}. Change`}>
          <IconSearch />
          <span><b>{barText || 'Where to?'}</b><small>{whenText(saved.when)} · {whoText}</small></span>
        </button>
        {barText && <button className="roam-bar-x" aria-label="Clear the search" onClick={() => { setTapped(null); set({ where: null, anywhere: false, ask: null, mix: null }); }}><IconClose size={14} /></button>}
      </div>

      {city ? (
        <CityBook city={city.name} country={city.country} onOpen={() => navigate(cityPath(city))} />
      ) : view === 'list' ? (
        <div className="pad roam-list-wrap scroll">
          {mix ? (
            <section className="roam-list-mix">
              <div className="between"><h2 className="ex-h" style={{ margin: 0 }}>{mixTitle}</h2><button className="back" aria-label="Close" onClick={() => { set({ mix: null }); setMixDots([]); }}><IconClose /></button></div>
              {mixList}
            </section>
          ) : blank && !focus ? (
            <div className="roam-start">
              <p>Search for a city or a country, or look everywhere.</p>
              <button className="btn big" onClick={() => set({ anywhere: true })}>Anywhere</button>
              <button className="btn line big" onClick={() => setEditing('where')}><IconSearch />Search a place</button>
            </div>
          ) : (
            <RoamList world={world} focus={focus} info={info} cityPrices={cityPrices} ask={saved.ask || null} flying={flying.length}
              meet={meeting ? meetShown : null} meetBusy={meeting && !meet}
              onCountry={(c) => openPlace({ name: c, kind: 'country' })} onCity={(n) => setQuick(quickOf(n))} onBack={closeFocus} />
          )}
        </div>
      ) : (
        <div className={`roam-map${full ? ' full' : ''}`} ref={mapBox}>
          <TripMap center={{ lat: 30, lon: 12 }} frame="center" pins={pins}
            maxZoom={focus ? 3.4 : full ? 1 : 0.35} height={400}
            gestures="full" labels numbers={false} line={false} countries={paint} outlined={focus || undefined} dots={dots}
            onDot={(key) => {
              const [, name] = key.split(/:(.*)/);
              if (key.startsWith('mix:')) openPlace({ name, kind: 'city' });
              else setQuick(quickOf(name));
            }}
            onPick={(p) => {
              if (p.kind === 'country') { setTapped(p.name); return; }
              setQuick({ name: p.name, country: focus || undefined, lat: 0, lon: 0 });
            }} />
          <button className="roam-full" onClick={() => setFull(!full)} aria-label={full ? 'Leave full screen' : 'Full screen'}>{full ? <IconShrink /> : <IconExpand />}</button>
          {mix ? (
            <div className="roam-chip roam-mixchip">
              <button onClick={() => setMixOpen(true)}><span className="roam-chip-ic"><MixIcon kind={mix.kind} /></span><span>{mixTitle}</span><small>{mixDots.length ? `${mixDots.length} places · see the list` : 'Working it out…'}</small></button>
              <button className="back" aria-label="Close" onClick={() => { set({ mix: null }); setMixDots([]); }}><IconClose /></button>
            </div>
          ) : focus ? (
            <div className="roam-chip roam-country">
              <button className="back" aria-label="Close" onClick={closeFocus}><IconClose /></button>
              <button className="roam-country-go" onClick={() => openPlace({ name: focus, kind: 'country' })} aria-label={`All about ${focus}`}>
                <Picture name={focus} country={focus} wide alt="" />
                <span><b>{focus}</b><small>{!info ? 'Finding the cities…' : meeting ? (meet ? `${meetShown.length} places to meet` : 'Finding where to meet…')
                  : lowest < 1e9 ? `From ${euros(lowest)} · ${info.dots.length} cities` : `${info.dots.length} cities`}</small></span>
                <i className="roam-country-arrow" aria-hidden="true">›</i>
              </button>
            </div>
          ) : meeting && !meet ? (
            <div className="roam-searching" role="status"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding where you can all meet…</div>
          ) : !blank && flying.length > 0 && !world ? (
            <div className="roam-searching" role="status">
              {worldFailed ? 'Prices could not be loaded just now.' : <><span className="dots" aria-hidden="true"><i /><i /><i /></span>Pricing every country…</>}
            </div>
          ) : blank && !done ? (
            <div className="roam-hint">Tap a country, or search above</div>
          ) : null}
          <Legend layer={saved.layer} range={range} world={world} ask={saved.ask} onClearAsk={() => set({ ask: null })} />
          <Layers layer={saved.layer} onPick={(layer) => set({ layer })} />
        </div>
      )}

      {editing && (
        <SearchPanel step={editing} setStep={setEditing} people={everyone} meOff={meOff} onMeOff={(off) => set({ meOff: off })} where={w} anywhere={anywhere} ask={saved.ask || null}
          when={saved.when} holidays={holidays}
          onWhere={(where) => { setTapped(null); set({ where, anywhere: !where, ask: null, mix: null }); }} onWhen={(when) => set({ when })}
          onAsk={(a, m) => {
            const now = new Date();
            const months = m ? [`${m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear()}-${String(m).padStart(2, '0')}`] : null;
            set({ ask: a, where: null, anywhere: false, mix: null, ...(months ? { when: { kind: 'any', months } } : {}) });
          }}
          onMe={(p) => set({ me: { from: p.from, passports: p.passports } })}
          onPeople={(list) => set({ people: list })}
          onClear={() => { setTapped(null); set({ people: [], where: null, anywhere: false, when: { kind: 'any' }, ask: null, mix: null }); }}
          onClose={() => setEditing('')} />
      )}
      {quick && (
        <QuickPlace key={quick.name} name={quick.name} country={quick.country} known={quick.known} onClose={() => setQuick(null)}
          onFull={() => { const q = quick; setQuick(null); openPlace({ name: q.name, kind: 'city', country: q.country }); }}
          onSeeFlights={() => searchCity(quick)} />
      )}
      {mix && mixOpen && view === 'map' && <Sheet title={mixTitle} onClose={() => setMixOpen(false)}>{mixList}</Sheet>}
      {picking && <ViewPicker title="How should Roam look?" view={view} options={views} onPick={(v) => { set({ view: v }); setPicking(false); }} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** The list view: a country's cities, the places to meet (friends from different cities), or the cheapest city of each country
    (the AI's suggestions on top). A row opens its quick sheet. */
function RoamList({ world, focus, info, cityPrices, ask, flying, meet, meetBusy, onCountry, onCity, onBack }: {
  world: RoamWorld | null; focus: string | null; info: CountryInfo | null; cityPrices: Record<string, PlacePrice>; ask: Ask | null; flying: number;
  meet: MeetCity[] | null; meetBusy: boolean; onCountry: (c: string) => void; onCity: (name: string) => void; onBack: () => void;
}) {
  const [limit, setLimit] = useState(40);
  const head = focus && <div className="roam-list-head"><button className="back" aria-label="Back" onClick={onBack}><IconClose /></button><h2 className="ex-h">{meet ? `Where to meet in ${focus}` : `Cities in ${focus}`}</h2><button className="acc-link" onClick={() => onCountry(focus)}>About {focus} ›</button></div>;
  if (meet) {
    return (
      <>
        {head}
        {ask && <p className="roam-said">{ask.say}</p>}
        {meetBusy ? <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding where you can all meet…</p>
          : !meet.length && <p className="small muted">No place works for everyone's flights yet.</p>}
        <div className="roam-rows">
          {meet.map((c) => (
            <button key={c.name} className="roam-row" onClick={() => onCity(c.name)}>
              <Picture name={c.name} country={c.country} alt="" />
              <span><b>{c.name}</b><small>{c.country} · {c.parts.map((p) => `${p.name} ${euros(p.eur)}`).join(' · ')}</small></span>
              <b className="roam-row-eur">{euros(c.each)}<small>each</small></b>
            </button>
          ))}
        </div>
      </>
    );
  }
  if (focus) {
    const cities = (info?.dots || []).slice().sort((a, b) => (cityPrices[a.name]?.each ?? 1e9) - (cityPrices[b.name]?.each ?? 1e9));
    return (
      <>
        {head}
        {!info && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Finding the cities…</p>}
        <div className="roam-rows">
          {cities.map((d) => (
            <button key={d.name} className="roam-row" onClick={() => onCity(d.name)}>
              <Picture name={d.name} country={focus} alt="" />
              <span><b>{d.name}</b><small>{d.curated ? 'A favourite' : focus}</small></span>
              <b className="roam-row-eur">{cityPrices[d.name] ? euros(cityPrices[d.name].each) : flying ? '…' : ''}</b>
            </button>
          ))}
        </div>
      </>
    );
  }
  const suggested = new Set(ask?.countries || []);
  const all = Object.values(world?.countries || {}).filter((c) => c.city && (!suggested.size || suggested.has(c.name)));
  const sorted = all.sort((a, b) => (a.city_price ?? a.price ?? 1e9) - (b.city_price ?? b.price ?? 1e9) || a.name.localeCompare(b.name));
  return (
    <>
      {ask && <p className="roam-said">{ask.say}</p>}
      {!world && <p className="planning"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Pricing every country…</p>}
      <div className="roam-rows">
        {sorted.slice(0, limit).map((c: RoamCountry) => (
          <button key={c.name} className="roam-row" onClick={() => onCity(c.city!)}>
            <Picture name={c.city!} country={c.name} alt="" />
            <span><b>{c.city}</b><small>{c.name}{c.visa ? <> · <i className="roam-dot" style={{ background: VISA_COLOURS[c.visa.group] }} />{VISA_TEXT[c.visa.group]}</> : null}</small></span>
            <b className="roam-row-eur">{c.city_price != null ? euros(c.city_price) : c.price != null ? euros(c.price) : ''}</b>
          </button>
        ))}
      </div>
      {sorted.length > limit && <button className="btn ghost big" style={{ marginTop: 12 }} onClick={() => setLimit(limit + 40)}>Show more places</button>}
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
function SearchPanel({ step, setStep, people, meOff, onMeOff, where, anywhere, ask, when, holidays, onWhere, onWhen, onAsk, onMe, onPeople, onClear, onClose }: {
  step: 'where' | 'when' | 'who'; setStep: (s: 'where' | 'when' | 'who') => void; people: Person[]; meOff: boolean; onMeOff: (off: boolean) => void; where: Where; anywhere: boolean; ask: Ask | null;
  when: When; holidays: LongWeekend[];
  onWhere: (w: Where) => void; onWhen: (w: When) => void; onAsk: (a: Ask, month: number | null) => void;
  onMe: (p: Person) => void; onPeople: (p: Person[]) => void; onClear: () => void; onClose: () => void;
}) {
  const account = useAccount();
  const [edit, setEdit] = useState('');          // the id of the person being edited, or "new"
  const others = people.filter((p) => !p.me);
  const saved: Person[] = account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from, passports: f.passports }))
    .filter((f) => !others.some((p) => p.id === f.id));
  const whoText = meOff ? (others.length === 1 ? `Only ${others[0].name}` : `${others.length} people, not me`) : others.length ? `${others.length + 1} people` : 'Only me';
  return (
    <div className="roam-panel-back" onClick={onClose}>
      <div className="roam-panel" onClick={(e) => e.stopPropagation()}>
        <div className="roam-panel-top"><button className="back" aria-label="Close" onClick={onClose}><IconClose /></button></div>

        <section className={`roam-sec${step === 'where' ? ' on' : ''}`}>
          {step !== 'where' ? <button className="roam-sec-head" onClick={() => setStep('where')}><span>Where</span><b>{where ? where.name : ask ? ask.text : anywhere ? 'Anywhere' : 'Anywhere or a place'}</b></button> : (
            <>
              <h2>Where to?</h2>
              <WhereSearch people={people} autoFocus={!where && !ask}
                onPick={(h) => { onWhere({ name: h.name, kind: h.kind, country: h.country, lat: h.lat, lon: h.lon }); setStep('when'); }}
                onAsk={(a, m) => { onAsk(a, m); setStep('when'); }} />
              <div className="roam-opts">
                <button aria-pressed={anywhere} onClick={() => { onWhere(null); setStep('when'); }}>Anywhere</button>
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
                  <div key={p.id} className={`roam-person${p.me && meOff ? ' off' : ''}`}>
                    <span className="roam-initial">{(p.me ? 'Y' : p.name[0] || '?').toUpperCase()}</span>
                    <button className="roam-person-txt" onClick={() => setEdit(p.id)}>
                      <b>{p.me ? `${p.name === 'You' ? 'You' : `${p.name} (you)`}` : p.name}</b>
                      <small>{p.me && meOff ? 'Not flying on this search' : personLine(p) || 'Add home city and passport'}</small>
                    </button>
                    {p.me
                      ? (others.length > 0 && (meOff
                        ? <button className="roam-me-back" onClick={() => onMeOff(false)}><IconPlus />Add me</button>
                        : <button className="back" aria-label="Take yourself off this search" title="I'm not flying" onClick={() => onMeOff(true)}><IconClose /></button>))
                      : <button className="back" aria-label={`Remove ${p.name}`} onClick={() => { const left = others.filter((x) => x.id !== p.id); onPeople(left); if (!left.length) onMeOff(false); }}><IconClose /></button>}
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

/** The map's height: from where it starts down to just above the tab bar, measured, so it neither hides behind the bar nor leaves a gap. */
function useFitAboveTabbar(ref: React.RefObject<HTMLDivElement>, gap = 10) {
  useEffect(() => {
    let raf = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current, bar = document.querySelector('.tabbar');
        if (!el) return;
        if (el.classList.contains('full')) { el.style.height = ''; return; }
        // the tab bar's top; on a laptop it is hidden (the menu is on the left) and the map runs to the foot of the window
        const r = bar?.getBoundingClientRect();
        const bottom = r && r.height ? r.top : window.innerHeight - 8;
        el.style.height = `${Math.max(240, Math.round(bottom - el.getBoundingClientRect().top - gap))}px`;
      });
    };
    fit();
    const t = setTimeout(fit, 300);
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    const bar = document.querySelector('.tabbar');
    if (bar) ro.observe(bar);
    if (ref.current?.parentElement) ro.observe(ref.current.parentElement);
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    return () => { clearTimeout(t); cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit); };
  });
}
