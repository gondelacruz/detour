// A smoke test of the v2 React app (/v2/) in a real browser, on a phone and on a laptop.
//   cd web && npm ci && npm run build                (the server serves web/dist)
//   python -m uvicorn server.app:app --port 8000     (with the database seeded)
//   node tools/smoke_v2.js                           (BASE=http://host:port to point elsewhere; SHOTS=dir to keep screenshots)
// It adds a trip to Portugal with dates and a friend (home city and passport), checks its vision board, plans the days, adds
// places from a link, a stay and a shared expense, then a trip with no dates or destination found through the questions, and
// checks the phone never scrolls sideways. Wikipedia (pictures) is not fetched.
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
  check(Math.round(await page.evaluate(() => document.querySelector('.top').getBoundingClientRect().height)) === 92, 'the green header is as tall as on the current site');
  check(Math.round(await page.evaluate(() => document.querySelector('.tabbar').getBoundingClientRect().height)) <= 64, 'the tab bar is short');
  await page.click('.tab.is-ai');
  check(await page.locator('.ai-bar input[placeholder="Ask anything"]').isVisible(), 'AI raises the AI bar above the tab bar');
  await shot(page, 'ai-bar');
  await page.click('.tab.is-ai');
  check(await page.locator('.ai-bar').count() === 0, 'and AI again puts it away');

  // A free weekend starts a trip with its dates filled in
  const [from, to] = nextWeekend();
  await page.goto(`${BASE}/v2/add?from=${from}`);
  await page.waitForSelector('text=When are you going?');
  check(await page.locator('.tabbar').isVisible(), 'the tab bar stays while adding a trip');
  check(await page.locator(`[aria-label^="${to}"][aria-pressed="true"]`).count() === 1, 'a Friday from the calendar picks the weekend');
  await page.click('text=Continue');
  // Who: someone new, with the city they fly from and their passport
  await page.click('text=+ Add someone new');
  await page.fill('[id^="pf-name-"]', 'Ana');
  await page.fill('[id^="pf-from-"]', 'Madr');
  await page.click('.drop button:has-text("Madrid")');
  await page.fill('[id^="pf-pass-"]', 'Spai');
  await page.click('.drop button:has-text("Spain")');
  await page.click('form button[type="submit"]:has-text("Add")');
  check(await page.locator('text=From Madrid · Spain passport').count() === 1, 'a new person gets a home city and a passport');
  await page.click('text=Continue');
  await page.click('text=Yes, I know where');
  await page.fill('#dest', 'Portugal');
  await page.click('button:has-text("Country")');
  await page.click("text=Yes, that's it");
  await page.waitForSelector('text=Option B');
  await shot(page, 'options');
  await page.click('text=A couple of cities');
  await page.click('text=Build my trip');
  await page.waitForSelector('[aria-label="Edit the board"]');
  check(await page.locator('h1:has-text("Portugal in")').count() === 1, 'the trip is named after the place and season');
  check(await page.locator('text=Vision board').count() === 0 && await page.locator('text=Edit board').count() === 0, 'no board title row: just the pencil on the cover');
  check(await page.locator('.polaroid').count() >= 2, 'the journey shows the stops as pictures');
  check(await page.locator('.journey-lines path').count() >= 1, 'dashed arrows join them');
  check(await page.locator('text=Budget each').count() === 1, 'the board shows a budget');
  check(await noSideways(page), 'phone: the trip does not scroll sideways');
  await shot(page, 'trip');

  // Edit the board: the note, and a block made bigger with the icon
  await page.click('[aria-label="Edit the board"]');
  check(await page.locator('[aria-label^="Make "]').count() > 0, 'edit mode resizes with icons');
  await page.locator('textarea').first().fill('Sunrise somewhere quiet');
  await shot(page, 'trip-edit');
  await page.click('[aria-label="Done editing the board"]');
  check(await page.locator('text=Sunrise somewhere quiet').count() === 1, 'a note written in edit mode stays');

  // Schedule: the days, planned by the city guides
  await page.click('.trip-tabs >> text=Schedule');
  await page.click('button:has-text("Plan the days")');
  await page.waitForSelector('.dbd-day', { timeout: 60000 });
  check(await page.locator('.dbd-day').count() === 3, 'a weekend has three days, day by day');
  check(await page.locator('.dbd-stop').count() >= 1 && await page.locator('.dbd-day li').count() >= 2, 'grouped by where you sleep, with what is in each day');
  await shot(page, 'schedule');
  await page.locator('.dbd-day').first().click();
  await page.waitForSelector('.timeline li');
  check(await page.locator('.day-chip').count() === 3, 'a day opens to be changed');
  await shot(page, 'schedule-day');
  await page.locator('.tl-card').first().click();
  await page.click('[role="dialog"] .day-chip:not([disabled]) >> nth=0');
  check(await page.locator('.toast:has-text("Moved")').count() === 1, 'a spot moves to another day');
  await page.click('.all-days');
  check(await page.locator('.dbd-day').count() === 3, 'and back to all the days');

  // Places: a Google Maps link and one typed in
  await page.click('.trip-tabs >> text=Places');
  await page.fill('#place-link', 'https://www.google.com/maps/place/Livraria+Lello/@41.14,-8.61,17z');
  await page.click('.paste-row button:has-text("Read")');
  await page.waitForSelector('text=Found 1 place');
  await page.click('button:has-text("Add 1 place")');
  await page.fill('#place-typed', 'Time Out Market');
  await page.press('#place-typed', 'Enter');
  check(await page.locator('.place-card').count() === 2, 'places come from a link and by hand');
  await shot(page, 'places');

  // Bookings: each person from home, where everyone sleeps
  await page.click('.trip-tabs >> text=Bookings');
  check(await page.locator('text=Madrid → Lisbon').count() === 1, 'Ana flies from Madrid');
  check(await page.locator('text=Where you sleep').count() === 1 && await page.locator('button:has-text("Explore hotels and areas")').count() >= 1, 'stays per place');
  await page.locator('button:has-text("Add where you stay")').first().click();
  await page.fill('[role="dialog"] input >> nth=0', 'Lisbon Destination Hostel');
  await page.click('[role="dialog"] button:has-text("Add")');
  check(await page.locator('.stay-got:has-text("Lisbon Destination Hostel")').count() === 1, 'a stay is kept');
  await shot(page, 'bookings');

  // Expenses: one paid by me for both, and who owes whom
  await page.click('.trip-tabs >> text=Expenses');
  check(await page.locator('text=Set aside for the trip').count() === 1 && await page.locator('.budget-line').count() === 6, 'the money starts from what is set aside, part by part');
  await page.fill('#spend-amount', '60');
  await page.fill('#spend-what', 'Dinner in Alfama');
  await page.click('form[aria-label="Add an expense"] button[type="submit"]');
  check(await page.locator('.settle-row:has-text("owes")').count() === 1 && await page.locator('.settle-row:has-text("€30")').count() === 1, 'Ana owes half the dinner');
  check(await page.locator('.spend-row:has-text("Dinner in Alfama")').count() === 1, 'the dinner is in the day by day spending');
  await shot(page, 'expenses');

  // The Board shows the trip as a picture strip with its name
  await page.click('[aria-label="Back to the Board"]');
  check(await page.locator('.strip b:has-text("Portugal in")').count() >= 1, 'the Board shows the trip as a named strip');

  // A trip with no dates and no destination: a few questions, then ideas, kept as a shortlist
  await page.click('text=Add trip');
  await page.click('text=Not yet');
  check(await page.locator('text=No days off left').count() === 0 && await page.locator('text=Use public holidays').count() === 0, 'no "no days off" or "public holidays" options');
  await page.click('text=I can take some days off');
  await page.click('[aria-label="One day more"]');
  check(await page.locator('.stepper b:has-text("3")').count() === 1, 'days off can be more than one');
  await page.click('text=Continue');
  await page.click('text=Continue');
  await page.click('text=Not yet');
  await page.waitForSelector('.choices .chip');
  await page.click('.choices >> text=Sun and beaches');
  await page.waitForSelector('.choices >> text=A short flight');
  await page.click('.choices >> text=A short flight');
  await page.waitForSelector('.choices >> text=As cheap as possible');
  check(await page.locator('.ai-bar #ai-text').isVisible() && await page.locator('.ask-bar').count() === 0, 'answers are typed in the app\'s AI bar, not a second one');
  await page.fill('#ai-text', 'As cheap as possible');
  await page.press('#ai-text', 'Enter');
  await page.waitForSelector('.idea-card');
  check(await page.locator('.idea-card').count() >= 2, 'the questions end in destination ideas');
  check(await page.evaluate(() => { const r = document.querySelector('.idea-rail'); return r.scrollWidth > r.clientWidth + 20; }), 'the ideas scroll sideways');
  await page.waitForSelector('.idea-day:not(.skeleton)', { timeout: 20000 });
  check(await page.locator('.idea-day:not(.skeleton)').count() >= 2, 'each idea shows its days, with pictures');
  await shot(page, 'ideas');
  await page.locator('.idea-save').first().click();
  await page.click('button:has-text("Decide later")');
  await page.waitForSelector('text=Where to?');
  check(await page.locator('.find-dest .idea-card').count() >= 1, 'the trip page helps choose from the shortlist');
  check(await page.locator('text=Somewhere').count() === 0, 'it is not named "Somewhere hot"');
  await shot(page, 'find-destination');
  const tripName = await page.locator('.trip-head h1').innerText();
  await page.click('[aria-label="Back to the Board"]');
  check(await page.locator(`.nd-card:has-text("${tripName.replace(/"/g, '')}")`).count() === 1, 'it waits under No dates yet');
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
  const portugal = JSON.parse(stored).find((t) => t.destination);
  await lap.page.goto(`${BASE}/v2/trip/${portugal.id}`);
  await lap.page.waitForSelector('.polaroid');
  check(await noSideways(lap.page), 'laptop: the trip fits');
  await shot(lap.page, 'laptop-trip');
  await lap.page.goto(`${BASE}/v2/trip/${portugal.id}/schedule`);
  await lap.page.waitForSelector('.dbd-day');
  await shot(lap.page, 'laptop-schedule');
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
  await one.page.click('text=Yes, I know where');
  await one.page.fill('#dest', 'Lisbon');
  await one.page.click('button:has-text("Portugal")');
  await one.page.click("text=Yes, that's it");
  await one.page.waitForSelector('text=Still to decide');
  await one.page.waitForTimeout(2500);   // the copy is sent a moment after the change
  const two = await open(browser, { viewport: { width: 1440, height: 900 }, storageState: await one.ctx.storageState() });
  await two.page.evaluate(() => localStorage.clear()).catch(() => {});
  await two.page.goto(`${BASE}/v2/board`);
  await two.page.waitForSelector('.nd-card:has-text("Lisbon")', { timeout: 8000 }).catch(() => {});
  check(await two.page.locator('.nd-card:has-text("Lisbon")').count() === 1, 'signed in, the trip reaches the other device');
  await one.ctx.request.delete(`${BASE}/api/me`, { data: { password: 'smoke test password' } }).catch(() => {});   // the test account goes again

  await browser.close();
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
