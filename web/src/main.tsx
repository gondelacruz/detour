import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Opened from the home screen of an iPhone, the app draws under the clock (black-translucent). There the page's own height can
// come up short by the clock's height, which once left the tab bar floating mid-screen: size the app to the whole screen instead.
const nav = navigator as Navigator & { standalone?: boolean };
if (nav.standalone) {
  const root = document.documentElement;
  root.classList.add('standalone');
  const fit = () => {
    const portrait = matchMedia('(orientation: portrait)').matches;
    const full = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    root.style.setProperty('--app-h', `${Math.max(window.innerHeight, full)}px`);
  };
  fit();
  addEventListener('resize', fit);
  addEventListener('orientationchange', () => setTimeout(fit, 300));
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
