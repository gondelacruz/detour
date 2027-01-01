import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AiBarProvider } from './components/AiBar';
import { Shell } from './components/Shell';
import { ToastProvider } from './components/Toast';
import { loadAccount } from './lib/account';
import { syncTrips } from './lib/trips';
import AddTrip from './screens/AddTrip';
import Board from './screens/Board';
import AiChat from './screens/AiChat';
import Track from './screens/Track';
import Roam from './screens/Roam';
import Explore from './screens/Explore';
import AccountScreen, { ResetPassword } from './screens/Account';
import LikedTrip from './screens/LikedTrip';
import Bookings from './trip/Bookings';
import Expenses from './trip/Expenses';
import { IdeaDates, IdeaDestinations, IdeaTrackers, IdeaWho } from './trip/IdeaTrip';
import ForYou from './trip/ForYou';
import BoardTab from './trip/BoardTab';
import ShareIn from './screens/ShareIn';
import JoinTrip from './screens/JoinTrip';
import Notifications from './screens/Notifications';
import { FirstNote, Guide } from './components/Guide';
import { pullAll, startSharing } from './lib/sharing';
import { useReminderSync } from './lib/reminders';
import Schedule from './trip/Schedule';
import TripHome from './trip/TripHome';
import TripLayout from './trip/TripLayout';
import PlacePage from './screens/PlacePage';
import Privacy from './screens/Privacy';

export default function App() {
  useReminderSync();
  useEffect(() => {
    loadAccount();
    syncTrips().then((r) => { if (r.signedIn) startSharing(); });
    // Coming back to the app: the other device (or someone the trip is shared with) may have changed a trip
    const onFocus = () => { if (document.visibilityState === 'visible') { syncTrips(); pullAll(); } };
    document.addEventListener('visibilitychange', onFocus);
    // Left open (a laptop tab), it still hears of changes made on the phone
    const every = setInterval(() => { if (document.visibilityState === 'visible') syncTrips(); }, 3 * 60 * 1000);
    return () => { document.removeEventListener('visibilitychange', onFocus); clearInterval(every); };
  }, []);
  return (
    <BrowserRouter>
      <ToastProvider>
        <AiBarProvider>
        <Routes>
          <Route path="/add" element={<Shell><AddTrip /></Shell>} />
          <Route path="/trip/:id" element={<Shell><TripLayout /></Shell>}>
            <Route index element={<TripHome />} />
            <Route path="places" element={<PlacesMoved />} />
            <Route path="todo" element={<ForYou />} />
            <Route path="foryou" element={<ForYou />} />
            <Route path="board" element={<BoardTab />} />
            <Route path="schedule" element={<Schedule />} />
            <Route path="bookings" element={<Bookings />} />
            <Route path="expenses" element={<Expenses />} />
            <Route path="destinations" element={<IdeaDestinations />} />
            <Route path="trackers" element={<IdeaTrackers />} />
            <Route path="dates" element={<IdeaDates />} />
            <Route path="who" element={<IdeaWho />} />
          </Route>
          <Route path="/board" element={<Shell><Board /></Shell>} />
          <Route path="/share" element={<Shell><ShareIn /></Shell>} />
          <Route path="/join/:invite" element={<Shell><JoinTrip /></Shell>} />
          <Route path="/notifications" element={<Shell><Notifications /></Shell>} />
          <Route path="/account/:section?" element={<Shell><AccountScreen /></Shell>} />
          <Route path="/liked/:id" element={<Shell><LikedTrip /></Shell>} />
          <Route path="/explore" element={<Shell><Explore /></Shell>} />
          <Route path="/ai" element={<Shell><AiChat /></Shell>} />
          <Route path="/roam" element={<Shell><Roam /></Shell>} />
          <Route path="/roam/city/:name" element={<Shell><PlacePage key="city" kind="city" /></Shell>} />
          <Route path="/roam/country/:name" element={<Shell><PlacePage key="country" kind="country" /></Shell>} />
          <Route path="/track" element={<Shell><Track /></Shell>} />
          <Route path="/reset/:token" element={<Shell><ResetPassword /></Shell>} />
          <Route path="/privacy" element={<Shell><Privacy /></Shell>} />
          <Route path="*" element={<Navigate to="/board" replace />} />
        </Routes>
        <Guide />
        <FirstNote />
        </AiBarProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

/** Places is on the Vision board now: an old link (or a shared one, ?link=) goes there */
function PlacesMoved() {
  const { search } = useLocation();
  return <Navigate to={`../board${search}`} relative="path" replace />;
}
