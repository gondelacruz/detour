import { useMemo, useState } from 'react';
import { addDays, daysBetween, MONTHS_SHORT, rangeText, shortDate, todayIso } from '../lib/dates';
import { dayName, Len, LEN, LongWeekend, monthKey, nextFriday, When } from '../lib/roamState';
import { PickDates } from '../screens/AddTrip';

// When, for Roam and a city's page: two tabs. Specific dates (the default) is the calendar. Flexible is the rest: any dates,
// weekends only, public holidays with the weekend they touch, or leaving on a weekday evening (after work); then the months it
// could be in (as many as you like) and how long.

export function WhenPicker({ when, onWhen, holidays, onDone }: {
  when: When; onWhen: (w: When) => void; holidays: LongWeekend[]; onDone?: () => void;
}) {
  const [tab, setTab] = useState<'specific' | 'flexible'>(when.kind === 'dates' || (when.kind === 'any' && !when.months?.length && !when.len) ? 'specific' : 'flexible');
  const [range, setRange] = useState(when.kind === 'dates' ? { start: when.start, end: when.end } : { start: '', end: '' });
  const [flexible, setFlexible] = useState(false);
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth() + i, 1); return { key: monthKey(d.getFullYear(), d.getMonth() + 1), month: d.getMonth() + 1, year: d.getFullYear() }; });
  }, []);
  const picked = when.kind === 'any' || when.kind === 'weekends' || when.kind === 'nights' ? when.months || [] : [];
  const weekends = useMemo(() => {
    let first = nextFriday(addDays(todayIso(), 1));
    if (picked.length) {
      const start = `${[...picked].sort()[0]}-01`;
      if (start > first) first = nextFriday(start);
    }
    return Array.from({ length: 10 }, (_, i) => {
      const start = addDays(first, i * 7), end = addDays(start, 2);
      const h = holidays.find((x) => x.start <= addDays(end, 1) && x.end >= start);
      return { start, end: h && h.end > end ? h.end : end, long: !!h };
    }).filter((w) => !picked.length || picked.includes(w.start.slice(0, 7)));
  }, [holidays, picked.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const len = when.kind === 'any' || when.kind === 'nights' ? when.len || 'any' : null;
  const flipMonth = (k: string) => {
    const next = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
    if (when.kind === 'any' || when.kind === 'nights') onWhen({ ...when, months: next });
    else if (when.kind === 'weekends') onWhen({ kind: 'weekends', months: next });
    else onWhen({ kind: 'any', months: next });
  };
  const flexKind = when.kind === 'dates' ? null : when.kind;
  return (
    <div className="when">
      <div className="seg when-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'specific'} aria-pressed={tab === 'specific'} onClick={() => setTab('specific')}>Specific dates</button>
        <button role="tab" aria-selected={tab === 'flexible'} aria-pressed={tab === 'flexible'} onClick={() => { setTab('flexible'); if (when.kind === 'dates') onWhen({ kind: 'any' }); }}>Flexible</button>
      </div>

      {tab === 'specific' ? (
        <PickDates bare range={range} setRange={setRange} flexible={flexible} setFlexible={setFlexible} nextLabel="Use these dates"
          onNext={() => { onWhen({ kind: 'dates', start: range.start, end: range.end }); onDone?.(); }} />
      ) : (
        <>
          <div className="roam-opts">
            <button aria-pressed={flexKind === 'any'} onClick={() => onWhen({ kind: 'any', len: len || undefined, months: picked })}>Any dates</button>
            <button aria-pressed={flexKind === 'weekends'} onClick={() => onWhen({ kind: 'weekends', months: picked })}>Weekends only</button>
            <button aria-pressed={flexKind === 'holidays'} onClick={() => onWhen({ kind: 'holidays' })}>Holidays and long weekends</button>
            <button aria-pressed={flexKind === 'nights'} onClick={() => onWhen({ kind: 'nights', len: len || undefined, months: picked })}>Leave on a weekday evening</button>
          </div>
          {when.kind === 'nights' && <p className="roam-small">Flights that leave after 6 pm, Monday to Friday, so you can go after work.</p>}

          {when.kind === 'weekends' && (
            <>
              <p className="roam-small">Any weekend, or pick one{weekends.some((x) => x.long) ? ' (long ones are marked)' : ''}</p>
              <div className="roam-months roam-wknd">
                <button aria-pressed={!when.start} onClick={() => onWhen({ kind: 'weekends', months: picked })}><b>Any</b><small>weekend</small></button>
                {weekends.map((x) => (
                  <button key={x.start} aria-pressed={when.start === x.start} className={x.long ? 'long' : ''} onClick={() => onWhen({ kind: 'weekends', start: x.start, months: picked })}>
                    <b>{shortDate(x.start)}</b><small>{x.long ? 'long weekend' : `to ${shortDate(x.end)}`}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          {when.kind === 'holidays' && (
            <>
              <p className="roam-small">{holidays.length ? 'Public holidays where you live, with the weekend they touch' : 'Add your home city to see your public holidays.'}</p>
              <div className="roam-hols">
                {holidays.length > 0 && <button aria-pressed={!when.start} onClick={() => onWhen({ kind: 'holidays' })}><b>The next one</b><small>{rangeText(holidays[0].start, holidays[0].end)}</small></button>}
                {holidays.map((h) => (
                  <button key={h.start} aria-pressed={when.start === h.start} onClick={() => onWhen({ kind: 'holidays', start: h.start, end: h.end, name: h.name })}>
                    <b>{h.name}</b><small>{h.start === h.end ? `${dayName(h.start)} ${shortDate(h.start)} · one day` : `${rangeText(h.start, h.end)} · ${daysBetween(h.start, h.end) + 1} days`}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          {when.kind !== 'holidays' && (
            <>
              <p className="roam-small">Which months? Pick as many as you like{picked.length ? '' : ', or none for any'}</p>
              <div className="roam-months">
                {months.map((m) => (
                  <button key={m.key} aria-pressed={picked.includes(m.key)} onClick={() => flipMonth(m.key)}><b>{MONTHS_SHORT[m.month - 1]}</b><small>{m.year}</small></button>
                ))}
              </div>
            </>
          )}

          {len && (
            <>
              <p className="roam-small">How long</p>
              <div className="roam-opts" style={{ marginTop: 0 }}>
                {(Object.keys(LEN) as Len[]).map((l) => (
                  <button key={l} aria-pressed={len === l} onClick={() => onWhen(when.kind === 'nights' ? { ...when, len: l } : { kind: 'any', len: l, months: picked })}>{LEN[l].text}</button>
                ))}
              </div>
            </>
          )}
          {onDone && <button className="btn big" style={{ marginTop: 16 }} onClick={onDone}>Done</button>}
        </>
      )}
    </div>
  );
}
