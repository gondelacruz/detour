// A smoke test of the v2 React app (/v2/) in a real browser, on a phone and on a laptop.
//   cd web && npm ci && npm run build                (the server serves web/dist)
//   python -m uvicorn server.app:app --port 8000     (with the database seeded)
//   node tools/smoke_v2.js                           (BASE=http://host:port to point elsewhere; SHOTS=dir to keep screenshots)
// It adds a trip to Japan with dates and a friend, checks its vision board and the Board's picture strip, adds a trip with no
// dates or destination, edits the board, and checks the phone never scrolls sideways. Wikipedia (pictures) is not fetched.
// Exit code 1 when anything fails.
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');

const BASE = (process.env.BASE || 'http://localhost:8000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

async function open(browser, options) {
  const ctx = await browser.newContext({ ...options, locale: 'es-ES' });
  await ctx.route(/wikipedia\.org|fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 404, body: '' }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `v2-${name}.png`) });
}

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// The first Friday of the month after next, and the Sunday after it
function nextWeekend() {
  const d = new Date(); d.setMonth(d.getMonth() + 2, 1);
  while (d.getDay() !== 5) d.setDate(d.getDate() + 1);
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const end = new Date(d); end.setDate(end.getDate() + 2);
  return [iso(d), iso(end)];
}

(async () => {
  const browser = await chromium.launch();
  const { page, errors } = await open(browser, devices['iPhone 13']);
  await page.goto(`${BASE}/v2/`);
  await page.waitForSelector('text=Calendar');
  check(page.url().endsWith('/v2/board'), 'the app opens on the Board');
  check(await page.locator('.addtag').count() > 0, 'free weekends carry an Add trip tag');
  check(await noSideways(page), 'phone: the Board does not scroll sideways');
  await shot(page, 'board');

  // A free weekend starts a trip with its dates filled in
  const [from, to] = nextWeekend();
  await page.goto(`${BASE}/v2/add?from=${from}`);
  await page.waitForSelector('text=When are you going?');
  check(await page.locator(`[aria-label^="${to}"][aria-pressed="true"]`).count() === 1, 'a Friday from the calendar picks the weekend');
  await page.click('text=Continue');
  await page.fill('#who-new', 'Ana');
  await page.click('button:has-text("Add")');
  await page.click('text=Continue');
  await page.click('text=Yes, I know where');
  await page.fill('#dest', 'Japan');
  await page.click('button:has-text("Country")');
  await page.click("text=Yes, that's it");
  await page.waitForSelector('text=Option B');
  await shot(page, 'options');
  await page.click('text=A couple of cities');
  await page.click('text=Build my trip');
  await page.waitForSelector('text=Vision board');
  check(await page.locator('h1:has-text("Japan in")').count() === 1, 'the trip is named after the place and season');
  check(await page.locator('text=The route').count() === 1, 'a two-city trip has a route block');
  check(await page.locator('text=Budget each').count() === 1, 'the board shows a budget');
  check(await noSideways(page), 'phone: the trip does not scroll sideways');
  await shot(page, 'trip');

  // Edit the board: the note
  await page.click('text=Edit board');
  await page.locator('textarea').first().fill('Sunrise somewhere quiet');
  await page.click('text=Done');
  check(await page.locator('text=Sunrise somewhere quiet').count() === 1, 'a note written in edit mode stays');

  // The Board shows the trip as a picture strip with its name
  await page.click('[aria-label="Back to the Board"]');
  check(await page.locator('.strip b:has-text("Japan in")').count() >= 1, 'the Board shows the trip as a named strip');

  // A trip with no dates and no destination
  await page.click('text=Add trip');
  await page.click('text=Not yet');
  await page.click('text=Continue');
  await page.click('text=Continue');
  await page.click('text=Not yet');
  await page.click('text=Beach');
  await page.click('text=Make the trip');
  await page.waitForSelector('text=Still to decide');
  check(await page.locator('text=Somewhere by the sea').count() >= 1, 'a vibe trip is named after the feeling');
  await page.click('[aria-label="Back to the Board"]');
  check(await page.locator('.nd-card:has-text("Somewhere by the sea")').count() === 1, 'it waits under No dates yet');
  const stored = await page.evaluate(() => localStorage.getItem('detour.v2.trips'));
  check(errors.length === 0, `phone: no script errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);

  // Laptop: the same trips
  const lap = await open(browser, { viewport: { width: 1440, height: 900 } });
  await lap.ctx.addInitScript((s) => localStorage.setItem('detour.v2.trips', s), stored);
  await lap.page.goto(`${BASE}/v2/board`);
  await lap.page.waitForSelector('text=Calendar');
  const columns = await lap.page.evaluate(() => getComputedStyle(document.querySelector('.months')).gridTemplateColumns.split(' ').length);
  check(columns === 3, 'laptop: three months side by side');
  await shot(lap.page, 'laptop-board');
  await lap.page.goto(`${BASE}/v2/explore`);
  check(await lap.page.locator('text=Coming to the new app next').count() === 1, 'tabs not rebuilt yet point to the current app');
  check(lap.errors.length === 0, `laptop: no script errors${lap.errors.length ? `: ${lap.errors.join(' | ')}` : ''}`);

  // Signed in, a trip made on one device shows on another (kept under /api/me/data "trips")
  const one = await open(browser, devices['iPhone 13']);
  const email = `smoke-v2-${Date.now()}@example.com`;
  const reg = await one.ctx.request.post(`${BASE}/api/auth/register`, { data: { email, password: 'smoke test password', name: 'Smoke' } });
  check(reg.ok(), 'a test account can be made');
  await one.page.goto(`${BASE}/v2/add`);
  await one.page.click('text=Not yet');
  await one.page.click('text=Continue');
  await one.page.click('text=Continue');
  await one.page.click('text=Not yet');
  await one.page.click('text=Snow');
  await one.page.click('text=Make the trip');
  await one.page.waitForSelector('text=Still to decide');
  await one.page.waitForTimeout(2500);   // the copy is sent a moment after the change
  const two = await open(browser, { viewport: { width: 1440, height: 900 }, storageState: await one.ctx.storageState() });
  await two.page.evaluate(() => localStorage.clear()).catch(() => {});
  await two.page.goto(`${BASE}/v2/board`);
  await two.page.waitForSelector('.nd-card:has-text("Somewhere snowy")', { timeout: 8000 }).catch(() => {});
  check(await two.page.locator('.nd-card:has-text("Somewhere snowy")').count() === 1, 'signed in, the trip reaches the other device');
  await one.ctx.request.delete(`${BASE}/api/me`, { data: { password: 'smoke test password' } }).catch(() => {});   // the test account goes again

  await browser.close();
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
