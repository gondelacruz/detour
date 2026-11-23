/* Exports the front-end data files to JSON so the Python server can seed its database from them.
   Run from the repo root: node tools/export_data.js
   The JS files stay the source of truth until the data moves into the database for good. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'server', 'seed');
fs.mkdirSync(outDir, { recursive: true });

const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const context = vm.createContext({});
['countries.js', 'cities.js', 'regions.js', 'visa-data.js'].forEach((file) => {
  vm.runInContext(read(file), context, { filename: file });
});

// REGION_OF lives in ui.js, which needs the browser, so only that one object is read from it.
const regionBlock = read('ui.js').match(/const REGION_OF = (\{[\s\S]*?\n\});/);
const regionOf = regionBlock ? vm.runInContext(`(${regionBlock[1]})`, context) : {};

const data = vm.runInContext(
  '({ COUNTRIES, CITIES, ORIGIN_COUNTRIES, VISA_ORDER, VISA_MATRIX, VISA_DAYS })',
  context
);

const write = (name, value) => fs.writeFileSync(path.join(outDir, name), JSON.stringify(value));
write('countries.json', data.COUNTRIES);
write('cities.json', data.CITIES.map((c) => ({ ...c, region: regionOf[c.name] || null })));
write('origin_countries.json', data.ORIGIN_COUNTRIES);
write('visa.json', { order: data.VISA_ORDER, matrix: data.VISA_MATRIX, days: data.VISA_DAYS });

console.log(
  `countries ${data.COUNTRIES.length}, cities ${data.CITIES.length}, origin countries ${data.ORIGIN_COUNTRIES.length}, ` +
  `passports ${Object.keys(data.VISA_MATRIX).length}, destinations ${data.VISA_ORDER.length}`
);
