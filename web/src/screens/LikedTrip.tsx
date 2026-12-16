import { Link, Navigate, useParams } from 'react-router-dom';
import { useTrips } from '../lib/trips';

/** A liked trip's old address: a liked trip is an idea now, a trip of your own (lib/ideas.ts), so its page is the trip's page. */
export default function LikedTrip() {
  const { id } = useParams();
  const idea = useTrips().find((t) => t.explore?.id === id);
  if (idea) return <Navigate to={`/trip/${idea.id}`} replace />;
  return (
    <div className="screen" style={{ paddingTop: 60, textAlign: 'center' }}>
      <h1 className="serif" style={{ fontSize: 26 }}>This trip is not here</h1>
      <p className="muted" style={{ margin: '8px 20px 18px' }}>It may have been unliked, or liked on another device.</p>
      <Link to="/board" className="btn">Back to your trips</Link>
    </div>
  );
}
