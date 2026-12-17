import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { pickedOf, coverNames } from '../lib/cover';
import { rangeText, todayIso } from '../lib/dates';
import { Trip, useTrips } from '../lib/trips';
import { sharedLink } from '../lib/share';

/** Something shared to Detour from another app (a TikTok, a post, a pin, a place on Maps): which trip should it go to? Then the
    trip's places read it. */
export default function ShareIn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const trips = useTrips();
  const link = sharedLink(params);
  const today = todayIso();
  const open = trips.filter((t) => !t.dates || t.dates.end >= today)
    .sort((a, b) => (a.dates?.start || '9999').localeCompare(b.dates?.start || '9999') || b.updatedAt.localeCompare(a.updatedAt));
  const go = (t: Trip) => navigate(`/trip/${t.id}/places?link=${encodeURIComponent(link)}`, { replace: true });
  let host = '';
  try { host = new URL(link).hostname.replace(/^www\./, ''); } catch { /* no link */ }
  return (
    <div className="screen scroll share-in">
      <div className="screen-top"><div><h1>Add to a trip</h1><p>{link ? `From ${host}: the places in it go to the trip's Places.` : 'Nothing to add: the app shared no link.'}</p></div></div>
      {link && (
        <div className="pad" style={{ display: 'grid', gap: 10, marginTop: 8 }}>
          {open.map((t) => (
            <button key={t.id} className="card listcard share-trip" onClick={() => go(t)}>
              <Picture src={pickedOf(t)[0]} name={coverNames(t)[0]} country={t.destination?.country} />
              <span style={{ minWidth: 0, paddingTop: 6, textAlign: 'left' }}>
                <span className="small muted">{t.dates ? rangeText(t.dates.start, t.dates.end) : 'No dates yet'}</span>
                <b className="serif" style={{ display: 'block', fontSize: 20, margin: '2px 0 4px' }}>{t.title}</b>
              </span>
            </button>
          ))}
          {!open.length && <p className="small muted">No trips yet. <Link to="/add" style={{ color: 'var(--accent)', fontWeight: 600 }}>Add one</Link> first, then share again.</p>}
        </div>
      )}
    </div>
  );
}
