import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { IconBack, IconCal, IconClock, IconPin, IconSun } from '../components/Icons';
import { IdeasChat } from '../components/IdeasChat';
import { WaysSheet } from '../components/WaysSheet';
import { applyAll } from '../lib/applyPlan';
import { routeOfIdea } from '../lib/destination';
import { occasionOfHolidays, occasionSaid, occasionTitle } from '../lib/occasion';
import { PersonForm, personLine } from '../components/PersonForm';
import { Picture } from '../components/Picture';
import { useAccount } from '../lib/account';
import { CityInfo, cityInfo, CountryInfo, countryInfo, ExploreTrip, PlaceHit, searchPlaces } from '../lib/api';
import { addDays, daysBetween, MONTHS, MONTHS_SHORT, pad, parse, rangeText, todayIso, weekday } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { countryOptions, dailyCostOf, PlanOption, splitNights, titleFor } from '../lib/plan';
import { ChatMsg, defaultBlocks, Idea, Person, saveTrip, Trip, uid } from '../lib/trips';

type Step = 'dates' | 'pick' | 'limits' | 'who' | 'dest' | 'type' | 'check' | 'options' | 'vibe';
const ORDER: Record<Step, number> = { dates: 1, pick: 2, limits: 2, who: 3, dest: 4, type: 5, vibe: 5, check: 6, options: 7 };

// Public holidays are always counted in; taking no days off is what not ticking "I can take some days off" means.
const LIMITS = ['Only in certain months', 'Weekends only (Fri–Sun)', 'I can take some days off'];
const AVATARS = ['#e0864a', '#5b6fd6', '#8a6bbf', '#2f9e8f', '#c2452d', '#b0617e'];

/** Add a trip: a few guided questions, each optional, then the trip's board. */
export default function AddTrip() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const account = useAccount();
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const [step, setStep] = useState<Step>(from ? 'pick' : 'dates');
  const [history, setHistory] = useState<Step[]>(from ? ['dates'] : []);
  const go = (s: Step) => { setHistory((h) => [...h, step]); setStep(s); };
  const back = () => { if (!history.length) { navigate(-1); return; } setStep(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); };

  // What has been answered
  const [range, setRange] = useState<{ start: string; end: string }>(() => from ? { start: from, end: to || (weekday(from) === 4 ? addDays(from, 2) : from) } : { start: '', end: '' });
  const [flexible, setFlexible] = useState(false);
  const [limits, setLimits] = useState<string[]>([]);
  const [months, setMonths] = useState<string[]>([]);
  const [limitNote, setLimitNote] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [unsure, setUnsure] = useState(false);
  const [hit, setHit] = useState<PlaceHit | null>(null);
  const [daysOff, setDaysOff] = useState(2);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [ideasTitle, setIdeasTitle] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [ways, setWays] = useState<Idea | null>(null);
  const [picking, setPicking] = useState('');
  // From Explore ("Plan a trip here"): the place is known, so the question of where is skipped
  const placeParam = params.get('place') || '';
  const [preset, setPreset] = useState<PlaceHit | null>(null);
  // A sample trip from Explore ("Plan this trip"): its route becomes the trip's plan
  const route = useMemo<ExploreTrip | null>(() => {
    if (!params.get('explore')) return null;
    try { const t = JSON.parse(sessionStorage.getItem('detour.v2.fromExplore') || 'null'); return t && t.id === params.get('explore') ? t : null; } catch { return null; }
  }, [params]);
  useEffect(() => {
    if (!placeParam) return;
    searchPlaces(placeParam).then((r) => setPreset(r.find((x) => x.name.toLowerCase() === placeParam.toLowerCase()) || r[0] || null)).catch(() => {});
  }, [placeParam]);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const [meEdit, setMeEdit] = useState<Partial<Person>>({});
  const me: Person = { id: 'me', name: account.name === 'You' ? 'You' : account.name, from: account.homeCity, passports: account.passports, visas: account.visas, me: true, ...meEdit };
  const dates = range.start && range.end ? { start: range.start, end: range.end, flexible } : undefined;
  // What the trip is for: said in the chat ("it's for Eid"), or a holiday that falls on the dates. It names the trip: "Eid with Josemaria"
  const holidays = useHolidays(account.homeCountry, account.ready);
  const occasion = occasionSaid(chat.filter((m) => m.role === 'user').map((m) => m.text))
    || (dates ? occasionOfHolidays(holidays.list.filter((h) => h.date >= dates.start && h.date <= dates.end).map((h) => h.name)) : null);
  const others = people.map((p) => p.name).filter(Boolean);

  function finish(extra: Partial<Trip>, days?: ExploreTrip['plan']) {
    const now = new Date().toISOString();
    const named = occasion ? { title: occasionTitle(occasion, others), occasion } : {};
    const base = {
      id: uid(), title: 'A new trip', people: [me, ...people], peopleUnsure: unsure || undefined,
      dates, dateLimits: dates ? undefined : (limits.length || months.length || limitNote ? { limits, months, note: limitNote, daysOff: limits.includes('I can take some days off') ? daysOff : undefined } : undefined),
      createdAt: now, updatedAt: now,
    };
    const t: Trip = { ...base, ...extra, ...named, board: { theme: 'paper', blocks: [], v: 2 } } as Trip;
    t.board.blocks = defaultBlocks(t);
    saveTrip(days?.length ? applyAll(t, days) : t);
    navigate(`/trip/${t.id}`, { replace: true });
  }

  /** A route picked on Explore (or an idea's written days): the trip is made straight away, with its stops, nights and what to do there. */
  async function fromRoute(r: ExploreTrip, extra: Partial<Trip> = {}) {
    const one = r.stops.length === 1;
    const hits = await searchPlaces(one ? r.stops[0].name : r.country).catch(() => []);
    const hit = hits.find((h) => h.kind === (one ? 'city' : 'country')) || hits[0];
    const total = dates ? daysBetween(dates.start, dates.end) : r.days;
    const scale = total / Math.max(1, r.days);
    const stops = r.stops.map((s) => ({ name: s.name, nights: Math.max(1, Math.round(s.nights * scale)), lat: s.lat ?? undefined, lon: s.lon ?? undefined }));
    finish({
      title: r.title,
      destination: { name: hit?.name || (one ? r.stops[0].name : r.country), kind: one ? 'city' : 'country', country: r.country, countryCode: hit?.country_code || r.code || '', lat: hit?.lat ?? r.stops[0].lat ?? 0, lon: hit?.lon ?? r.stops[0].lon ?? 0 },
      plan: { option: 'explore', label: r.title, stops },
      highlights: r.plan.map((p) => p.text.split(/[,;.]/)[0]).filter((x) => x.length < 48).slice(0, 6),
      ...extra,
    }, r.plan);
  }

  /** An idea picked from the conversation: a city becomes the trip, a country asks how to do it. */
  async function choose(idea: Idea) {
    const vibe = { regions: [], feelings: chat.filter((m) => m.role === 'user').map((m) => m.text), chat, ideas: keptIdeas(), saved };
    // Its days were written with it: the trip takes that route and those days
    const route = routeOfIdea(idea);
    if (route) {
      setPicking(idea.place);
      await fromRoute(route, { title: route.title === idea.place ? titleFor(idea.place, dates?.start) : route.title, vibe });
      return;
    }
    setPicking(idea.place);
    const found = (await searchPlaces(idea.place).catch(() => [])).find((h) => h.kind === idea.kind && h.country === idea.country)
      || (await searchPlaces(idea.place).catch(() => [])).find((h) => h.name === idea.place);
    setPicking('');
    if (!found) { setHit({ name: idea.place, kind: idea.kind, country: idea.country, country_code: '', lat: 0, lon: 0, region: null, iata: null, is_airport: false }); go('type'); return; }
    setHit(found);
    if (found.kind === 'country') { go('options'); return; }
    const info = await cityInfo(found.name).catch(() => null);
    finish({
      title: titleFor(found.name, dates?.start),
      destination: { name: found.name, kind: 'city', country: found.country, countryCode: found.country_code, lat: found.lat, lon: found.lon },
      plan: { option: 'city', label: found.name, stops: splitNights(dates ? daysBetween(dates.start, dates.end) : 3, [{ name: found.name, lat: found.lat, lon: found.lon }]) },
      costs: dailyCostOf(info?.costs), highlights: info?.highlights,
      vibe,
    });
  }

  /** The ideas to keep on the trip: the hearted ones, or, when none is, all but the ones turned down */
  function keptIdeas() {
    const left = ideas.filter((i) => !dismissed.includes(i.place));
    return saved.length ? left.filter((i) => saved.includes(i.place)) : left;
  }

  return (
    <div className="wizard">
      <div className="wiz-top">
        {step === 'dates' && !history.length
          ? <Link to="/board" className="back" aria-label="Back to the Board"><IconBack /></Link>
          : <button className="back" aria-label="Back" onClick={back}><IconBack /></button>}
        <div className="progress" role="progressbar" aria-valuemin={1} aria-valuemax={7} aria-valuenow={ORDER[step]}><i style={{ width: `${(ORDER[step] / 8) * 100}%` }} /></div>
        <span className="small" style={{ fontWeight: 600, color: 'var(--faint)' }}>{ORDER[step]} of 7</span>
      </div>
      <div className="scroll" style={{ flex: 1, padding: '10px 20px calc(110px + env(safe-area-inset-bottom, 0px))' }}>
        {step === 'dates' && (
          <>
            <h1 className="q">Do you have any dates in mind?</h1>
            <p className="sub">A rough idea is fine. We'll work around holidays and weekends.</p>
            <button className="big-choice" onClick={() => go('pick')}><span className="ico" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}><IconCal /></span><span><b>Yes, I have dates</b><small>Exact or flexible</small></span></button>
            <button className="big-choice" onClick={() => { setRange({ start: '', end: '' }); go('limits'); }}><span className="ico" style={{ background: '#fdebe3', color: 'var(--red)' }}><IconClock /></span><span><b>Not yet</b><small>Tell us what limits your dates</small></span></button>
          </>
        )}
        {step === 'pick' && <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} onNext={() => go('who')} />}
        {step === 'limits' && (
          <>
            <h1 className="q">Anything that limits when you can go?</h1>
            <p className="sub">Pick all that apply. Public holidays where you live are always counted in.</p>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {LIMITS.map((l) => <button key={l} className={`chip${limits.includes(l) ? ' on' : ''}`} aria-pressed={limits.includes(l)} onClick={() => toggle(limits, setLimits, l)}>{l}</button>)}
            </div>
            {limits.includes('Only in certain months') && (
              <>
                <span className="lbl">Which months?</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,minmax(0,1fr))', gap: 6 }}>
                  {MONTHS_SHORT.map((m) => <button key={m} className={`chip${months.includes(m) ? ' on' : ''}`} style={{ padding: '10px 0', borderRadius: 12 }} aria-pressed={months.includes(m)} onClick={() => toggle(months, setMonths, m)}>{m}</button>)}
                </div>
              </>
            )}
            {limits.includes('I can take some days off') && (
              <>
                <span className="lbl">How many days off?</span>
                <div className="row stepper" role="group" aria-label="Days off">
                  <button className="back" aria-label="One day less" disabled={daysOff <= 1} onClick={() => setDaysOff(daysOff - 1)}>−</button>
                  <b className="serif" style={{ fontSize: 26, minWidth: 40, textAlign: 'center' }} aria-live="polite">{daysOff}</b>
                  <button className="back" aria-label="One day more" disabled={daysOff >= 30} onClick={() => setDaysOff(daysOff + 1)}>+</button>
                  <span className="small muted">{daysOff === 1 ? 'day' : 'days'}, on top of weekends</span>
                </div>
              </>
            )}
            <label className="lbl" htmlFor="lim-note">Anything else?</label>
            <input id="lim-note" className="field" placeholder="e.g. exams until 20 May" value={limitNote} onChange={(e) => setLimitNote(e.target.value)} />
            <div style={{ height: 22 }} />
            <button className="btn big" onClick={() => go('who')}>Continue</button>
          </>
        )}
        {step === 'who' && <Who me={me} setMe={(p) => setMeEdit({ from: p.from, passports: p.passports })} people={people} setPeople={setPeople} unsure={unsure} setUnsure={setUnsure} onNext={() => { if (route) fromRoute(route); else if (preset) { setHit(preset); go('check'); } else go('dest'); }} />}
        {step === 'dest' && (
          <>
            <h1 className="q">Do you have a destination in mind?</h1>
            <p className="sub">It can be a country or a city.</p>
            <button className="big-choice" onClick={() => go('type')}><span className="ico" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}><IconPin /></span><span><b>Yes, I know where</b><small>Type it and we'll check it</small></span></button>
            <button className="big-choice" onClick={() => go('vibe')}><span className="ico" style={{ background: '#fff4dc', color: '#c98a12' }}><IconSun /></span><span><b>Not yet</b><small>Answer a few questions and get ideas</small></span></button>
          </>
        )}
        {step === 'type' && <TypePlace onPick={(h) => { setHit(h); go('check'); }} />}
        {step === 'check' && hit && <Check hit={hit} onRetype={back} onCity={(info) => finish({
          title: titleFor(hit.name, dates?.start),
          destination: { name: hit.name, kind: 'city', country: hit.country, countryCode: hit.country_code, lat: hit.lat, lon: hit.lon },
          plan: { option: 'city', label: hit.name, stops: splitNights(dates ? daysBetween(dates.start, dates.end) : 3, [{ name: hit.name, lat: hit.lat, lon: hit.lon }]) },
          costs: dailyCostOf(info?.costs), highlights: info?.highlights,
        })} onCountry={() => go('options')} />}
        {step === 'options' && hit && <Options hit={hit} dates={dates} onBuild={(opt, info) => finish({
          title: titleFor(opt.id === 'C' ? opt.stops[0].name : hit.name, dates?.start),
          destination: { name: hit.name, kind: 'country', country: hit.country, countryCode: hit.country_code, lat: hit.lat, lon: hit.lon },
          plan: { option: opt.id, label: opt.title, stops: opt.stops },
          costs: dailyCostOf(info.costs),
          highlights: (info.places || []).flatMap((p) => p.highlights).slice(0, 6),
        })} />}
        {step === 'vibe' && (
          <>
            <h1 className="q">Let's find where to go</h1>
            <p className="sub">A few quick questions, then ideas that fit {people.length ? 'all of you' : 'you'}{dates ? ' and your dates' : ''}.</p>
            <IdeasChat
              context={{ start: dates?.start, end: dates?.end, months: months.map((m) => MONTHS_SHORT.indexOf(m) + 1), origins: [me, ...people].map((p) => p.from).filter(Boolean) as string[], people: people.length + 1, names: others, occasion: occasion || undefined }}
              chat={chat} ideas={ideas} saved={saved} dismissed={dismissed}
              onChange={(c, i, t) => { setChat(c); setIdeas(i); if (t) setIdeasTitle(t); }}
              onToggleSave={(place) => { setSaved(saved.includes(place) ? saved.filter((x) => x !== place) : [...saved, place]); setDismissed(dismissed.filter((x) => x !== place)); }}
              onDismiss={(place) => { setDismissed([...dismissed, place]); setSaved(saved.filter((x) => x !== place)); }}
              onWays={(idea) => setWays(idea)}
              onChoose={(idea) => choose(idea)} picking={picking}
            />
            {ideas.length > 0 && (() => {
              const keep = keptIdeas();
              return (
                <button className="btn line big" style={{ marginTop: 14 }} disabled={!keep.length} onClick={() => finish({
                  title: ideasTitle || `${keep.slice(0, 2).map((i) => i.place).join(' or ')}${keep.length > 2 ? '…' : ''}?`,
                  vibe: { regions: [], feelings: chat.filter((m) => m.role === 'user').map((m) => m.text), chat, ideas: keep, saved },
                })}>{!keep.length ? 'Heart a place to keep it' : `Decide later · keep ${saved.length ? `my ${keep.length} favourite${keep.length > 1 ? 's' : ''}` : `these ${keep.length} ideas`}`}</button>
              );
            })()}
            {ways && (
              <WaysSheet idea={ways} nights={dates ? daysBetween(dates.start, dates.end) : undefined}
                origins={[me, ...people].map((p) => p.from).filter(Boolean) as string[]} friends={people.map((p) => ({ name: p.name, from: p.from }))}
                pickLabel="Make this my trip" onClose={() => setWays(null)}
                onPick={(r) => { setWays(null); fromRoute(r, { vibe: { regions: [], feelings: chat.filter((m) => m.role === 'user').map((m) => m.text), chat, ideas: keptIdeas(), saved } }); }} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function PickDates({ range, setRange, flexible, setFlexible, onNext, bare, nextLabel, calendarOnly }: {
  range: { start: string; end: string }; setRange: (r: { start: string; end: string }) => void;
  flexible: boolean; setFlexible: (v: boolean) => void; onNext: () => void;
  bare?: boolean; nextLabel?: string;     // bare: no question above it (inside another screen's own heading)
  calendarOnly?: boolean;                 // just the month to tap the days on: no "can move" switch, line or button
}) {
  const account = useAccount();
  const holidays = useHolidays(account.homeCountry, account.ready);
  const today = todayIso();
  const [month, setMonth] = useState(() => { const d = parse(range.start || today); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const y = month.getFullYear(), m = month.getMonth();
  const lead = (month.getDay() + 6) % 7;
  const length = new Date(y, m + 1, 0).getDate();
  const holidayOn = useMemo(() => new Map(holidays.list.map((h) => [h.date, h.name])), [holidays.list]);
  const tap = (date: string) => {
    if (!range.start || range.end) setRange({ start: date, end: '' });
    else if (date < range.start) setRange({ start: date, end: range.start });
    else setRange({ start: range.start, end: date });
  };
  const inside = range.start && range.end ? holidays.list.filter((h) => h.date >= range.start && h.date <= range.end) : [];
  const shift = (n: number) => setMonth(new Date(y, m + n, 1));
  return (
    <>
      {!bare && <h1 className="q">When are you going?</h1>}
      {!bare && <p className="sub">Tap the first and the last day.</p>}
      <div className="card" style={{ padding: 16 }}>
        <div className="between" style={{ marginBottom: 10 }}>
          <b className="serif" style={{ fontSize: 20 }}>{MONTHS[m]} {y}</b>
          <span className="row" style={{ gap: 6 }}>
            <button className="back" aria-label="Previous month" disabled={y * 12 + m <= parse(today).getFullYear() * 12 + parse(today).getMonth()} onClick={() => shift(-1)}><IconBack /></button>
            <button className="back" aria-label="Next month" onClick={() => shift(1)} style={{ transform: 'scaleX(-1)' }}><IconBack /></button>
          </span>
        </div>
        <div className="wk" aria-hidden="true"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
        <div className="grid7" style={{ rowGap: 4 }}>
          {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
          {Array.from({ length }, (_, i) => {
            const date = `${y}-${pad(m + 1)}-${pad(i + 1)}`;
            const edge = date === range.start || date === range.end;
            const inRange = range.start && range.end && date > range.start && date < range.end;
            const hol = holidayOn.get(date);
            return (
              <button key={date} className="pick-day" disabled={date < today} aria-pressed={edge || !!inRange} aria-label={`${date}${hol ? `, ${hol}` : ''}`} onClick={() => tap(date)} style={{
                background: edge ? 'var(--accent)' : inRange ? '#f4ddd2' : 'transparent', color: edge ? '#fff' : date < today ? '#c9c7bf' : hol ? 'var(--red)' : 'var(--ink)',
                fontWeight: edge || hol ? 700 : 500, borderRadius: edge || !inRange ? 12 : 0,
              }}>{i + 1}</button>
            );
          })}
        </div>
      </div>
      {!calendarOnly && <>
      <button className="card between" style={{ width: '100%', marginTop: 14, padding: '14px 16px', font: '600 14px var(--sans)' }} role="switch" aria-checked={flexible} onClick={() => setFlexible(!flexible)}>
        My dates can move a couple of days
        <span className="switch" style={{ background: flexible ? 'var(--accent)' : '#d4d2ca', ['--knob' as string]: flexible ? '21px' : '3px' }} />
      </button>
      <p className="small muted" style={{ margin: '14px 2px 20px', fontSize: 13 }}>
        {range.start && range.end
          ? `${rangeText(range.start, range.end)}, ${daysBetween(range.start, range.end) + 1} days${flexible ? ', give or take 2 days' : ''}.${inside.length ? ` ${inside.map((h) => h.name).join(' and ')} ${inside.length > 1 ? 'are holidays' : 'is a holiday'} in your dates.` : ''}`
          : range.start ? 'Now tap the last day.' : 'Tap the first day.'}
      </p>
      <button className="btn big" disabled={!range.start || !range.end} onClick={onNext}>{nextLabel || 'Continue'}</button>
      </>}
    </>
  );
}

function Who({ me, setMe, people, setPeople, unsure, setUnsure, onNext }: {
  me: Person; setMe: (p: Person) => void; people: Person[]; setPeople: (p: Person[]) => void; unsure: boolean; setUnsure: (v: boolean) => void; onNext: () => void;
}) {
  const account = useAccount();
  const [editing, setEditing] = useState<string>('');           // the id of the person whose details are open, or "new"
  const saved: Person[] = account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from, passports: f.passports, visas: f.visas }));
  const listed = [...saved.map((s) => people.find((p) => p.id === s.id) || s), ...people.filter((p) => !saved.some((s) => s.id === p.id))];
  const on = (id: string) => people.some((p) => p.id === id);
  const flip = (p: Person) => setPeople(on(p.id) ? people.filter((x) => x.id !== p.id) : [...people, p]);
  const put = (p: Person) => setPeople(on(p.id) ? people.map((x) => (x.id === p.id ? p : x)) : [...people, p]);
  return (
    <>
      <h1 className="q">Who's coming?</h1>
      <p className="sub">Everyone gets prices from their own city, and visas for their own passport.</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {editing === 'me' ? <PersonForm person={me} nameLocked onSave={(p) => { setMe(p); setEditing(''); }} onCancel={() => setEditing('')} /> : (
          <div className="person on">
            <span className="avatar" style={{ background: 'var(--accent)' }}>{me.name[0]}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block' }}>{me.name === 'You' ? 'You' : `${me.name} (you)`}</b><span className="small muted">{personLine(me) || 'Add your home city and passport'}</span></span>
            <button className="btn ghost small" style={{ padding: '4px 0', color: 'var(--accent)' }} onClick={() => setEditing('me')}>Edit</button>
          </div>
        )}
        {saved.length > 0 && <span className="k" style={{ margin: '8px 2px 0' }}>Your travellers</span>}
        {listed.map((p, i) => editing === p.id ? (
          <PersonForm key={p.id} person={p} onSave={(x) => { put(x); setEditing(''); }} onCancel={() => setEditing('')} />
        ) : (
          <div key={p.id} className={`person${on(p.id) ? ' on' : ''}`}>
            <button className="row" style={{ flex: 1, minWidth: 0, border: 0, background: 'none', padding: 0, textAlign: 'left' }} aria-pressed={on(p.id)} onClick={() => flip(p)}>
              <span className="avatar" style={{ background: AVATARS[i % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</span>
              <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block' }}>{p.name}</b><span className="small muted">{personLine(p) || 'Home city and passport to add'}</span></span>
              <span className={`tick${on(p.id) ? ' on' : ''}`} aria-hidden="true">{on(p.id) ? '✓' : '+'}</span>
            </button>
            {on(p.id) && <button className="btn ghost small" style={{ padding: '4px 0 4px 8px', color: 'var(--accent)' }} onClick={() => setEditing(p.id)}>Edit</button>}
          </div>
        ))}
        {!account.signedIn && !saved.length && <p className="small muted" style={{ margin: '0 2px' }}>Your saved travellers show here when you are signed in. <a href="/account/travellers" style={{ color: 'var(--accent)', fontWeight: 600 }}>Sign in</a></p>}
        {editing === 'new' ? <PersonForm onSave={(p) => { setPeople([...people, p]); setEditing(''); }} onCancel={() => setEditing('')} /> : (
          <button className="add-person" onClick={() => setEditing('new')}>+ Add someone new</button>
        )}
        <button className="card between" style={{ padding: 14, font: '600 14px var(--sans)', borderColor: unsure ? 'var(--ink)' : undefined }} aria-pressed={unsure} onClick={() => setUnsure(!unsure)}>
          I don't know yet<span className="small muted">{unsure ? 'Fine, add people later' : ''}</span>
        </button>
      </div>
      <div style={{ height: 20 }} />
      <button className="btn big" disabled={!!editing} onClick={onNext}>Continue</button>
    </>
  );
}

export function TypePlace({ onPick }: { onPick: (h: PlaceHit) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => searchPlaces(q).then((h) => { if (live) setHits(h); }).catch(() => live && setHits([])).finally(() => live && setBusy(false)), 220);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return (
    <>
      <h1 className="q">Where do you want to go?</h1>
      <p className="sub">A country or a city: "Japan", "Lisbon".</p>
      <label htmlFor="dest" className="sr">Destination</label>
      <input id="dest" className="field" autoFocus placeholder="Type a country or city" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }} aria-live="polite">
        {hits.map((h) => (
          <button key={`${h.kind}-${h.name}-${h.country_code}`} className="card row" style={{ padding: 10, textAlign: 'left' }} onClick={() => onPick(h)}>
            <Picture name={h.name} country={h.kind === 'city' ? h.country : undefined} style={{ width: 48, height: 48, borderRadius: 12, flex: 'none' }} alt="" />
            <span><b style={{ display: 'block' }}>{h.name}</b><span className="small muted">{h.kind === 'country' ? 'Country' : h.country}</span></span>
          </button>
        ))}
        {busy && !hits.length && <span className="small muted">Looking…</span>}
        {!busy && q.trim().length >= 2 && !hits.length && <span className="small muted">Nothing found for "{q}". Try the country, or a bigger city nearby.</span>}
      </div>
    </>
  );
}

function Check({ hit, onRetype, onCity, onCountry }: { hit: PlaceHit; onRetype: () => void; onCity: (info: CityInfo | null) => void; onCountry: () => void }) {
  const [info, setInfo] = useState<CityInfo | CountryInfo | null>(null);
  useEffect(() => {
    let live = true;
    (hit.kind === 'country' ? countryInfo(hit.name) : cityInfo(hit.name)).then((i) => live && setInfo(i)).catch(() => live && setInfo(null));
    return () => { live = false; };
  }, [hit]);
  const line = hit.kind === 'country'
    ? (info && 'dots' in info && info.dots.length ? `Country · ${info.dots.slice(0, 4).map((d) => d.name).join(', ')} and more` : 'Country')
    : `City in ${hit.country}`;
  const highlights = info && 'highlights' in info ? info.highlights : info && 'places' in info ? (info.places || []).flatMap((p) => p.highlights) : [];
  return (
    <>
      <h1 className="q">Is this the place?</h1>
      <div className="card" style={{ overflow: 'hidden', margin: '14px 0 18px' }}>
        <Picture name={hit.name} country={hit.kind === 'city' ? hit.country : undefined} style={{ height: 210 }} />
        <div style={{ padding: '16px 18px' }}>
          <b className="serif" style={{ display: 'block', fontSize: 26 }}>{hit.name}</b>
          <span className="small muted">{line}</span>
          {highlights.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 12 }}>{highlights.slice(0, 3).map((h) => <span key={h} className="pill" style={{ background: '#f1efe8' }}>{h}</span>)}</div>}
        </div>
      </div>
      <button className="btn big" onClick={() => (hit.kind === 'country' ? onCountry() : onCity(info as CityInfo | null))}>Yes, that's it</button>
      <button className="btn ghost big" style={{ marginTop: 6 }} onClick={onRetype}>No, let me change it</button>
    </>
  );
}

export function Options({ hit, dates, onBuild }: { hit: PlaceHit; dates?: { start: string; end: string }; onBuild: (o: PlanOption, info: CountryInfo) => void }) {
  const [info, setInfo] = useState<CountryInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<'A' | 'B' | 'C' | ''>('');
  const [city, setCity] = useState('');
  useEffect(() => { countryInfo(hit.name).then(setInfo).catch(() => setFailed(true)); }, [hit]);
  if (failed) return <p className="sub" style={{ marginTop: 20 }}>We couldn't load {hit.name} just now. Go back and try again.</p>;
  if (!info) return <p className="sub" style={{ marginTop: 20 }}>Looking at {hit.name}…</p>;
  const options = countryOptions(info, dates);
  const pick = options.find((o) => o.id === chosen);
  const cityChoices = info.dots.slice(0, 4);
  const final = pick && pick.id === 'C' && city ? { ...pick, stops: splitNights(pick.stops[0].nights, [cityChoices.find((c) => c.name === city)!]) } : pick;
  const ready = pick && (!pick.pickCity || city);
  return (
    <>
      <h1 className="q">What kind of {hit.name} trip?</h1>
      <p className="sub">{dates ? 'Three ways to do it in your dates.' : 'Three ways to do it.'} Pick one; you can change everything later.</p>
      {options.map((o) => (
        <button key={o.id} className={`option${chosen === o.id ? ' on' : ''}`} aria-pressed={chosen === o.id} onClick={() => setChosen(o.id)}>
          <span className="pics">{o.stops.concat(o.stops).slice(0, 3).map((s, i) => <Picture key={i} name={s.name} country={hit.name} alt="" />)}</span>
          <span style={{ display: 'block', padding: '12px 14px 14px' }}>
            <span className="between"><span className="k" style={{ color: 'var(--accent)' }}>Option {o.id}</span><span className="small muted" style={{ fontWeight: 600 }}>{o.days} days</span></span>
            <b className="serif" style={{ display: 'block', fontSize: 20, margin: '4px 0 8px' }}>{o.title}</b>
            <span className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{(o.id === 'C' ? cityChoices.map((c) => c.name) : o.stops.map((s) => `${s.name} · ${s.nights}n`)).map((n, i) => <span key={n} className="pill" style={{ background: '#f1efe8' }}>{o.id === 'C' && i ? `or ${n}` : n}</span>)}</span>
          </span>
        </button>
      ))}
      {pick?.pickCity && (
        <>
          <span className="lbl">Which city?</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{cityChoices.map((c) => <button key={c.name} className={`chip${city === c.name ? ' on' : ''}`} aria-pressed={city === c.name} onClick={() => setCity(c.name)}>{c.name}</button>)}</div>
        </>
      )}
      <div style={{ height: 18 }} />
      <button className="btn big" disabled={!ready} onClick={() => final && onBuild(final, info)}>Build my trip</button>
    </>
  );
}
