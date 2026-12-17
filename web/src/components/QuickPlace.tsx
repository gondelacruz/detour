import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CityFlights } from './CityFlights';
import { DayPlan } from './ExploreTrip';
import { IconClose, IconExpand } from './Icons';
import { Picture } from './Picture';
import { dayCost, PlaceBudget, placeTrip } from './PlaceBits';
import { usePlaceData, usePlacePrice } from './PlaceOverview';
import { PlacePrice } from '../lib/api';
import { euros, LEN, useRoamGroup } from '../lib/roamState';

// A destination tapped on Roam's map or list: a sheet that comes up almost to the top, its picture, and four tabs. Overview sums up
// the other three; Flights is each person's flights there, with "See flight prices" to search it on Roam; Budget adds a stay up;
// Itinerary is a sample few days. The arrow on the picture opens its full page.

type Tab = 'overview' | 'flights' | 'budget' | 'itinerary';
const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'flights', label: 'Flights' }, { id: 'budget', label: 'Budget' }, { id: 'itinerary', label: 'Itinerary' }];

export function QuickPlace({ name, country, known, onClose, onFull, onSeeFlights }: {
  name: string; country?: string; known?: PlacePrice; onClose: () => void; onFull: () => void; onSeeFlights: () => void;
}) {
  const { people, flying, timing, month, group, me } = useRoamGroup();
  const data = usePlaceData({ name, kind: 'city', country }, month);
  const city = data.city;
  const where = city?.country || country || '';
  const price = usePlacePrice(name, { people: group, ...timing }, known);
  const nights = timing.nights || LEN.short.nights + 1;
  const highlights = city?.highlights || [];
  const trip = useMemo(() => placeTrip({ name, kind: 'city', nights, country: where, city, land: null, highlights, cityNames: [] }),
    [name, nights, where, city, highlights.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<Tab>('overview');
  const day = dayCost(city?.costs);
  const each = day != null || price ? (day || 0) * nights + (price?.each || 0) : null;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  const see = <button className="btn big qp-see" onClick={onSeeFlights}>See flight prices</button>;
  return createPortal(
    <div className="qp-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="qp" role="dialog" aria-label={name}>
        <div className="qp-hero">
          <Picture name={name} country={where} alt="" />
          <button className="round qp-x" aria-label="Close" onClick={onClose}><IconClose /></button>
          <button className="round qp-full" aria-label={`All about ${name}`} onClick={onFull}><IconExpand /></button>
          <div className="qp-title"><h2>{name}</h2><p>{[where, price ? `flights from ${euros(price.each)} each` : ''].filter(Boolean).join(' · ')}</p></div>
        </div>
        <nav className="chips qp-tabs" aria-label={name}>
          {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
        </nav>
        <div className="qp-body scroll">
          {tab === 'overview' && (
            <>
              <div className="qp-sum">
                <button onClick={() => setTab('flights')}>
                  <small>Flights</small><b>{price ? `${euros(price.each)} each` : flying.length ? 'Checking…' : 'Add where you fly from'}</b>
                  <span>{price?.people && price.people.length > 1 ? price.people.map((p) => `${p.name} ${euros(p.eur)}`).join(' · ') : `Round trip${me.from ? ` from ${me.from}` : ''}`}</span>
                  <i className="acc-chev" aria-hidden="true">›</i>
                </button>
                <button onClick={() => setTab('budget')}>
                  <small>Budget</small><b>{each != null ? `About ${euros(each)} each` : '—'}</b>
                  <span>{nights} nights: flights{day != null ? `, and ${euros(day)} a day to stay, eat and get around` : ''}</span>
                  <i className="acc-chev" aria-hidden="true">›</i>
                </button>
                <button onClick={() => setTab('itinerary')}>
                  <small>Itinerary</small><b>{trip.days} days in {name}</b>
                  <span>{highlights.length ? highlights.slice(0, 3).join(' · ') : 'A sample plan, day by day'}</span>
                  <i className="acc-chev" aria-hidden="true">›</i>
                </button>
              </div>
              {(city?.climate?.best_months?.length || city?.safety) && (
                <p className="qp-facts">{[city?.climate?.best_months?.length ? `Best in ${city.climate.best_months.slice(0, 4).join(', ')}` : '', city?.safety ? city.safety.label : ''].filter(Boolean).join(' · ')}</p>
              )}
              {see}
            </>
          )}
          {tab === 'flights' && <>{see}<CityFlights city={name} /></>}
          {tab === 'budget' && <PlaceBudget price={price} costs={city?.costs} nights={nights} people={people.length} flying={flying.length} />}
          {tab === 'itinerary' && <><p className="small muted" style={{ margin: '0 0 12px' }}>A sample {trip.days} days in {name}, written by Detour's AI.</p><DayPlan trip={trip} home={me.from} /></>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
