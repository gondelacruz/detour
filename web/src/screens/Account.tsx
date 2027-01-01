import { FeedbackCard } from '../components/FeedbackCard';
import { COMMON_ZONES, HeldVisa, untilText, validOn, visaFor as heldVisaFor, visaLine, visaName } from '../lib/visas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Flag } from '../components/Flag';
import { IconBack, IconClose, IconPlus, IconSearch } from '../components/Icons';
import { PlaceSearch } from '../components/PlaceSearch';
import { loadOutlines, TripMap } from '../components/TripMap';
import { AccountDoc, Discount, loadAccount, logIn, logOut, register, saveAccount, useAccount, useAccountDoc, Visit } from '../lib/account';
import { apiDelete, apiGet, apiPost, ApiError, visaFor, VisaCheck } from '../lib/api';
import { countries, findCountries } from '../lib/countries';

// Your account, as in the first app: your profile (picture, name, home city, passports, password), the people you travel with (with a
// quick visa check for all of you), loyalty programmes and discounts, and where you have been, on a map. Signed out: log in or join.

type Section = 'profile' | 'travellers' | 'loyalty' | 'visited';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'profile', label: 'Profile' }, { id: 'travellers', label: 'Travellers' }, { id: 'loyalty', label: 'Loyalty and discounts' }, { id: 'visited', label: 'Where I’ve been' },
];
const AIRLINES = ['Emirates', 'Qatar Airways', 'Etihad Airways', 'flydubai', 'Turkish Airlines', 'Saudia', 'Air India', 'Lufthansa', 'Air France', 'KLM',
  'Iberia', 'Swiss', 'Austrian', 'ITA Airways', 'TAP Air Portugal', 'British Airways', 'Singapore Airlines', 'Cathay Pacific', 'Japan Airlines', 'ANA',
  'Thai Airways', 'Malaysia Airlines', 'Ryanair', 'easyJet', 'Wizz Air', 'Pegasus', 'Aegean'];
const HOTELS = ['Marriott Bonvoy', 'Hilton Honors', 'IHG One Rewards', 'World of Hyatt', 'Accor ALL', 'Radisson Rewards', 'Best Western Rewards'];
const MILE_VALUE = { airline: 0.01, hotel: 0.005 };
const ANY_AIRLINE = 'Any airline';
const ANYWHERE = 'Anywhere';
const VISA_TEXT = { free: 'Visa free', electronic: 'e-Visa or ETA', visa: 'Visa needed', banned: 'Not allowed' } as const;
const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;
const initials = (name: string) => name.replace(/\s*\(.*\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const codeOf = (country: string) => countries().find((c) => c.name.toLowerCase() === country.toLowerCase())?.code;

export default function AccountScreen() {
  const account = useAccount();
  const { section } = useParams();
  const navigate = useNavigate();
  const on: Section = SECTIONS.some((s) => s.id === section) ? (section as Section) : 'profile';
  return (
    <div className="screen scroll acc">
      <div className="screen-top">
        <div className="row" style={{ gap: 12 }}>
          <button className="round" aria-label="Back" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/board'))}><IconBack /></button>
          <div><h1>{account.signedIn ? 'Your account' : 'Account'}</h1></div>
        </div>
      </div>
      {!account.ready ? <p className="pad muted" style={{ marginTop: 20 }}>One moment…</p> : !account.signedIn ? <><SignIn /><div className="pad"><FeedbackCard signedIn={false} /></div></> : (
        <>
          <nav className="chips acc-tabs" aria-label="Account">
            {SECTIONS.map((s) => <button key={s.id} className={on === s.id ? 'on' : ''} aria-pressed={on === s.id} onClick={() => navigate(`/account/${s.id}`, { replace: true })}>{s.label}</button>)}
          </nav>
          <div className="pad acc-body">
            {on === 'profile' && <Profile />}
            {on === 'travellers' && <Travellers />}
            {on === 'loyalty' && <LoyaltyPage />}
            {on === 'visited' && <Visited />}
          </div>
        </>
      )}
    </div>
  );
}

// ---------- signing in ----------

export function SignIn() {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [canReset, setCanReset] = useState(false);
  useEffect(() => { apiGet<{ reset: boolean }>('auth/config').then((c) => setCanReset(c.reset)).catch(() => {}); }, []);
  const submit = async () => {
    setError('');
    if (mode === 'forgot') {
      if (!email.trim()) { setError('Enter your email.'); return; }
      setBusy(true);
      try { await apiPost('auth/forgot', { email: email.trim() }, 20000); setSent(true); } catch (e) { setError(e instanceof ApiError ? e.message : 'Detour could not be reached.'); }
      setBusy(false);
      return;
    }
    if (mode === 'register') {
      if (!name.trim()) { setError('Add your name.'); return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())) { setError('Enter a valid email address.'); return; }
      if (pass.length < 8) { setError('Use at least 8 characters for the password.'); return; }
      if (pass !== again) { setError('The two passwords are not the same.'); return; }
    } else if (!email.trim() || !pass) { setError('Enter your email and password.'); return; }
    setBusy(true);
    try {
      if (mode === 'login') await logIn(email, pass); else await register(name, email, pass);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Detour could not be reached. If it was asleep, wait a minute and try again.');
    }
    setBusy(false);
  };
  return (
    <form className="pad acc-sign" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="card acc-sign-card">
        <h2 className="serif">{mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Join Detour' : 'Forgot your password?'}</h2>
        <p className="small muted">{mode === 'login' ? 'Your travellers, miles and discounts, ready when you plan.' : mode === 'register' ? 'Save the people you travel with and every discount you have.' : 'We’ll email you a link to choose a new one.'}</p>
        {mode !== 'forgot' && (
          <div className="seg acc-switch" role="group">
            <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>Log in</button>
            <button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>Register</button>
          </div>
        )}
        {sent ? <p className="acc-ok">If that email has an account, a link is on its way.</p> : (
          <>
            {mode === 'register' && <input className="field" placeholder="Your name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
            <input className="field" type="email" placeholder="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {mode !== 'forgot' && (
              <label className="acc-pass">
                <input className="field" type={show ? 'text' : 'password'} placeholder={mode === 'register' ? 'Password (8 or more characters)' : 'Password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={pass} onChange={(e) => setPass(e.target.value)} />
                <button type="button" className="acc-eye" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
              </label>
            )}
            {mode === 'register' && <input className="field" type={show ? 'text' : 'password'} placeholder="Repeat password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}
            {mode === 'login' && canReset && <button type="button" className="acc-link" onClick={() => setMode('forgot')}>Forgot password?</button>}
            {error && <p className="acc-error" role="alert">{error}</p>}
            <button className="btn big" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Log in' : mode === 'register' ? 'Create account' : 'Send the link'}</button>
          </>
        )}
        {mode === 'forgot' && <button type="button" className="acc-link" onClick={() => { setMode('login'); setSent(false); }}>Back to log in</button>}
      </div>
    </form>
  );
}

// ---------- a new password, from the link in the email ----------

export function ResetPassword() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setError('');
    if (pass.length < 8) { setError('Use at least 8 characters for the password.'); return; }
    if (pass !== again) { setError('The two passwords are not the same.'); return; }
    setBusy(true);
    try { await apiPost('auth/reset', { token, password: pass }, 20000); await loadAccount(); navigate('/account', { replace: true }); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Detour could not be reached.'); }
    setBusy(false);
  };
  return (
    <div className="screen scroll">
      <form className="pad acc-sign" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="card acc-sign-card">
          <h2 className="serif">Choose a new password</h2>
          <p className="small muted">You'll be signed in here, and out everywhere else.</p>
          <label className="acc-pass">
            <input className="field" type={show ? 'text' : 'password'} placeholder="New password (8 or more characters)" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
            <button type="button" className="acc-eye" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          </label>
          <input className="field" type={show ? 'text' : 'password'} placeholder="Repeat it" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          {error && <p className="acc-error" role="alert">{error}</p>}
          <button className="btn big" disabled={busy}>{busy ? 'One moment…' : 'Save the new password'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- small pieces ----------

function Passports({ list, onChange }: { list: string[]; onChange: (l: string[]) => void }) {
  const [q, setQ] = useState('');
  const found = findCountries(q).filter((c) => !list.includes(c.name));
  return (
    <div className="acc-pass-chips">
      {list.map((c) => <span key={c} className="acc-chip"><Flag country={c} size={16} />{c}<button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(list.filter((x) => x !== c))}><IconClose size={12} /></button></span>)}
      <div style={{ position: 'relative', flex: 1, minWidth: 150 }}>
        <input className="field" placeholder={list.length ? 'Another passport' : 'Country of the passport'} value={q} onChange={(e) => setQ(e.target.value)} />
        {q.trim() && found.length > 0 && (
          <div className="drop" role="listbox">{found.map((c) => <button type="button" key={c.code} role="option" aria-selected="false" onClick={() => { onChange([...list, c.name]); setQ(''); }}><b>{c.name}</b></button>)}</div>
        )}
      </div>
    </div>
  );
}

/** The visas someone holds: where each is for (the Schengen area or a country) and the month it runs out */
function Visas({ list, onChange }: { list: HeldVisa[]; onChange: (l: HeldVisa[]) => void }) {
  const [q, setQ] = useState('');
  const [zone, setZone] = useState('');
  const [until, setUntil] = useState('');
  const taken = (z: string) => list.some((v) => v.zone.toLowerCase() === z.toLowerCase());
  const t = q.trim().toLowerCase();
  const found = t ? [...COMMON_ZONES.filter((z) => z.toLowerCase().includes(t)), ...findCountries(q, 8).map((c) => c.name)]
    .filter((z, i, all) => all.indexOf(z) === i && !taken(z)).slice(0, 6) : [];
  const add = () => { if (!zone) return; onChange([...list, { zone, ...(until ? { until } : {}) }]); setZone(''); setUntil(''); setQ(''); };
  const thisMonth = new Date().toISOString().slice(0, 7);
  return (
    <div className="acc-visas">
      {list.length > 0 && (
        <div className="acc-pass-chips">
          {list.map((v) => (
            <span key={v.zone} className={`acc-chip${validOn(v) ? '' : ' expired'}`}>
              {v.zone === 'Schengen' ? <span className="acc-eu" aria-hidden="true">EU</span> : <Flag country={v.zone} size={16} />}
              {visaName(v)}{v.until ? <small>{validOn(v) ? untilText(v) : 'expired'}</small> : null}
              <button type="button" aria-label={`Remove the ${visaName(v)}`} onClick={() => onChange(list.filter((x) => x !== v))}><IconClose size={12} /></button>
            </span>
          ))}
        </div>
      )}
      {zone ? (
        <div className="acc-visa-add">
          <span className="acc-chip big">{visaName({ zone })}<button type="button" aria-label="Pick another" onClick={() => setZone('')}><IconClose size={12} /></button></span>
          <label className="acc-visa-until"><span>Valid until</span><input className="field" type="month" min={thisMonth} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          <button type="button" className="btn small" onClick={add}><IconPlus />Add visa</button>
        </div>
      ) : (
        <>
          <div style={{ position: 'relative' }}>
            <input className="field" placeholder={list.length ? 'Another visa: Schengen, United States…' : 'A visa you hold: Schengen, United States…'} value={q} onChange={(e) => setQ(e.target.value)} />
            {found.length > 0 && (
              <div className="drop" role="listbox">{found.map((z) => <button type="button" key={z} role="option" aria-selected="false" onClick={() => { setZone(z); setQ(''); }}><b>{visaName({ zone: z })}</b>{z === 'Schengen' && <small> · 29 countries, Spain, France, Italy…</small>}</button>)}</div>
            )}
          </div>
          {!list.length && !q && (
            <div className="acc-visa-quick">{COMMON_ZONES.slice(0, 3).map((z) => <button type="button" key={z} className="chip" onClick={() => setZone(z)}>+ {z}</button>)}</div>
          )}
        </>
      )}
    </div>
  );
}

function Place({ value, placeholder, onPick, id }: { value: string; placeholder: string; onPick: (v: string) => void; id: string }) {
  return value
    ? <span className="acc-chip big">{value}<button type="button" aria-label={`Remove ${value}`} onClick={() => onPick('')}><IconClose size={12} /></button></span>
    : <PlaceSearch id={id} label={placeholder} placeholder={placeholder} onPick={(h) => onPick(h.name)} />;
}

function useFlash(): [string, (t: string) => void] {
  const [text, setText] = useState('');
  const timer = useRef<number>();
  return [text, (t: string) => { setText(t); clearTimeout(timer.current); timer.current = window.setTimeout(() => setText(''), 2600); }];
}

/** A row that opens into its card: for the settings used once in a while */
function Fold({ title, danger, children }: { title: string; danger?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <>{children}</>;
  return <button className={`card acc-fold${danger ? ' danger' : ''}`} onClick={() => setOpen(true)}><span>{title}</span><i className="acc-chev" aria-hidden="true">›</i></button>;
}

// ---------- profile ----------

function Profile() {
  const doc = useAccountDoc();
  const account = useAccount();
  const navigate = useNavigate();
  const p = doc.profile;
  const [name, setName] = useState(p.name);
  const [phone, setPhone] = useState(p.phone || '');
  const [city, setCity] = useState(p.city || '');
  const [mine, setMine] = useState<string[]>(p.nationalities || []);
  const [visas, setVisas] = useState<HeldVisa[]>(p.visas || []);
  const [saved, flash] = useFlash();
  const [picNote, setPicNote] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [again, setAgain] = useState('');
  const [passNote, passFlash] = useFlash();
  const [sure, setSure] = useState('');
  const [delNote, delFlash] = useFlash();
  const save = (patch: Partial<AccountDoc['profile']>) => saveAccount({ ...doc, profile: { ...doc.profile, ...patch } });
  return (
    <>
      <section className="acc-hero">
        <button className="acc-hero-pic" aria-label={p.picture ? 'Change picture' : 'Add picture'} onClick={() => upload.current?.click()}>
          {p.picture ? <img src={p.picture} alt="" /> : <span>{initials(p.name)}</span>}
        </button>
        <input ref={upload} type="file" accept="image/*" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 400 * 1024) { setPicNote('That picture is over 400 KB. Pick a smaller one.'); return; }
          const r = new FileReader();
          r.onload = () => { setPicNote(''); save({ picture: String(r.result) }); };
          r.readAsDataURL(f);
        }} />
        <div className="acc-hero-who">
          <h2>{p.name}</h2>
          <p>{[account.email, p.city].filter(Boolean).join(' · ')}</p>
          {(p.nationalities || []).length > 0 && <span className="row" style={{ gap: 4, marginTop: 6 }}>{p.nationalities!.map((c) => <Flag key={c} country={c} size={18} />)}</span>}
          {picNote && <p className="acc-error">{picNote}</p>}
          {p.picture && <button className="acc-link" onClick={() => save({ picture: null })}>Remove picture</button>}
        </div>
        <div className="acc-hero-stats">
          <button onClick={() => navigate('/account/travellers', { replace: true })}><b>{doc.travellers.length}</b><span>{doc.travellers.length === 1 ? 'traveller' : 'travellers'}</span></button>
          <button onClick={() => navigate('/account/loyalty', { replace: true })}><b>{doc.loyalty.length}</b><span>{doc.loyalty.length === 1 ? 'programme' : 'programmes'}</span></button>
          <button onClick={() => navigate('/account/loyalty', { replace: true })}><b>{doc.discounts.length}</b><span>{doc.discounts.length === 1 ? 'discount' : 'discounts'}</span></button>
        </div>
        <button className="btn ghost acc-out" onClick={() => { logOut(); navigate('/board'); }}>Log out</button>
      </section>

      <section className="card acc-card">
        <h3>Personal details</h3>
        <p className="small muted">Your passports and the visas you hold go into every visa check, so Detour knows where you can go.</p>
        <label className="acc-field"><span>Full name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="acc-field"><span>Email</span><input className="field" value={account.email || ''} readOnly /></label>
        <label className="acc-field"><span>Phone</span><input className="field" type="tel" placeholder="+34 600 000 000" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <div className="acc-field"><span>Home city</span><Place id="acc-city" value={city} placeholder="City or airport" onPick={setCity} /></div>
        <div className="acc-field"><span>Your passports</span><Passports list={mine} onChange={setMine} /></div>
        <div className="acc-field"><span>Visas you hold</span><Visas list={visas} onChange={setVisas} /></div>
        <div className="acc-actions"><span className="acc-ok">{saved}</span><button className="btn" onClick={async () => { await save({ name: name.trim() || p.name, phone: phone.trim(), city, nationalities: mine, visas }); flash('Changes saved'); }}>Save changes</button></div>
      </section>

      <FeedbackCard signedIn />

      <Fold title="Change password">
      <section className="card acc-card">
        <h3>Password</h3>
        <p className="small muted">Checked by the server and stored only as a hash.</p>
        <input className="field" type="password" placeholder="Current password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        <input className="field" type="password" placeholder="New password, at least 8 characters" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <input className="field" type="password" placeholder="Repeat the new password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        <div className="acc-actions"><span className="acc-ok">{passNote}</span><button className="btn ghost" onClick={async () => {
          if (next.length < 8) return passFlash('Use at least 8 characters');
          if (next !== again) return passFlash('The new passwords do not match');
          try { await apiPost('me/password', { current: cur, new: next }); setCur(''); setNext(''); setAgain(''); passFlash('Password updated. Other devices were signed out.'); }
          catch (e) { passFlash(e instanceof ApiError ? e.message : 'The password could not be changed.'); }
        }}>Update password</button></div>
      </section>
      </Fold>

      <Fold title="Delete account" danger>
      <section className="card acc-card">
        <h3>Delete account</h3>
        <p className="small muted">Removes your account, saved trips, travellers and discounts for good. This cannot be undone.</p>
        <input className="field" type="password" placeholder="Your password" value={sure} onChange={(e) => setSure(e.target.value)} />
        <div className="acc-actions"><span className="acc-error">{delNote}</span><button className="btn ghost danger" onClick={async () => {
          if (!sure) return delFlash('Type your password to confirm');
          try { await apiDelete('me', { password: sure }); await logOut(); navigate('/board'); }
          catch (e) { delFlash(e instanceof ApiError ? e.message : 'The account could not be deleted.'); }
        }}>Delete my account</button></div>
      </section>
      </Fold>
    </>
  );
}

// ---------- travellers ----------

function Travellers() {
  const doc = useAccountDoc();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const set = (travellers: AccountDoc['travellers']) => saveAccount({ ...doc, travellers });
  const shown = doc.travellers.map((t, i) => ({ t, i })).filter(({ t }) => !q.trim() || JSON.stringify(t).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <div className="between acc-head">
        <p className="small muted">The friends and family you travel with: their passports, visas and where they live, ready for a quick check.</p>
        <button className="btn" onClick={() => { setOpen(doc.travellers.length); set([...doc.travellers, { name: '', origin: null, nationalities: [] }]); }}><IconPlus />Add</button>
      </div>
      {doc.travellers.length > 1 && <label className="acc-search"><IconSearch /><input type="search" placeholder="Search travellers" value={q} onChange={(e) => setQ(e.target.value)} /></label>}
      {!doc.travellers.length && <button className="card acc-empty" onClick={() => set([{ name: '', origin: null, nationalities: [] }])}><b>No travellers yet</b><span>Add the people you usually travel with.</span></button>}
      <div className="acc-people">
        {shown.map(({ t, i }) => open === i || !t.name ? (
          <article key={i} className="card acc-person">
            <div className="acc-person-top">
              <span className="acc-avatar">{initials(t.name || '?')}</span>
              <input className="acc-person-name" placeholder="Their name" aria-label="Traveller name" value={t.name} autoFocus={!t.name}
                onChange={(e) => set(doc.travellers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <button className="back" aria-label={`Remove ${t.name || 'traveller'}`} onClick={() => { setOpen(null); set(doc.travellers.filter((_, j) => j !== i)); }}><IconClose /></button>
            </div>
            <div className="acc-field"><span>Passports</span><Passports list={t.nationalities} onChange={(l) => set(doc.travellers.map((x, j) => (j === i ? { ...x, nationalities: l } : x)))} /></div>
            <div className="acc-field"><span>Visas they hold</span><Visas list={t.visas || []} onChange={(l) => set(doc.travellers.map((x, j) => (j === i ? { ...x, visas: l } : x)))} /></div>
            <div className="acc-field"><span>Lives in</span><Place id={`acc-t-${i}`} value={t.origin || ''} placeholder="City or airport" onPick={(v) => set(doc.travellers.map((x, j) => (j === i ? { ...x, origin: v || null } : x)))} /></div>
            {t.name && <button className="btn ghost acc-done" onClick={() => setOpen(null)}>Done</button>}
          </article>
        ) : (
          <button key={i} className="card acc-mini" onClick={() => setOpen(i)} aria-label={`Edit ${t.name}`}>
            <span className="acc-avatar">{initials(t.name)}</span>
            <span className="acc-mini-txt"><b>{t.name}</b><small>{[t.origin ? `Lives in ${t.origin}` : 'Add where they live', ...(t.visas || []).filter((v) => validOn(v)).map(visaLine)].join(' · ')}</small></span>
            <span className="acc-flags">{t.nationalities.length ? t.nationalities.map((c) => <Flag key={c} country={c} size={22} />) : <small>No passport</small>}</span>
            <i className="acc-chev" aria-hidden="true">›</i>
          </button>
        ))}
        {q.trim() && !shown.length && <p className="small muted">No traveller matches that.</p>}
      </div>
      <VisaCheckCard />
    </>
  );
}

function VisaCheckCard() {
  const doc = useAccountDoc();
  const [dest, setDest] = useState<{ name: string; code: string } | null>(null);
  const people = useMemo(() => [{ name: `${doc.profile.name} (you)`, passports: doc.profile.nationalities || [], visas: doc.profile.visas || [] },
    ...doc.travellers.map((t) => ({ name: t.name || 'Unnamed traveller', passports: t.nationalities, visas: t.visas || [] }))], [doc]);
  const [rows, setRows] = useState<Record<string, VisaCheck | null | 'none'>>({});
  useEffect(() => {
    if (!dest) return;
    let live = true;
    setRows({});
    const rank = { free: 0, electronic: 1, visa: 2, banned: 3 };
    people.forEach((p, i) => {
      // A valid visa for the place (a Schengen visa, for Spain) is all they need
      const held = heldVisaFor(p.visas, dest.code);
      if (held) { setRows((r) => ({ ...r, [i]: { label: `Has a ${visaLine(held)}`, group: 'free', held: true } as VisaCheck })); return; }
      const codes = p.passports.map(codeOf).filter((c): c is string => !!c);
      if (!codes.length) { setRows((r) => ({ ...r, [i]: 'none' })); return; }
      Promise.all(codes.map((c) => visaFor(c, dest.code).catch(() => null))).then((got) => {
        const best = got.filter((x): x is VisaCheck => !!x).sort((a, b) => rank[a.group] - rank[b.group])[0] || null;
        if (live) setRows((r) => ({ ...r, [i]: best }));
      });
    });
    return () => { live = false; };
  }, [dest, people]);
  return (
    <section className="card acc-card">
      <h3>Quick visa check</h3>
      <p className="small muted">Who can go where, you included, counting the visas each of you holds. Add your own passports and visas on your profile.</p>
      {dest ? <span className="acc-chip big">{dest.name}<button type="button" aria-label="Change" onClick={() => setDest(null)}><IconClose size={12} /></button></span>
        : <PlaceSearch id="acc-visa" label="Where to?" placeholder="Where to? A city or country" onPick={(h) => h.country_code && setDest({ name: h.name, code: h.country_code })} />}
      {!dest ? <p className="small muted" style={{ marginTop: 10 }}>Pick a destination to see who needs a visa.</p> : (
        <div className="acc-visa">
          {people.map((p, i) => {
            const r = rows[i];
            return (
              <div key={i} className="acc-visa-row">
                <span className="acc-avatar small">{initials(p.name)}</span>
                <span className="acc-visa-who"><b>{p.name}</b><small>{r === 'none' ? 'Add a passport to check' : r === undefined ? 'Checking…' : r ? `${r.label}${r.days ? ` · up to ${r.days} days` : ''}` : 'No visa data for this passport'}</small></span>
                <span className="row" style={{ gap: 3 }}>{p.passports.map((c) => <Flag key={c} country={c} size={16} />)}</span>
                <span className={`acc-pill is-${r && r !== 'none' ? r.group : 'none'}`}>{r && r !== 'none' ? ((r as VisaCheck & { held?: boolean }).held ? 'Visa held' : VISA_TEXT[r.group]) : 'Unknown'}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------- loyalty and discounts ----------

function LoyaltyPage() {
  const doc = useAccountDoc();
  const [open, setOpen] = useState<'' | 'programme' | 'discount'>('');
  const save = (patch: Partial<AccountDoc>) => saveAccount({ ...doc, ...patch });
  // How it adds up: a €500 ticket with the best discount and the miles taken off
  const homeCountry = doc.profile.city || ANYWHERE;
  const firstDiscount = doc.discounts.find((d) => d.kind === 'airline' && d.airline !== ANY_AIRLINE);
  const firstMiles = doc.loyalty.find((l) => l.kind === 'airline');
  const carrier = firstDiscount?.airline || firstMiles?.programme || 'Emirates';
  const best = doc.discounts.filter((d) => d.kind === 'airline' && (d.airline === ANY_AIRLINE || d.airline === carrier))
    .map((d) => ({ d, saving: Math.min(500, d.percent ? (500 * d.percent) / 100 : d.fixed || 0) })).sort((a, b) => b.saving - a.saving)[0];
  const after = 500 - (best?.saving || 0);
  const miles = doc.loyalty.filter((l) => l.kind === 'airline' && l.programme === carrier).reduce((s, l) => s + (l.balance || 0), 0);
  const value = Math.min(miles * MILE_VALUE.airline, after);
  return (
    <>
      <p className="small muted acc-head">Your miles, points and discounts come off the prices Detour shows you.</p>
      <section className="card acc-card">
        <h3>Loyalty programmes</h3>
        <p className="small muted">Miles pay part of a fare and points part of a stay, as far as they reach. Tap a balance to update it.</p>
        <div className="acc-members">
          {doc.loyalty.map((l, i) => (
            <article key={i} className={`acc-member is-${l.kind}`}>
              <div className="between"><small>{l.kind === 'hotel' ? 'Hotel points' : 'Airline miles'}</small><button aria-label={`Remove ${l.programme}`} onClick={() => save({ loyalty: doc.loyalty.filter((_, j) => j !== i) })}><IconClose size={13} /></button></div>
              <b>{l.programme}</b>
              <label className="acc-balance"><input type="number" min={0} step={100} value={l.balance} aria-label={`${l.programme} balance`}
                onChange={(e) => save({ loyalty: doc.loyalty.map((x, j) => (j === i ? { ...x, balance: Math.max(0, Number(e.target.value) || 0) } : x)) })} /><span>{l.kind === 'hotel' ? 'points' : 'miles'}</span></label>
              <div className="between"><small>{l.number ? `•••• ${String(l.number).slice(-4)}` : 'No member number'}</small><small>worth ≈ {euros(l.balance * MILE_VALUE[l.kind])}</small></div>
            </article>
          ))}
          {open !== 'programme' && <button className="acc-add-tile" onClick={() => setOpen('programme')}><i>+</i><b>Add a programme</b><span>Airline miles or hotel points</span></button>}
        </div>
        {open === 'programme' && <ProgrammeForm onDone={(l) => { if (l) save({ loyalty: [...doc.loyalty, l] }); setOpen(''); }} />}
      </section>
      <section className="card acc-card">
        <h3>Discounts</h3>
        <p className="small muted">For one airline, any airline or hotels, anywhere or in one country. When two fit, the bigger one is used.</p>
        <div className="acc-coupons">
          {doc.discounts.map((d, i) => (
            <article key={i} className={`acc-coupon is-${d.kind}`}>
              <div className="acc-coupon-stub"><b>{d.percent ? `${d.percent}%` : euros(d.fixed || 0)}</b><span>off</span></div>
              <div className="acc-coupon-body">
                <b>{d.kind === 'hotel' ? 'Hotels' : d.airline}</b>
                <span>{d.where && d.where !== ANYWHERE ? `${d.kind === 'hotel' ? 'Stays in' : 'Flights from'} ${d.where}` : `${d.kind === 'hotel' ? 'Stays' : 'Flights'} anywhere`}</span>
                {d.note && <small>{d.note}</small>}
              </div>
              <button aria-label="Remove discount" onClick={() => save({ discounts: doc.discounts.filter((_, j) => j !== i) })}><IconClose size={13} /></button>
            </article>
          ))}
          {open !== 'discount' && <button className="acc-add-tile" onClick={() => setOpen('discount')}><i>+</i><b>Add a discount</b><span>For an airline or hotels</span></button>}
        </div>
        {open === 'discount' && <DiscountForm onDone={(d) => { if (d) save({ discounts: [...doc.discounts, d] }); setOpen(''); }} />}
      </section>
      <section className="card acc-card">
        <h3>How it adds up</h3>
        <p className="small muted">A {euros(500)} {carrier} ticket{homeCountry !== ANYWHERE ? ` from ${homeCountry}` : ''}</p>
        <div className="acc-sum">
          <div><span>Ticket</span><b>{euros(500)}</b></div>
          <div className="off"><span>{best ? `Discount, ${best.d.percent ? `${best.d.percent}%` : 'fixed'}` : 'No discount fits'}</span><b>{best ? `− ${euros(best.saving)}` : '—'}</b></div>
          <div className="off"><span>{value ? `${Math.ceil(value / MILE_VALUE.airline).toLocaleString('en-GB')} ${carrier} miles` : `No ${carrier} miles`}</span><b>{value ? `− ${euros(value)}` : '—'}</b></div>
          <div className="total"><span>You pay</span><b>{euros(Math.max(0, after - value))}</b></div>
        </div>
      </section>
    </>
  );
}

function Seg<V extends string>({ options, value, onChange }: { options: [V, string][]; value: V; onChange: (v: V) => void }) {
  return <div className="seg" role="group">{options.map(([v, t]) => <button type="button" key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{t}</button>)}</div>;
}

function ProgrammeForm({ onDone }: { onDone: (l: AccountDoc['loyalty'][number] | null) => void }) {
  const [kind, setKind] = useState<'airline' | 'hotel'>('airline');
  const [programme, setProgramme] = useState(AIRLINES[0]);
  const [number, setNumber] = useState('');
  const [balance, setBalance] = useState('');
  return (
    <div className="acc-form">
      <h4>New programme</h4>
      <Seg options={[['airline', 'Airline miles'], ['hotel', 'Hotel points']]} value={kind} onChange={(k) => { setKind(k); setProgramme((k === 'hotel' ? HOTELS : AIRLINES)[0]); }} />
      <label className="acc-field"><span>Programme</span><select className="field" value={programme} onChange={(e) => setProgramme(e.target.value)}>{(kind === 'hotel' ? HOTELS : AIRLINES).map((n) => <option key={n}>{n}</option>)}</select></label>
      <label className="acc-field"><span>Member number</span><input className="field" placeholder="Optional" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
      <label className="acc-field"><span>{kind === 'hotel' ? 'Points' : 'Miles'}</span><input className="field" type="number" min={0} placeholder="e.g. 25000" value={balance} onChange={(e) => setBalance(e.target.value)} /></label>
      <div className="acc-actions"><button className="btn ghost" onClick={() => onDone(null)}>Cancel</button><button className="btn" onClick={() => onDone({ kind, programme, number: number.trim(), balance: Math.max(0, Number(balance) || 0) })}>Add programme</button></div>
    </div>
  );
}

function DiscountForm({ onDone }: { onDone: (d: Discount | null) => void }) {
  const [scope, setScope] = useState<'one' | 'any' | 'hotel'>('one');
  const [basis, setBasis] = useState<'percent' | 'fixed'>('percent');
  const [airline, setAirline] = useState(AIRLINES[0]);
  const [amount, setAmount] = useState('');
  const [where, setWhere] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="acc-form">
      <h4>New discount</h4>
      <Seg options={[['one', 'One airline'], ['any', 'Any airline'], ['hotel', 'Hotels']]} value={scope} onChange={setScope} />
      <Seg options={[['percent', '% off'], ['fixed', '€ off']]} value={basis} onChange={setBasis} />
      {scope === 'one' && <label className="acc-field"><span>Airline</span><select className="field" value={airline} onChange={(e) => setAirline(e.target.value)}>{AIRLINES.map((n) => <option key={n}>{n}</option>)}</select></label>}
      <label className="acc-field"><span>{basis === 'percent' ? 'Percent off' : 'Amount off, in euros'}</span><input className="field" type="number" min={0} placeholder="15" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <div className="acc-field"><span>{scope === 'hotel' ? 'Where you stay' : 'Where you fly from'}</span><Place id="acc-where" value={where} placeholder="Anywhere" onPick={setWhere} /></div>
      <label className="acc-field"><span>Note</span><input className="field" placeholder="e.g. student offer" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {error && <p className="acc-error">{error}</p>}
      <div className="acc-actions"><button className="btn ghost" onClick={() => onDone(null)}>Cancel</button><button className="btn" onClick={() => {
        const v = Number(amount);
        if (!(v > 0)) return setError('Add how much the discount takes off.');
        if (basis === 'percent' && v > 100) return setError('A percentage cannot be over 100.');
        const kind = scope === 'hotel' ? 'hotel' : 'airline';
        onDone({ kind, airline: kind === 'hotel' ? null : scope === 'any' ? ANY_AIRLINE : airline, percent: basis === 'percent' ? v : null, fixed: basis === 'fixed' ? v : null, where: where || ANYWHERE, note: note.trim() });
      }}>Add discount</button></div>
    </div>
  );
}

// ---------- where I've been ----------

const VISITED_FILL = { been: '#1c2630', avoid: '#d9897a', fresh: '#6f93a8' };
const PREFS: { key: Visit['pref']; text: string }[] = [
  { key: 'avoid', text: 'I do not want to visit again' }, { key: 'again', text: 'I want to visit again' }, { key: 'new', text: 'I would only visit some provinces' },
];
let regions: Promise<Record<string, string[]>> | null = null;
const loadRegions = () => (regions ||= fetch('/data/subdivisions.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<Record<string, string[]>>);

function Visited() {
  const doc = useAccountDoc();
  const [shapes, setShapes] = useState<{ iso3: string; name: string; key: string }[]>([]);
  const [picked, setPicked] = useState<string | null>(null);      // ISO3, as the first app keeps it
  const [areas, setAreas] = useState<string[] | null>(null);
  useEffect(() => { loadOutlines().then((d) => setShapes(d.features.filter((f) => f.id && f.id !== 'ATA' && !/^-99|CS-/.test(String(f.id))).map((f) => ({ iso3: String(f.id), name: f.properties.name, key: f.properties.key || f.properties.name })).sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {}); }, []);
  const byKey = useMemo(() => new Map(shapes.map((s) => [s.key, s])), [shapes]);
  const byIso = useMemo(() => new Map(shapes.map((s) => [s.iso3, s])), [shapes]);
  const entry = (id: string): Visit => doc.visited[id] || { been: false, pref: null, areas: [] };
  const change = (id: string, patch: Partial<Visit>) => {
    const next = { ...entry(id), ...patch };
    const visited = { ...doc.visited };
    if (!next.been && !next.pref && !next.areas.length) delete visited[id]; else visited[id] = next;
    saveAccount({ ...doc, visited });
  };
  const paint = useMemo(() => {
    const out: Record<string, string> = {};
    Object.entries(doc.visited).forEach(([id, v]) => {
      const s = byIso.get(id);
      if (!s) return;
      out[s.key] = v.pref === 'avoid' ? VISITED_FILL.avoid : v.pref === 'new' ? VISITED_FILL.fresh : v.been ? VISITED_FILL.been : '';
      if (!out[s.key]) delete out[s.key];
    });
    return out;
  }, [doc.visited, byIso]);
  const count = Object.values(doc.visited).filter((v) => v.been).length;
  const p = picked ? entry(picked) : null;
  useEffect(() => {
    setAreas(null);
    if (picked && p?.pref === 'new') loadRegions().then((all) => setAreas(all[picked] || []));
  }, [picked, p?.pref]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = picked ? byIso.get(picked)?.name || picked : '';
  return (
    <>
      <p className="small muted acc-head">Mark the countries you know, so Detour can suggest places that are new to you. <b>{count} {count === 1 ? 'country' : 'countries'}</b></p>
      <div className="vis-map">
        <TripMap center={{ lat: 25, lon: 12 }} pins={[]} frame="center" maxZoom={0.4} height={320} gestures="full" countries={paint} outlined={picked ? byIso.get(picked)?.key : undefined}
          onPick={(x) => { if (x.kind !== 'country') return; const s = byKey.get(x.name); if (s) setPicked(picked === s.iso3 ? null : s.iso3); }} />
        <select className="vis-find" aria-label="Find a country" value={picked || ''} onChange={(e) => setPicked(e.target.value || null)}>
          <option value="">Find a country</option>
          {shapes.map((s) => <option key={s.iso3} value={s.iso3}>{s.name}</option>)}
        </select>
      </div>
      <div className="vis-legend">{[['been', 'Been'], ['fresh', 'Only new areas'], ['avoid', 'Not again']].map(([k, t]) => <span key={k}><i style={{ background: VISITED_FILL[k as keyof typeof VISITED_FILL] }} />{t}</span>)}</div>
      <section className="card acc-card">
        {!picked || !p ? <p className="small muted">Tap a country on the map to mark it.</p> : (
          <>
            <h3>{name}</h3>
            <button className="card between vis-switch" role="switch" aria-checked={p.been} onClick={() => change(picked, p.been ? { been: false, pref: null, areas: [] } : { been: true })}>
              I have visited<span className="switch" style={{ background: p.been ? 'var(--accent)' : '#d4d2ca', ['--knob' as string]: p.been ? '21px' : '3px' }} />
            </button>
            {p.been && (
              <div className="vis-choices" role="radiogroup" aria-label={`Going back to ${name}`}>
                {PREFS.map((o) => <button key={o.key} role="radio" aria-checked={p.pref === o.key} onClick={() => change(picked, { pref: o.key, been: true, areas: o.key === 'new' ? p.areas : [] })}><i />{o.text}</button>)}
              </div>
            )}
            {p.pref === 'new' && (areas == null ? <p className="small muted">Loading the regions…</p> : !areas.length ? <p className="small muted">This country has no regions to tick off.</p> : (
              <>
                <p className="small muted" style={{ margin: '12px 0 8px' }}>Tick the areas you have already visited</p>
                <div className="vis-chips">{areas.map((a) => <button key={a} aria-pressed={p.areas.includes(a)} onClick={() => change(picked, { areas: p.areas.includes(a) ? p.areas.filter((x) => x !== a) : [...p.areas, a] })}>{a}</button>)}</div>
              </>
            ))}
          </>
        )}
      </section>
    </>
  );
}
