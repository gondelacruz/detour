import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import { IconBack } from '../components/Icons';
import { useToast } from '../components/Toast';
import { deleteTrip, Trip, useTrip } from '../lib/trips';

export const TRIP_TABS = [
  { to: '', label: 'Home' }, { to: 'places', label: 'Places' }, { to: 'schedule', label: 'Schedule' },
  { to: 'bookings', label: 'Bookings' }, { to: 'expenses', label: 'Expenses' },
];

export interface TripContext { trip: Trip }

/** A trip: its name, its tabs, and the tab's page. */
export default function TripLayout() {
  const { id } = useParams();
  const trip = useTrip(id);
  const navigate = useNavigate();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  if (!trip) {
    return (
      <div className="page" style={{ paddingTop: 30, textAlign: 'center' }}>
        <h1 className="serif" style={{ fontSize: 24 }}>This trip is not here</h1>
        <p className="muted" style={{ margin: '8px 0 18px' }}>It may have been deleted, or it was made on another device before you signed in.</p>
        <Link to="/board" className="btn">Back to the Board</Link>
      </div>
    );
  }
  return (
    <>
      <div className="trip-head">
        <Link to="/board" className="back" aria-label="Back to the Board"><IconBack /></Link>
        <h1>{trip.title}</h1>
        <button className="back" aria-label="Trip options" aria-expanded={menu} onClick={() => setMenu(!menu)} style={{ fontWeight: 700 }}>⋯</button>
      </div>
      {menu && (
        <div className="card" style={{ position: 'absolute', right: 16, top: 62, zIndex: 30, padding: 6, boxShadow: '0 10px 30px rgba(0,0,0,.12)' }} role="menu">
          <button role="menuitem" className="btn ghost" onClick={() => {
            if (!confirm(`Delete "${trip.title}"? This removes it from every device.`)) return;
            deleteTrip(trip.id); toast('Trip deleted'); navigate('/board');
          }} style={{ color: 'var(--red)' }}>Delete trip</button>
        </div>
      )}
      <nav className="trip-tabs" aria-label="Trip">
        {TRIP_TABS.map((t) => <NavLink key={t.label} to={t.to ? `/trip/${trip.id}/${t.to}` : `/trip/${trip.id}`} end className={({ isActive }) => (isActive ? 'active' : '')}>{t.label}</NavLink>)}
      </nav>
      <div className="page scroll" style={{ paddingTop: 2 }}>
        <Outlet context={{ trip } satisfies TripContext} />
      </div>
    </>
  );
}
