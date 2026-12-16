import { useMemo, useState } from 'react';
import { addDays, daysBetween, MONTHS_SHORT, rangeText, shortDate, todayIso } from '../lib/dates';
import { dayName, Len, LEN, LongWeekend, monthKey, nextFriday, Way, WAY_TEXT, waysOf, When, withWays } from '../lib/roamState';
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
  const picked = when.kind !== 'dates' && 'months' in when ? when.months || [] : [];
  const ways = waysOf(when);
  const flip = (x: Way) => onWhen(withWays(when, ways.includes(x) ? ways.filter((y) => y !== x) : [...ways, x]));
  // A weekend or holiday picked keeps the other ways chosen
  const also = (first: Way) => ways.filter((y) => y !== first);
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
  // Weekends are Friday to Sunday and a holiday its own long weekend: how long only counts for the rest
  const len = when.kind !== 'dates' && (when.kind === 'any' || ways.includes('nights')) ? ('len' in when ? when.len : undefined) || 'any' : null;
  const flipMonth = (k: string) => {
    const next = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
    if (when.kind !== 'dates') onWhen({ ...when, months: next } as When);
  };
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
          <p className="roam-small" style={{ marginTop: 14 }}>How do you want to go? Pick as many as you like</p>
          <div className="roam-opts" style={{ marginTop: 0 }}>
            <button aria-pressed={!ways.length} onClick={() => onWhen(withWays(when, []))}>Any dates</button>
            {(Object.keys(WAY_TEXT) as Way[]).map((x) => <button key={x} aria-pressed={ways.includes(x)} onClick={() => flip(x)}>{WAY_TEXT[x]}</button>)}
          </div>
          {ways.includes('nights') && <p className="roam-small">Weekday evenings: flights that leave after 6 pm, Monday to Friday, so you can go after work.</p>}

          {ways.includes('weekends') && (
            <>
              <p className="roam-small">Any weekend, or pick one{weekends.some((x) => x.long) ? ' (long ones are marked)' : ''}</p>
              <div className="roam-months roam-wknd">
                <button aria-pressed={when.kind !== 'weekends' || !when.start} onClick={() => onWhen(withWays(when, ways))}><b>Any</b><small>weekend</small></button>
                {weekends.map((x) => (
                  <button key={x.start} aria-pressed={when.kind === 'weekends' && when.start === x.start} className={x.long ? 'long' : ''} onClick={() => onWhen({ kind: 'weekends', start: x.start, months: picked, also: also('weekends') })}>
                    <b>{shortDate(x.start)}</b><small>{x.long ? 'long weekend' : `to ${shortDate(x.end)}`}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          {ways.includes('holidays') && (
            <>
              <p className="roam-small">{holidays.length ? 'Public holidays where you live, with the weekend they touch' : 'Add your home city to see your public holidays.'}</p>
              <div className="roam-hols">
                {holidays.length > 0 && <button aria-pressed={when.kind !== 'holidays' || !when.start} onClick={() => onWhen(withWays(when, ways))}><b>The next one</b><small>{rangeText(holidays[0].start, holidays[0].end)}</small></button>}
                {holidays.map((h) => (
                  <button key={h.start} aria-pressed={when.kind === 'holidays' && when.start === h.start} onClick={() => onWhen({ kind: 'holidays', start: h.start, end: h.end, name: h.name, months: picked, also: also('holidays') })}>
                    <b>{h.name}</b><small>{h.start === h.end ? `${dayName(h.start)} ${shortDate(h.start)} · one day` : `${rangeText(h.start, h.end)} · ${daysBetween(h.start, h.end) + 1} days`}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          {(ways.length !== 1 || ways[0] !== 'holidays') && (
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
                  <button key={l} aria-pressed={len === l} onClick={() => when.kind !== 'dates' && onWhen({ ...when, len: l } as When)}>{LEN[l].text}</button>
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
