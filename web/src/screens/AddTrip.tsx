import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { IconBack, IconCal, IconClock, IconPin, IconSun } from '../components/Icons';
import { Picture } from '../components/Picture';
import { useAccount } from '../lib/account';
import { CityInfo, cityInfo, CountryInfo, countryInfo, PlaceHit, searchPlaces } from '../lib/api';
import { addDays, daysBetween, MONTHS, MONTHS_SHORT, pad, parse, rangeText, todayIso, weekday } from '../lib/dates';
import { useHolidays } from '../lib/holidays';
import { countryOptions, dailyCostOf, PlanOption, splitNights, titleFor } from '../lib/plan';
import { defaultBlocks, Person, saveTrip, Trip, uid } from '../lib/trips';

type Step = 'dates' | 'pick' | 'limits' | 'who' | 'dest' | 'type' | 'check' | 'options' | 'vibe';
const ORDER: Record<Step, number> = { dates: 1, pick: 2, limits: 2, who: 3, dest: 4, type: 5, vibe: 5, check: 6, options: 7 };

const LIMITS = ['Only in certain months', 'Weekends only (Fri–Sun)', 'No days off left', 'I can take a day off', 'Use public holidays'];
const REGIONS = ['Europe', 'North Africa', 'Middle East', 'Asia', 'Americas', 'Anywhere'];
// [feeling, the Wikipedia picture that shows it, the trip's name]
const FEELINGS: [string, string, string][] = [
  ['Somewhere hot', 'Seville', 'Somewhere warm'], ['Beach', 'Beach', 'Somewhere by the sea'], ['Snow', 'Snow', 'Somewhere snowy'],
  ['City break', 'Paris', 'A city break'], ['Nature', 'Nature', 'Into nature'], ['Cheapest', 'Backpacking (travel)', 'Somewhere cheap'],
];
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
  const [flexible, setFlexible] = useState(true);
  const [limits, setLimits] = useState<string[]>([]);
  const [months, setMonths] = useState<string[]>([]);
  const [limitNote, setLimitNote] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [unsure, setUnsure] = useState(false);
  const [hit, setHit] = useState<PlaceHit | null>(null);
  const [regions, setRegions] = useState<string[]>([]);
  const [feelings, setFeelings] = useState<string[]>([]);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const me: Person = { id: 'me', name: account.name === 'You' ? 'You' : account.name, from: account.homeCity, me: true };
  const dates = range.start && range.end ? { start: range.start, end: range.end, flexible } : undefined;

  function finish(extra: Partial<Trip>) {
    const now = new Date().toISOString();
    const base = {
      id: uid(), title: 'A new trip', people: [me, ...people], peopleUnsure: unsure || undefined,
      dates, dateLimits: dates ? undefined : (limits.length || months.length || limitNote ? { limits, months, note: limitNote } : undefined),
      createdAt: now, updatedAt: now,
    };
    const t: Trip = { ...base, ...extra, board: { theme: 'paper', blocks: [] } } as Trip;
    t.board.blocks = defaultBlocks(t);
    saveTrip(t);
    navigate(`/trip/${t.id}`, { replace: true });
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
      <div className="scroll" style={{ flex: 1, padding: '10px 20px 40px' }}>
        {step === 'dates' && (
          <>
            <h1 className="q">Do you have any dates in mind?</h1>
            <p className="sub">A rough idea is fine. We'll work around holidays and weekends.</p>
            <button className="big-choice" onClick={() => go('pick')}><span className="ico" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}><IconCal /></span><span><b>Yes, I have dates</b><small>Exact or flexible</small></span></button>
            <button className="big-choice" onClick={() => { setRange({ start: '', end: '' }); go('limits'); }}><span className="ico" style={{ background: '#fdebe3', color: 'var(--red)' }}><IconClock /></span><span><b>Not yet</b><small>Tell us what limits your dates</small></span></button>
          </>
        )}
        {step === 'pick' && <PickDates range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} onNext={() => go('who')} />}
        {step === 'limits' && (
          <>
            <h1 className="q">Anything that limits when you can go?</h1>
            <p className="sub">Pick all that apply. We'll find dates that fit.</p>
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
            <label className="lbl" htmlFor="lim-note">Anything else?</label>
            <input id="lim-note" className="field" placeholder="e.g. exams until 20 May" value={limitNote} onChange={(e) => setLimitNote(e.target.value)} />
            <div style={{ height: 22 }} />
            <button className="btn big" onClick={() => go('who')}>Continue</button>
          </>
        )}
        {step === 'who' && <Who me={me} people={people} setPeople={setPeople} unsure={unsure} setUnsure={setUnsure} onNext={() => go('dest')} />}
        {step === 'dest' && (
          <>
            <h1 className="q">Do you have a destination in mind?</h1>
            <p className="sub">It can be a country or a city.</p>
            <button className="big-choice" onClick={() => go('type')}><span className="ico" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}><IconPin /></span><span><b>Yes, I know where</b><small>Type it and we'll check it</small></span></button>
            <button className="big-choice" onClick={() => go('vibe')}><span className="ico" style={{ background: '#fff4dc', color: '#c98a12' }}><IconSun /></span><span><b>Not yet</b><small>Tell us the feeling, we'll suggest places</small></span></button>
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
            <h1 className="q">What are you in the mood for?</h1>
            <p className="sub">We'll keep an eye on a few places that fit, for everyone going.</p>
            <span className="lbl">Where, roughly?</span>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {REGIONS.map((r) => <button key={r} className={`chip${regions.includes(r) ? ' on' : ''}`} aria-pressed={regions.includes(r)} onClick={() => toggle(regions, setRegions, r)}>{r}</button>)}
            </div>
            <span className="lbl">The feeling</span>
            <div className="vibes">
              {FEELINGS.map(([f, picture]) => (
                <button key={f} className={`vibe${feelings.includes(f) ? ' on' : ''}`} aria-pressed={feelings.includes(f)} onClick={() => toggle(feelings, setFeelings, f)}>
                  <Picture name={picture} alt="" style={{ height: 64 }} />
                  <span style={{ display: 'block', padding: '7px 9px', font: '600 12.5px var(--sans)' }}>{f}</span>
                </button>
              ))}
            </div>
            <div style={{ height: 22 }} />
            <button className="btn big" disabled={!feelings.length && !regions.length} onClick={() => finish({
              title: (FEELINGS.find(([f]) => f === feelings[0])?.[2]) || `Somewhere in ${regions[0]}`,
              vibe: { regions, feelings },
            })}>Make the trip</button>
          </>
        )}
      </div>
    </div>
  );
}

export function PickDates({ range, setRange, flexible, setFlexible, onNext }: {
  range: { start: string; end: string }; setRange: (r: { start: string; end: string }) => void;
  flexible: boolean; setFlexible: (v: boolean) => void; onNext: () => void;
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
      <h1 className="q">When are you going?</h1>
      <p className="sub">Tap the first and the last day.</p>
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
                background: edge ? 'var(--green)' : inRange ? '#d6eadf' : 'transparent', color: edge ? '#fff' : date < today ? '#c9c7bf' : hol ? 'var(--red)' : 'var(--ink)',
                fontWeight: edge || hol ? 700 : 500, borderRadius: edge || !inRange ? 12 : 0,
              }}>{i + 1}</button>
            );
          })}
        </div>
      </div>
      <button className="card between" style={{ width: '100%', marginTop: 14, padding: '14px 16px', font: '600 14px var(--sans)' }} role="switch" aria-checked={flexible} onClick={() => setFlexible(!flexible)}>
        My dates can move a couple of days
        <span className="switch" style={{ background: flexible ? 'var(--green)' : '#d4d2ca', ['--knob' as string]: flexible ? '21px' : '3px' }} />
      </button>
      <p className="small muted" style={{ margin: '14px 2px 20px', fontSize: 13 }}>
        {range.start && range.end
          ? `${rangeText(range.start, range.end)}, ${daysBetween(range.start, range.end) + 1} days${flexible ? ', give or take 2 days' : ''}.${inside.length ? ` ${inside.map((h) => h.name).join(' and ')} ${inside.length > 1 ? 'are holidays' : 'is a holiday'} in your dates.` : ''}`
          : range.start ? 'Now tap the last day.' : 'Tap the first day.'}
      </p>
      <button className="btn big" disabled={!range.start || !range.end} onClick={onNext}>Continue</button>
    </>
  );
}

function Who({ me, people, setPeople, unsure, setUnsure, onNext }: {
  me: Person; people: Person[]; setPeople: (p: Person[]) => void; unsure: boolean; setUnsure: (v: boolean) => void; onNext: () => void;
}) {
  const account = useAccount();
  const [name, setName] = useState('');
  const known = [...account.friends.map((f) => ({ id: `f-${f.name}`, name: f.name, from: f.from })), ...people.filter((p) => !account.friends.some((f) => `f-${f.name}` === p.id))];
  const on = (id: string) => people.some((p) => p.id === id);
  const flip = (p: Person) => setPeople(on(p.id) ? people.filter((x) => x.id !== p.id) : [...people, p]);
  const add = () => { const n = name.trim(); if (!n) return; setPeople([...people, { id: uid(), name: n }]); setName(''); };
  return (
    <>
      <h1 className="q">Who's coming?</h1>
      <p className="sub">Everyone gets prices from their own city.</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="person on"><span className="avatar" style={{ background: 'var(--green)' }}>{me.name[0]}</span><span style={{ flex: 1 }}><b style={{ display: 'block' }}>{me.me && me.name === 'You' ? 'You' : `${me.name} (you)`}</b><span className="small muted">{me.from ? `From ${me.from}` : 'Add your home city in your account'}</span></span><span className="small" style={{ fontWeight: 600, color: 'var(--green)' }}>Going</span></div>
        {known.map((p, i) => (
          <button key={p.id} className={`person${on(p.id) ? ' on' : ''}`} aria-pressed={on(p.id)} onClick={() => flip(p)}>
            <span className="avatar" style={{ background: AVATARS[i % AVATARS.length] }}>{p.name[0]?.toUpperCase()}</span>
            <span style={{ flex: 1 }}><b style={{ display: 'block' }}>{p.name}</b><span className="small muted">{p.from || 'Home city to add'}</span></span>
            <span className="small" style={{ fontWeight: 600, color: on(p.id) ? 'var(--green)' : 'var(--muted)' }}>{on(p.id) ? 'Going' : 'Add'}</span>
          </button>
        ))}
        <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label htmlFor="who-new" className="sr">Add someone by name</label>
          <input id="who-new" className="field" placeholder="+ Add someone by name" value={name} onChange={(e) => setName(e.target.value)} />
          {name.trim() && <button className="btn" type="submit">Add</button>}
        </form>
        <button className="card between" style={{ padding: 14, font: '600 14px var(--sans)', borderColor: unsure ? 'var(--ink)' : undefined }} aria-pressed={unsure} onClick={() => setUnsure(!unsure)}>
          I don't know yet<span className="small muted">{unsure ? 'Fine, add people later' : ''}</span>
        </button>
      </div>
      <div style={{ height: 20 }} />
      <button className="btn big" onClick={onNext}>Continue</button>
    </>
  );
}

function TypePlace({ onPick }: { onPick: (h: PlaceHit) => void }) {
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

function Options({ hit, dates, onBuild }: { hit: PlaceHit; dates?: { start: string; end: string }; onBuild: (o: PlanOption, info: CountryInfo) => void }) {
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
            <span className="between"><span className="k" style={{ color: 'var(--green)' }}>Option {o.id}</span><span className="small muted" style={{ fontWeight: 600 }}>{o.days} days</span></span>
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
