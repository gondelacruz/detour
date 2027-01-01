// A smoke test of the app in a real browser, on a phone and on a laptop.
//   cd web && npm ci && npm run build                (the server serves web/dist)
//   python -m uvicorn server.app:app --port 8000     (with the database seeded; no AI key needed)
//   node tools/smoke_v2.js                           (BASE=http://host:port to point elsewhere; SHOTS=dir to keep screenshots)
// It opens every tab, adds a trip to Lisbon with dates and a friend and goes through its tabs (adding an expense), finds a
// destination through the questions and keeps only the idea hearted, checks the laptop layout, and that a signed-in trip reaches
// another device. It checks the phone never scrolls sideways and no page throws. Wikipedia and map tiles are not fetched.
// Exit code 1 when anything fails.
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');

const BASE = (process.env.BASE || 'http://localhost:8000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

async function open(browser, options) {
  const ctx = await browser.newContext({ ...options, locale: 'en-GB' });
  // Nothing from outside: pictures, fonts and map tiles
  await ctx.route(/wikipedia\.org|wikimedia\.org|fonts\.(googleapis|gstatic)\.com|openfreemap\.org|tile\./, (r) => r.fulfill({ status: 404, body: '' }));
  // The first-open guide would sit over everything
  await ctx.addInitScript(() => { try { localStorage.setItem('detour.v2.guide', 'seen'); } catch { /* private mode */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${page.url().replace(BASE, '')}: ${e.message}`));
  return { ctx, page, errors };
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `v2-${name}.png`) });
}

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;

// The first Friday of the month after next, and the Sunday after it
function nextWeekend() {
  const d = new Date(); d.setMonth(d.getMonth() + 2, 1);
  while (d.getDay() !== 5) d.setDate(d.getDate() + 1);
  const end = new Date(d); end.setDate(end.getDate() + 2);
  return [iso(d), iso(end)];
}

/** The place typed in Add trip's "where", then the one that is a city in that country */
async function pickPlace(page, name, country) {
  await page.fill('#dest', name);
  await page.locator('button.card.row', { hasText: country }).first().click({ timeout: 10000 });
  await page.click("text=Yes, that's it");
  await page.waitForURL(/\/trip\/[^/]+$/, { timeout: 20000 });
}

(async () => {
  const browser = await chromium.launch();
  const { page, errors } = await open(browser, devices['iPhone 13']);

  // ---- Every tab opens ----
  await page.goto(`${BASE}/`);
  await page.waitForSelector('.tabbar');
  check(page.url().endsWith('/board'), 'the app opens on the Board');
  const tabs = await page.locator('.tabbar .tab').allInnerTexts();
  check(['Board', 'Explore', 'AI', 'Roam', 'Track'].every((t) => tabs.some((x) => x.includes(t))), `the tab bar has Board, Explore, AI, Roam and Track (${tabs.join(', ')})`);
  check(await noSideways(page), 'phone: the Board does not scroll sideways');
  await shot(page, 'board');
  for (const [where, word] of [['explore', 'Explore'], ['roam', ''], ['track', ''], ['ai', ''], ['account', '']]) {
    await page.goto(`${BASE}/${where}`);
    await page.waitForSelector('.tabbar');
    await page.waitForTimeout(800);
    if (word) check(await page.locator(`text=${word}`).count() > 0, `${where} shows ${word}`);
    check(await noSideways(page), `phone: ${where} does not scroll sideways`);
    await shot(page, where);
  }

  // ---- A trip to Lisbon on a free weekend, with a friend ----
  const [from, to] = nextWeekend();
  await page.goto(`${BASE}/add?from=${from}&to=${to}`);
  await page.click('button:has-text("Continue")');
  await page.click('text=+ Add someone new');
  await page.fill('[id^="pf-name-"]', 'Ana');
  await page.fill('[id^="pf-from-"]', 'Madr');
  await page.click('.drop button:has-text("Madrid")');
  await page.fill('[id^="pf-pass-"]', 'Spai');
  await page.click('.drop button:has-text("Spain")');
  await page.click('form button[type="submit"]:has-text("Add")');
  check(await page.locator('text=Ana').count() >= 1, 'a new person is added, with a home city and a passport');
  await page.click('button:has-text("Continue")');
  await page.click('text=Yes, I know where');
  await pickPlace(page, 'Lisbon', 'Portugal');
  const tripUrl = page.url();
  check(await page.locator('text=Lisbon').count() > 0, 'the trip is made, named after Lisbon');
  await shot(page, 'trip');
  const tripTabs = await page.locator('.trip-chips a, .trip-chips button').allInnerTexts();
  check(['Overview', 'Vision board', 'Schedule', 'Bookings', 'Expenses'].every((t) => tripTabs.some((x) => x.includes(t))), `the trip has its tabs (${tripTabs.join(', ')})`);
  for (const tab of ['board', 'schedule', 'bookings']) {
    await page.goto(`${tripUrl}/${tab}`);
    await page.waitForTimeout(1200);
    check(await noSideways(page), `phone: the trip's ${tab} does not scroll sideways`);
    await shot(page, `trip-${tab}`);
  }
  check(await page.locator('.bk-edit').count() === 1, 'bookings open to be seen, with an Edit button');

  // Expenses: one paid by me for both
  await page.goto(`${tripUrl}/expenses`);
  await page.click('button:has-text("Add an expense")');
  await page.fill('#spend-amount', '60');
  await page.fill('#spend-what', 'Dinner in Alfama');
  await page.click('form[aria-label="Add an expense"] button[type="submit"]');
  await page.waitForTimeout(500);
  check(await page.locator('text=Dinner in Alfama').count() >= 1, 'an expense is kept');
  check(await page.locator('text=€30').count() >= 1, 'and split between the two of us');
  await shot(page, 'trip-expenses');

  // ---- No destination yet: the questions, then ideas; only the one hearted is kept ----
  await page.goto(`${BASE}/add`);
  await page.click('text=Not yet');
  await page.click('button:has-text("Continue")');
  await page.click('button:has-text("Continue")');
  await page.click('text=Not yet');
  await page.waitForSelector('.choices .chip', { timeout: 30000 });
  await page.locator('.choices .chip').first().click();
  await page.waitForSelector('.choices .chip', { timeout: 30000 });
  check(await page.locator('.ai-bar #ai-text').isVisible(), 'answers can be typed in the app\'s AI bar');
  await page.fill('#ai-text', 'As cheap as possible');
  await page.press('#ai-text', 'Enter');
  await page.waitForSelector('.choices .chip, .idea-card:not(.idea-more)', { timeout: 30000 });
  if (!(await page.locator('.idea-card:not(.idea-more)').count())) await page.click('text=Skip to the ideas');
  await page.waitForSelector('.idea-card:not(.idea-more)', { timeout: 30000 });
  const ideas = await page.locator('.idea-card:not(.idea-more)').count();
  check(ideas >= 2, `the questions end in destination ideas (${ideas})`);
  check(await page.locator('.idea-more').count() === 1, 'with a card for more ideas');
  await shot(page, 'ideas');
  await page.locator('.idea-card:not(.idea-more) [aria-label^="Keep "]').first().click();
  await page.locator('.idea-card:not(.idea-more) [aria-label^="Not "]').nth(1).click();
  check(await page.locator('.idea-card:not(.idea-more)').count() === ideas - 1, 'an idea turned down goes');
  await page.click('button:has-text("Decide later")');
  await page.waitForURL(/\/trip\//, { timeout: 20000 });
  await page.goto(`${page.url().replace(/\/$/, '')}/destinations`);
  await page.waitForSelector('.it-deck');
  check(await page.locator('.it-deck .it-card:not(.it-add)').count() === 1, 'only the hearted idea is kept on the trip');
  await shot(page, 'destinations');
  const stored = await page.evaluate(() => localStorage.getItem('detour.v2.trips'));
  check(errors.length === 0, `phone: no script errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);

  // ---- Laptop: the same trips ----
  const lap = await open(browser, { viewport: { width: 1440, height: 900 } });
  await lap.ctx.addInitScript((s) => localStorage.setItem('detour.v2.trips', s), stored);
  await lap.page.goto(`${BASE}/board`);
  await lap.page.waitForSelector('.tabbar, nav');
  await lap.page.waitForTimeout(800);
  check(await noSideways(lap.page), 'laptop: the Board fits');
  await shot(lap.page, 'laptop-board');
  await lap.page.goto(tripUrl);
  await lap.page.waitForTimeout(1500);
  check(await noSideways(lap.page), 'laptop: the trip fits');
  await shot(lap.page, 'laptop-trip');
  check(lap.errors.length === 0, `laptop: no script errors${lap.errors.length ? `: ${lap.errors.join(' | ')}` : ''}`);

  // ---- Signed in, a trip made on one device shows on another (kept under /api/me/data "trips") ----
  const one = await open(browser, devices['iPhone 13']);
  const email = `smoke-v2-${Date.now()}@example.com`;
  const reg = await one.ctx.request.post(`${BASE}/api/auth/register`, { data: { email, password: 'smoke test password', name: 'Smoke' } });
  check(reg.ok(), 'a test account can be made');
  await one.page.goto(`${BASE}/add`);
  await one.page.click('text=Not yet');
  await one.page.click('button:has-text("Continue")');
  await one.page.click('button:has-text("Continue")');
  await one.page.click('text=Yes, I know where');
  await pickPlace(one.page, 'Porto', 'Portugal');
  await one.page.waitForTimeout(2500);   // the copy is sent a moment after the change
  // Only the sign-in cookie goes across, not the first device's saved trips
  const state = await one.ctx.storageState();
  const two = await open(browser, { viewport: { width: 1440, height: 900 }, storageState: { cookies: state.cookies, origins: [] } });
  await two.page.goto(`${BASE}/board`);
  await two.page.waitForSelector('text=1 plan', { timeout: 10000 }).catch(() => {});
  await two.page.click('button:has-text("Plans")').catch(() => {});   // a trip without dates is a plan
  await two.page.waitForSelector('text=Porto', { timeout: 10000 }).catch(() => {});
  check(await two.page.locator('text=Porto').count() >= 1, 'signed in, the trip reaches the other device');
  await one.ctx.request.delete(`${BASE}/api/me`, { data: { password: 'smoke test password' } }).catch(() => {});   // the test account goes again

  await browser.close();
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
