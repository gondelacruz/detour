/* Visa rules for a group. Plain functions with no page code, so they can be tested on their own.
   The letters come from visa-data.js. Each passenger's best passport counts, and the group
   gets the strictest answer across its passengers. A passenger who lives in a Schengen
   country can enter other Schengen countries without a visa. */

const SCHENGEN = ['AT', 'BE', 'BG', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IS', 'IT',
  'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];

// Each status belongs to one colour group: free (emerald), electronic (green), visa (red), banned (grey).
const STATUS = {
  S: { group: 'free', label: 'Own country' },
  F: { group: 'free', label: 'Visa free' },
  A: { group: 'electronic', label: 'ETA' },
  E: { group: 'electronic', label: 'e-Visa' },
  V: { group: 'visa', label: 'Visa on arrival' },
  R: { group: 'visa', label: 'Visa needed' },
  X: { group: 'banned', label: 'Not allowed' },
};

const GROUP_RANK = { free: 0, electronic: 1, visa: 2, banned: 3 };

const GROUP_TEXT = {
  free: 'Visa free for everyone',
  electronic: 'e-Visa or ETA needed',
  visa: 'Visa needed',
  banned: 'Not allowed for someone in the group',
};

const VISA_INDEX = {};
VISA_ORDER.forEach((code, i) => { VISA_INDEX[code] = i; });

// The ISO code for a country name from the country list, or null.
function codeOfCountry(name) {
  const hit = COUNTRIES.find((c) => c.name === name);
  return hit ? hit.code.toUpperCase() : null;
}

// Where a passenger lives: the country of the origin they picked.
function residenceOf(origin) {
  if (!origin) return null;
  return codeOfCountry(origin.country || origin.name);
}

// What one passport allows for one destination, with the residence rules applied first.
function passportCheck(passport, dest, residence) {
  if (!passport || !dest) return null;
  if (passport === dest) return { status: 'S' };
  if (residence && residence === dest) return { status: 'F', via: 'resident' };
  if (residence && SCHENGEN.includes(residence) && SCHENGEN.includes(dest)) {
    return { status: 'F', via: 'schengen' };
  }
  const row = VISA_MATRIX[passport];
  const index = VISA_INDEX[dest];
  if (!row || index === undefined) return null;
  const days = VISA_DAYS[passport] && VISA_DAYS[passport][dest];
  return { status: row[index], days };
}

// The best answer across one passenger's passports, or null when they have no passport yet.
function travellerCheck(traveller, dest) {
  const residence = residenceOf(traveller.origin);
  const options = traveller.nationalities
    .map((c) => {
      const passport = c.code.toUpperCase();
      const check = passportCheck(passport, dest, residence);
      return check ? Object.assign({ passport }, check) : null;
    })
    .filter(Boolean);
  if (!options.length) return null;
  options.sort((a, b) => GROUP_RANK[STATUS[a.status].group] - GROUP_RANK[STATUS[b.status].group]);
  return options[0];
}

// The strictest answer across the group. group is null until someone has a passport.
function groupCheck(travellers, dest) {
  const results = travellers.map((traveller) => ({ traveller, check: travellerCheck(traveller, dest) }));
  const known = results.filter((r) => r.check);
  if (!known.length) return { results, group: null };
  const worst = known.reduce((w, r) => (
    GROUP_RANK[STATUS[r.check.status].group] > GROUP_RANK[STATUS[w.check.status].group] ? r : w
  ), known[0]);
  return {
    results,
    group: STATUS[worst.check.status].group,
    status: worst.check.status,
    complete: known.length === results.length,
  };
}

// Plain-language line for one passenger's answer, for hover cards and trip cards.
function checkText(check, traveller) {
  if (!check) return 'add a passport';
  const info = STATUS[check.status];
  if (check.via === 'resident') return 'lives here';
  if (check.via === 'schengen') {
    const place = traveller.origin ? (traveller.origin.country || traveller.origin.name) : 'Schengen';
    return `visa free, living in ${place} (Schengen)`;
  }
  if (check.status === 'F' && check.days) return `visa free, ${check.days} days`;
  return info.label.toLowerCase();
}

// Lines for a trip card: the strictest group for each stop, from the nationalities a trip lists.
function tripVisaLines(travellerPassports, stopNames) {
  // One entry per traveller: a passport (country name) or, for someone with several, a list of them. The line for
  // each stop is the strictest answer across the group, so one traveller who needs a visa is never hidden by another.
  const travellers = travellerPassports
    .map((entry) => [].concat(entry).map((name) => codeOfCountry(name)).filter(Boolean))
    .filter((codes) => codes.length)
    .map((codes) => ({ origin: null, nationalities: codes.map((code) => ({ code: code.toLowerCase() })) }));
  return stopNames.map((name) => {
    const dest = codeOfCountry(name);
    if (!dest) return `${name}: no visa data`;
    const { group } = groupCheck(travellers, dest);
    return `${name}: ${group ? GROUP_TEXT[group] : 'add passports'}`;
  });
}
