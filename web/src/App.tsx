import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell';
import { ToastProvider } from './components/Toast';
import { loadAccount } from './lib/account';
import { syncTrips } from './lib/trips';
import AddTrip from './screens/AddTrip';
import Board from './screens/Board';
import NotYet from './screens/NotYet';
import Soon from './trip/Soon';
import TripHome from './trip/TripHome';
import TripLayout from './trip/TripLayout';

export default function App() {
  useEffect(() => {
    loadAccount();
    syncTrips();
    // Coming back to the app: the other device may have changed a trip
    const onFocus = () => { if (document.visibilityState === 'visible') syncTrips(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, []);
  return (
    <BrowserRouter basename="/v2">
      <ToastProvider>
        <Routes>
          <Route path="/add" element={<Shell tabs={false}><AddTrip /></Shell>} />
          <Route path="/trip/:id" element={<Shell><TripLayout /></Shell>}>
            <Route index element={<TripHome />} />
            <Route path="places" element={<Soon tab="places" />} />
            <Route path="schedule" element={<Soon tab="schedule" />} />
            <Route path="bookings" element={<Soon tab="bookings" />} />
            <Route path="expenses" element={<Soon tab="expenses" />} />
          </Route>
          <Route path="/board" element={<Shell><Board /></Shell>} />
          <Route path="/explore" element={<Shell><NotYet tab="explore" /></Shell>} />
          <Route path="/ai" element={<Shell><NotYet tab="ai" /></Shell>} />
          <Route path="/roam" element={<Shell><NotYet tab="roam" /></Shell>} />
          <Route path="/track" element={<Shell><NotYet tab="track" /></Shell>} />
          <Route path="*" element={<Navigate to="/board" replace />} />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  );
}
