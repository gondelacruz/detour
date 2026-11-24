// Checks the page code that turns a live search answer into cards, with the server's own output as input.
//   python -m tools.live_sample > /tmp/live.json && node tools/check_live_flights.js /tmp/live.json
const fs = require('fs');
const vm = require('vm');
const root = process.env.REPO || process.cwd();
const app = fs.readFileSync(`${root}/app.js`, 'utf8');
const costsJs = fs.readFileSync(`${root}/costs.js`, 'utf8');
const live = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
live.checked_at = '2026-11-24T14:20:00+00:00';
live.cached = false;

const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const code = [
  costsJs.slice(costsJs.indexOf('// What food and local transport add'), costsJs.indexOf('// How sure each kind')),
  between('function seededRandom', 'function clockText'),
  between('function clockText', '// Sample flights for a search'),
  between('const CARRIER_INFO', 'const SECOND_HUBS'),
  between('// Real options from a live search', 'function flightPriceCell'),
  between('function dayMark', '// A leg as a line'),
  between('// What the prices on the list really are', '// True when the account has any discount'),
].join('\n');
const made = (tag, text) => ({ tag, text, className: '', children: [], append(...a) { this.children.push(...a); }, appendChild(c) { this.children.push(c); } });
const sandbox = { el: made, money: (n) => `€${Math.round(n)}`, shortDate: (d) => d, formatDate: (d) => d, console };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

let failed = false;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) failed = true; };
const text = (box) => box.children.map((c) => c.text).join(' | ');

const search = { from: 'Dubai', to: 'Baku', depart: '2026-12-23', back: '2026-12-30', count: 2, serverFare: { stay: 61, food: 20, transport: 6 }, live };
const rows = sandbox.liveFlightRows(live, search, 7);
ok(rows.every((r) => r.stay === 7 * 61 && r.extras === 7 * 26), 'a stay of 7 nights: stay 427, food and transport 182');
ok(sandbox.liveFlightRows(live, { ...search, back: null }, 0).every((r) => r.stay === null && r.extras === null), 'one way: no stay, no extras');
ok(rows.length === live.options.length && rows.length > 0, `one row per live option (${rows.length})`);
const [direct, stop] = rows;
ok(direct.live && direct.ticket === 342 && direct.carrier === 'flydubai' && direct.stops === 0, 'direct row: price, airline, stops');
ok(direct.out.depart === 495 && direct.out.arrive === 710, 'direct row: real local times (08:15 to 11:50)');
ok(sandbox.clockText(direct.out.arrive) === '11:50', 'arrival shown as 11:50, not departure plus duration');
ok(direct.nightly === 61 && direct.stay === 7 * 61, 'stay uses the server nightly price');
ok(direct.co2 === 300, 'CO2 doubled for a return trip');
ok(stop.out.hubs[0] === 'IST' && stop.out.segments[0].layover === 140 && stop.out.arrive > 1440, 'stop row: hub, wait, arrives next day');
ok(stop.discountCarrier === 'Turkish Airlines' && stop.carrier === 'Turkish Airlines + AZAL', 'discounts use the first airline');
ok(sandbox.carrierInfo('flydubai', 'FZ 153').code === 'FZ' && sandbox.carrierInfo('Emirates', 'EK 1').code === 'EK', 'badge for unknown and known airlines');
ok(sandbox.carrierInfo('Turkish Airlines + AZAL', 'TK 761').code === 'TK', 'badge for a combined name');
ok(sandbox.carrierInfo('flydubai', 'FZ 1').colour === sandbox.carrierInfo('flydubai', 'FZ 9').colour, 'colour is steady');

const panel = text(sandbox.fareSourcePanel(null, false, false, search));
ok(panel.includes('Live prices') && panel.includes('live from Google Flights') && panel.includes('outbound ones'), 'live panel says live and return basis');
ok(panel.includes('rates these prices as') && panel.includes('typically'), 'insights shown');
ok(!panel.includes('examples'), 'live panel does not call the cards examples');
ok(text(sandbox.fareSourcePanel(null, true, false, search)).includes('One way.'), 'one-way wording');
const none = text(sandbox.fareSourcePanel(null, true, false, { live: { ...live, options: [] } }));
ok(none.includes('no flights'), 'empty live answer says so');
const fallback = text(sandbox.fareSourcePanel({ kind: 'real', flight: 136, snapshot_at: '2026-11-20T10:00:00Z', transfers: 0, on_dates: false }, false, false,
  { liveProblem: { code: 'not_configured' } }));
ok(fallback.includes('not switched on') && fallback.includes('examples, not real offers'), 'fallback explains and keeps the example warning');
ok(text(sandbox.fareSourcePanel(null, false, false, { liveProblem: { code: 'budget' } })).includes('paused until next month'), 'budget message');
ok(text(sandbox.fareSourcePanel(null, false, false, { liveProblem: { code: 'slow' } })).includes('did not work just now'), 'other problems get the general message');
process.exit(failed ? 1 : 0);
