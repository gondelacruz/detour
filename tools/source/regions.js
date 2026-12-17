/* Regions for Plan my trip. The countries of the chosen region are selected on a map, and the traveller can change the selection. */

const REGION_COUNTRIES = {
  Europe: [
    'Albania', 'Andorra', 'Austria', 'Belarus', 'Belgium', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia', 'Cyprus',
    'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Italy',
    'Kosovo', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Moldova', 'Monaco', 'Montenegro',
    'Netherlands', 'North Macedonia', 'Norway', 'Poland', 'Portugal', 'Romania', 'Russia', 'San Marino', 'Serbia',
    'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Turkey', 'Ukraine', 'United Kingdom', 'Vatican City',
  ],
  'Middle East': [
    'Armenia', 'Azerbaijan', 'Bahrain', 'Georgia', 'Iran', 'Iraq', 'Israel', 'Jordan', 'Kuwait', 'Lebanon', 'Oman',
    'Palestine', 'Qatar', 'Saudi Arabia', 'Syria', 'United Arab Emirates', 'Yemen',
  ],
  Asia: [
    'Afghanistan', 'Bangladesh', 'Bhutan', 'Brunei', 'Cambodia', 'China', 'India', 'Indonesia', 'Japan', 'Kazakhstan',
    'Kyrgyzstan', 'Laos', 'Malaysia', 'Maldives', 'Mongolia', 'Myanmar', 'Nepal', 'North Korea', 'Pakistan',
    'Philippines', 'Singapore', 'South Korea', 'Sri Lanka', 'Taiwan', 'Tajikistan', 'Thailand', 'Timor-Leste',
    'Turkmenistan', 'Uzbekistan', 'Vietnam',
  ],
  Africa: [
    'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi', 'Cabo Verde', 'Cameroon',
    'Central African Republic', 'Chad', 'Comoros', 'Congo (Republic)', 'Congo (DRC)', "Côte d'Ivoire", 'Djibouti',
    'Egypt', 'Equatorial Guinea', 'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon', 'Gambia', 'Ghana', 'Guinea',
    'Guinea-Bissau', 'Kenya', 'Lesotho', 'Liberia', 'Libya', 'Madagascar', 'Malawi', 'Mali', 'Mauritania', 'Mauritius',
    'Morocco', 'Mozambique', 'Namibia', 'Niger', 'Nigeria', 'Rwanda', 'Sao Tome and Principe', 'Senegal', 'Seychelles',
    'Sierra Leone', 'Somalia', 'South Africa', 'South Sudan', 'Sudan', 'Tanzania', 'Togo', 'Tunisia', 'Uganda', 'Zambia',
    'Zimbabwe',
  ],
};

function countriesIn(region) {
  return [...(REGION_COUNTRIES[region] || [])];
}

const PICK_BASE = '#d9d8d2';
const PICK_ON = '#9fd3e8';

// The confirm button of the picker on screen, so a typed answer can press it
let activePicker = null;

// A map of the world for one region. Its countries start selected; tap a country to add or remove it.
// onConfirm gets the selected country names.
function buildRegionPicker(region, onConfirm) {
  const box = el('div');
  box.className = 'region-picker';
  const mapHost = el('div');
  mapHost.className = 'region-map';
  const count = el('p');
  count.className = 'map-note';
  const confirm = el('button', 'Confirm');
  confirm.type = 'button';
  confirm.className = 'pill solid';
  const bar = el('div');
  bar.className = 'map-actions';
  bar.append(count, confirm);
  box.append(mapHost, bar);

  const regionNames = new Set(countriesIn(region));
  const selected = new Set(countriesIn(region));
  const shapes = new Map(); // country name -> its outline, or a dot for a small country with no outline

  function paint() {
    shapes.forEach((shape, name) => shape.setStyle({ fillColor: selected.has(name) ? PICK_ON : PICK_BASE, fillOpacity: 1 }));
    count.textContent = `${selected.size} countries selected`;
    confirm.disabled = selected.size === 0;
  }

  function toggle(name) {
    if (selected.has(name)) selected.delete(name);
    else selected.add(name);
    paint();
  }

  const map = L.map(mapHost, { zoomControl: true, attributionControl: false, minZoom: 1, scrollWheelZoom: false });
  map.setView([25, 20], 2);
  setTimeout(() => map.invalidateSize(), 0);

  loadOutlines().then((data) => {
    L.geoJSON(data, {
      style: { color: '#f7f6f2', weight: 0.8, fillColor: PICK_BASE, fillOpacity: 1 },
      onEachFeature: (feature, layer) => {
        const name = outlineName(feature.properties.name);
        if (!COUNTRIES.some((c) => c.name === name)) return;
        shapes.set(name, layer);
        layer.on('click', () => toggle(name));
      },
    }).addTo(map);
    COUNTRIES.forEach((country) => {
      if (shapes.has(country.name)) return;
      const city = CITIES.find((c) => c.country === country.name);
      if (!city) return;
      const dot = L.circleMarker([city.lat, city.lon], { radius: 7, color: '#1f1f1d', weight: 1.5, fillColor: PICK_BASE, fillOpacity: 1 }).addTo(map);
      dot.on('click', () => toggle(country.name));
      shapes.set(country.name, dot);
    });
    paint();
    // Zoom the map to the countries of the region, so it fills the wide box
    map.invalidateSize();
    const area = L.latLngBounds([]);
    shapes.forEach((shape, name) => {
      if (!regionNames.has(name)) return;
      area.extend(shape.getBounds ? shape.getBounds() : shape.getLatLng());
    });
    if (area.isValid()) map.fitBounds(area, { padding: [18, 18], maxZoom: 4 });
  });

  confirm.addEventListener('click', () => {
    if (!confirm.disabled) onConfirm([...selected]);
  });
  activePicker = { confirm: () => confirm.click() };
  paint();
  return box;
}
