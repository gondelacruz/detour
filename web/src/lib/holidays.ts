import { useEffect, useState } from 'react';
import { holidaysFor } from './api';
import { Holiday } from './calendar';
import { addDays } from './dates';

/** The public holidays of a country, one entry per day (a holiday can last several). Empty while loading or when unknown. */
export function useHolidays(country: string | undefined, ready: boolean): { list: Holiday[]; country: string } {
  const [state, setState] = useState<{ list: Holiday[]; country: string }>({ list: [], country: '' });
  useEffect(() => {
    if (!country || !ready) return;
    let live = true;
    holidaysFor(country).then((data) => {
      if (!live) return;
      const list: Holiday[] = [];
      data.holidays.forEach((h) => { for (let d = h.start; d <= h.end; d = addDays(d, 1)) list.push({ date: d, name: h.name }); });
      setState({ list, country: data.country });
    }).catch(() => { /* no holidays known: weekends still show */ });
    return () => { live = false; };
  }, [country, ready]);
  return state;
}
