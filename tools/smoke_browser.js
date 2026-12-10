// A smoke test of the main screens in a real browser (Chromium through Playwright), on a phone and on a laptop.
//   python -m uvicorn server.app:app --port 8000      (in another terminal, with the database seeded)
//   node tools/smoke_browser.js                       (BASE=http://host:port to point elsewhere; SHOTS=dir to keep screenshots)
// Needs Playwright with Chromium (npm i playwright && npx playwright install chromium). The AI is never called: the planner's
// answer is canned. Map tiles, fonts and photos are not fetched, so the run does not depend on them.
// It checks that every screen opens without a script error, that the phone never scrolls sideways, the phone tab bar,
// the Explore country card's "Plan with AI" button and the AI chat's itinerary card (the day row slides, the last message is
// above the bar). Exit code 1 when anything fails.
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const path = require('path');
const fs = require('fs');

const BASE = (process.env.BASE || 'http://localhost:8000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const LEAFLET_DIR = process.env.LEAFLET_DIR || '';   // a local leaflet/dist, when unpkg.com cannot be reached

// A canned answer of the AI planner: a 12-day trip around Spain
const STOPS = [{ name: 'Madrid', nights: 4, wiki: 'Madrid' }, { name: 'Seville', nights: 3, wiki: 'Seville' }, { name: 'Barcelona', nights: 5, wiki: 'Barcelona' }];
const DAYS = STOPS.flatMap((s) => Array.from({ length: s.nights }, (_, i) => ({
  title: `${s.name} day ${i + 1}`, stop: s.name,
  items: [{ when: 'Morning', name: 'Old town walk', area: 'Centre' }, { when: 'Evening', name: 'Tapas', area: 'Centre' }] })));
const PLANNER_ANSWER = {
  say: 'Here is a 12-day plan around Spain by train. SMOKE-LAST-LINE',
  cards: [{ type: 'itinerary', title: 'Spain', nights: 12, focus: '', source: 'ai', stops: STOPS, depart: '2027-05-03', doc: { title: 'Spain', days: DAYS, tips: [] } }],
  choices: ['Make it more relaxed', 'What would it cost?'],
};

// What each screen is, and what shows it is open
const SCREENS = [
  ['#plan/dashboard', '[data-tool-panel="dashboard"]'],
  ['#plan/flights', '[data-tool-panel="flights"]'],
  ['#plan/plan-my-trip', '[data-tool-panel="plan-my-trip"]'],
  ['#plan/visa', '[data-tool-panel="visa"]'],
  ['#plan/tracker', '[data-tool-panel="tracker"]'],
  ['#plan/ai-planner', '[data-tool-panel="ai-planner"]'],
  ['#review/trips', '[data-view="review"]'],
  ['#review/itineraries', '[data-view="review"]'],
  ['#account', '[data-view="account"]'],
];

const results = [];
function check(device, name, ok, detail = '') {
  results.push({ device, name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${device}] ${name}${!ok && detail ? ` (${detail})` : ''}`);
}

async function shot(page, device, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${device}-${name}.png`) });
}

const shown = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  return !!el && !el.closest('[hidden]') && el.getClientRects().length > 0;
}, selector);

async function run(browser, device, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('detour-install-dismissed', String(Date.now()));
    window.__smoke = true;
  });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE)) {
      if (new URL(url).pathname === '/api/planner/chat') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(PLANNER_ANSWER) });
      return route.continue();
    }
    if (/unpkg\.com\/leaflet/.test(url)) {
      if (LEAFLET_DIR) return route.fulfill({ path: path.join(LEAFLET_DIR, url.split('/dist/')[1].split('?')[0]) });
      return route.continue();
    }
    return route.abort();
  });
  const phone = device === 'phone';

  // Every screen opens without a script error, and a phone never scrolls sideways
  await page.goto(`${BASE}/`);
  await page.waitForTimeout(2500);
  check(device, 'the first page loads without a script error', !errors.length, errors.join(' | '));
  for (const [hash, selector] of SCREENS) {
    const before = errors.length;
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForTimeout(900);
    check(device, `${hash} opens`, await shown(page, selector), `${selector} not shown`);
    check(device, `${hash} has no script error`, errors.length === before, errors.slice(before).join(' | '));
    if (phone) {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(device, `${hash} does not scroll sideways`, wide <= 1, `${wide}px too wide`);
    }
    await shot(page, device, hash.replace(/[#/]+/g, '-').replace(/^-/, ''));
  }

  // The phone's tab bar
  if (phone) {
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.pn-tabs a, .pn-tabs button')].map((t) => t.textContent.trim()).filter(Boolean));
    check(device, 'the tab bar has Book, Explore, AI, Track and My trips', ['Book', 'Explore', 'AI', 'Track', 'My trips'].every((t) => tabs.includes(t)), tabs.join(', '));
  }

  // Explore: a country's card offers to plan the trip with the AI, and the button opens the chat with that question
  await page.evaluate(() => { location.hash = '#plan/visa'; });
  await page.waitForTimeout(2500);
  const clicked = await page.evaluate(() => {
    if (typeof visaState === 'undefined' || !visaState.layer) return false;
    const layer = visaState.layer.getLayers().find((x) => x.feature.properties.name === 'Spain');
    if (!layer) return false;
    layer.fire('click', { originalEvent: new MouseEvent('click') });
    return true;
  });
  check(device, 'the Explore map has Spain', clicked);
  await page.waitForTimeout(2500);
  const planBtn = await page.$('.explore-plan-ai');
  check(device, 'the country card has "Plan a Spain trip with AI"', planBtn && /Spain/.test(await planBtn.textContent()));
  await shot(page, device, 'explore-country');
  if (planBtn) {
    await planBtn.scrollIntoViewIfNeeded();
    await planBtn.click();
    await page.waitForTimeout(2500);
    const thread = await page.evaluate(() => [...document.querySelectorAll('.pl-thread .pl-msg.is-user')].map((m) => m.textContent).join(' | '));
    check(device, 'the plan button opens the AI chat with the Spain question', /Spain/.test(thread), thread.slice(0, 120));
  }

  // The AI chat's itinerary card: the day row slides with the arrows, and the last message clears the AI bar
  await page.evaluate(() => { plannerFresh(); location.hash = '#plan/ai-planner'; });
  await page.waitForTimeout(1200);
  await page.evaluate(() => plannerSend('Plan me a trip around Spain'));
  await page.waitForTimeout(2500);
  const card = await page.$('.pl-itin');
  check(device, 'the AI answer shows the itinerary card', !!card);
  if (card) {
    const inView = () => page.evaluate(() => {
      const w = document.querySelector('.pl-itin-window').getBoundingClientRect();
      return [...document.querySelectorAll('.pl-itin .itin-dot')].map((d, i) => [i, d.getBoundingClientRect()])
        .filter(([, r]) => r.left >= w.left - 1 && r.right <= w.right + 1).map(([i]) => i);
    });
    const first = await inView();
    check(device, 'some days are seen, not squeezed together', first.length >= 3 && first.length < 12 || (!phone && first.length >= 3), `days seen: ${first.join(',')}`);
    for (let k = 0; k < 11; k++) await page.click('.pl-itin .itin-arrow[aria-label="Next day"]');
    await page.waitForTimeout(600);
    const last = await inView();
    check(device, 'the arrows bring the last day into view', last.includes(11), `days seen: ${last.join(',')}`);
    await shot(page, device, 'ai-itinerary');
    await page.evaluate(() => { const t = document.querySelector('.pl-thread'); t.style.scrollBehavior = 'auto'; t.scrollTop = t.scrollHeight; });
    await page.waitForTimeout(500);
    const gap = await page.evaluate(() => {
      const msgs = document.querySelectorAll('.pl-thread .pl-msg');
      const bottom = msgs[msgs.length - 1].getBoundingClientRect().bottom;
      const bar = [...document.querySelectorAll('.ai-bar')].find((b) => b.getClientRects().length && !b.closest('[hidden]'));
      return bar ? Math.round(bar.getBoundingClientRect().top - bottom) : null;
    });
    check(device, 'the last message is above the AI bar', gap === null || gap >= 8, `${gap}px`);
    await shot(page, device, 'ai-bottom');
  }

  check(device, 'no script error in the whole run', !errors.length, [...new Set(errors)].join(' | '));
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser, 'phone', { ...devices['iPhone 13'] });
    await run(browser, 'laptop', { viewport: { width: 1440, height: 900 } });
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
