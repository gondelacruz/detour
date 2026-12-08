/* The installable app: registers the service worker and offers, once, to put Detour on the home screen.
   Android and desktop Chrome/Edge: an Install button that opens the browser's own install dialog.
   iPhone and iPad Safari: how to do it (Share, then Add to Home Screen), since Safari has no install dialog.
   Not shown inside the installed app, nor again for 30 days after it is closed. */

if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

const INSTALL_KEY = 'detour-install-dismissed';
let installEvent = null;

function installRunning() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function installSnoozed() {
  const at = Number(localStorage.getItem(INSTALL_KEY) || 0);
  return Date.now() - at < 30 * 24 * 3600 * 1000;
}

function installIsIos() {
  const ua = window.navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  return ios && !/crios|fxios|edgios/i.test(ua);
}

function closeInstallCard(snooze) {
  const card = document.getElementById('install-card');
  if (card) card.remove();
  if (snooze) localStorage.setItem(INSTALL_KEY, String(Date.now()));
}

function showInstallCard(kind) {
  if (installRunning() || installSnoozed() || document.getElementById('install-card')) return;
  const card = document.createElement('div');
  card.id = 'install-card';
  card.className = 'install-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Install Detour');
  const icon = document.createElement('img');
  icon.src = '/icons/icon-192.png';
  icon.alt = '';
  const words = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = 'Get the Detour app';
  const text = document.createElement('span');
  if (kind === 'ios') {
    text.innerHTML = 'Tap <svg viewBox="0 0 24 24" aria-label="Share"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M6 11v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-8"/></svg> Share in Safari, then <b>Add to Home Screen</b>.';
  } else {
    text.textContent = 'Opens full screen from your home screen, like any app.';
  }
  words.append(title, text);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'install-close';
  close.setAttribute('aria-label', 'Not now');
  close.textContent = '×';
  close.addEventListener('click', () => closeInstallCard(true));
  card.append(icon, words);
  if (kind !== 'ios') {
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'install-go';
    go.textContent = 'Install';
    go.addEventListener('click', async () => {
      if (!installEvent) return;
      installEvent.prompt();
      const choice = await installEvent.userChoice.catch(() => null);
      installEvent = null;
      closeInstallCard(!choice || choice.outcome !== 'accepted');
    });
    card.appendChild(go);
  }
  card.appendChild(close);
  document.body.appendChild(card);
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installEvent = event;
  setTimeout(() => showInstallCard('prompt'), 4000);
});
window.addEventListener('appinstalled', () => { installEvent = null; closeInstallCard(true); });
if (installIsIos()) window.addEventListener('load', () => setTimeout(() => showInstallCard('ios'), 4000));
