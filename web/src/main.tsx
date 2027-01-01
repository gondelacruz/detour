import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { reportErrors } from './lib/feedback';
import './styles.css';

reportErrors();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Keep the app on the phone so a trip opens with no signal (public/sw.js); not while developing, where files change all the time
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
