import { useOutletContext } from 'react-router-dom';
import { TripContext } from './TripLayout';

const WHAT: Record<string, string> = {
  places: 'Paste a TikTok, Instagram, Google Maps or website link: Detour finds the place, adds it with pictures, and can put it in the schedule.',
  schedule: 'Day by day, on a map, with changes from the others flagged and tips for every stop.',
  bookings: "Everyone's flights from their own city, where you sleep, and prices being watched.",
  expenses: 'Spending against the budget, with your Splitwise and Tricount expenses brought in.',
};

/** A trip tab that is coming in a next update of the new app. */
export default function Soon({ tab }: { tab: keyof typeof WHAT }) {
  const { trip } = useOutletContext<TripContext>();
  return (
    <div className="empty-board" style={{ marginTop: 6 }}>
      <b className="serif" style={{ fontSize: 19 }}>Coming next</b>
      <p className="small muted" style={{ margin: '6px auto 0', maxWidth: 340 }}>{WHAT[tab]}</p>
      <p className="small muted" style={{ marginTop: 10 }}>{trip.title} is saved; this tab will fill in on its own.</p>
    </div>
  );
}
