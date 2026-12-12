import { useState } from 'react';
import { findCountries } from '../lib/countries';
import { Person, uid } from '../lib/trips';
import { IconClose } from './Icons';
import { PlaceSearch } from './PlaceSearch';

/** Someone going on the trip: their name, the city they fly from (for prices) and their passports (for visas). */
export function PersonForm({ person, onSave, onCancel, nameLocked }: {
  person?: Person; onSave: (p: Person) => void; onCancel: () => void; nameLocked?: boolean;
}) {
  const [name, setName] = useState(person?.name || '');
  const [from, setFrom] = useState(person?.from || '');
  const [passports, setPassports] = useState<string[]>(person?.passports || []);
  const [q, setQ] = useState('');
  const found = findCountries(q).filter((c) => !passports.includes(c.name));
  const key = person?.id || 'new';
  return (
    <form className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={(e) => {
      e.preventDefault();
      if (!name.trim()) return;
      onSave({ ...(person || { id: uid() }), name: name.trim(), from: from || undefined, passports });
    }}>
      {!nameLocked && (
        <>
          <label className="lbl" style={{ margin: 0 }} htmlFor={`pf-name-${key}`}>Name</label>
          <input id={`pf-name-${key}`} className="field" style={{ padding: '11px 13px', fontSize: 15 }} value={name} autoFocus={!person} onChange={(e) => setName(e.target.value)} placeholder="Their name" />
        </>
      )}
      <span className="lbl" style={{ margin: 0 }}>Flying from</span>
      {from ? (
        <span className="pill" style={{ background: 'var(--green-soft)', color: 'var(--green-dark)', alignSelf: 'flex-start', padding: '8px 12px', fontSize: 13 }}>
          {from}<button type="button" className="btn ghost" style={{ padding: 0 }} aria-label={`Remove ${from}`} onClick={() => setFrom('')}><IconClose size={13} /></button>
        </span>
      ) : <PlaceSearch id={`pf-from-${key}`} label="Flying from" placeholder="Their home city" kind="city" onPick={(h) => setFrom(h.name)} />}
      <span className="lbl" style={{ margin: 0 }}>Passports <span className="muted" style={{ fontWeight: 400 }}>· for visas</span></span>
      {passports.length > 0 && (
        <span className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {passports.map((c) => (
            <span key={c} className="pill" style={{ background: '#eef0fb', color: '#3a4790', padding: '8px 12px', fontSize: 13 }}>
              {c}<button type="button" className="btn ghost" style={{ padding: 0 }} aria-label={`Remove ${c} passport`} onClick={() => setPassports(passports.filter((x) => x !== c))}><IconClose size={13} /></button>
            </span>
          ))}
        </span>
      )}
      <div style={{ position: 'relative' }}>
        <label htmlFor={`pf-pass-${key}`} className="sr">Add a passport</label>
        <input id={`pf-pass-${key}`} className="field" style={{ padding: '11px 13px', fontSize: 15 }} placeholder={passports.length ? 'Another passport' : 'Country of their passport'} value={q} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
        {q.trim() && found.length > 0 && (
          <div className="drop" role="listbox" aria-label="Passports">
            {found.map((c) => <button type="button" key={c.code} role="option" aria-selected="false" onClick={() => { setPassports([...passports, c.name]); setQ(''); }}><b>{c.name}</b></button>)}
          </div>
        )}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn green" disabled={!name.trim()}>{person ? 'Save' : 'Add'}</button>
      </div>
    </form>
  );
}

export const personLine = (p: Person) =>
  [p.from ? `From ${p.from}` : '', p.passports?.length ? `${p.passports.join(', ')} passport${p.passports.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
