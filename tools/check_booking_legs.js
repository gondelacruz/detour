// Runs bookingLegs from plan.js against a fake trip, with the few globals it needs
const fs = require('fs');
const vm = require('vm');
const ui = fs.readFileSync((process.env.REPO || process.cwd()) + '/ui.js', 'utf8');
const plan = fs.readFileSync((process.env.REPO || process.cwd()) + '/plan.js', 'utf8');
const start = plan.indexOf('function bookingLegs');
const end = plan.indexOf('// The booking page for a liked trip');
const sandbox = {};
vm.createContext(sandbox);
const pick = (src, name) => { const i = src.indexOf('function ' + name); let d = 0, j = src.indexOf('{', i); for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; if (src[k] === '}') { d--; if (!d) return src.slice(i, k + 1); } } };
vm.runInContext([pick(ui, 'pad'), pick(ui, 'toIsoDate'), pick(ui, 'parseIso'), plan.slice(start, end)].join('\n'), sandbox);
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const trip1 = { stops: [{ name: 'Rome' }], nights: 5, dates: { from: '2026-12-23', to: '2026-12-28' }, days: [{ from: 1, to: 5 }],
  travellers: [{ origin: 'Spain' }, { origin: 'Spain' }, { origin: 'Egypt' }] };
const a = sandbox.bookingLegs(trip1);
ok(a.flights.length === 2, 'one stop: a return flight per origin');
ok(a.flights[0].params.adults === 2 && a.flights[0].params.return === '2026-12-28' && a.flights[0].params.depart === '2026-12-23', 'Spain group of 2, dated return');
ok(a.stays.length === 1 && a.stays[0].params.checkin === '2026-12-23' && a.stays[0].params.checkout === '2026-12-28' && a.stays[0].params.adults === 3, 'stay dates and adults');
const trip2 = { stops: [{ name: 'Rome' }, { name: 'Paris' }], nights: 6, dates: { from: '2026-12-23', to: '2026-12-29' }, days: [{ from: 1, to: 3 }, { from: 4, to: 6 }],
  travellers: [{ origin: 'Spain' }] };
const b = sandbox.bookingLegs(trip2);
ok(b.flights.length === 3, 'two stops: out, between, home');
ok(b.flights[1].label.startsWith('Paris → Spain') && b.flights[1].params.depart === '2026-12-29', 'home leg on the last day');
ok(b.flights[2].params.origin === 'Rome' && b.flights[2].params.depart === '2026-12-26', 'leg between stops on the switch day');
ok(b.stays[1].params.checkin === '2026-12-26' && b.stays[1].params.checkout === '2026-12-29', 'second stay dates');
const c = sandbox.bookingLegs({ ...trip1, dates: null });
ok(!('depart' in c.flights[0].params) && !('checkin' in c.stays[0].params), 'undated trip sends no dates');
