// The look of the app's maps: OpenFreeMap's vector map of OpenStreetMap (free, no key, no limits), recoloured soft and quiet
// like the maps in holiday rental apps: warm white land, pale blue water, soft green parks, white streets, grey labels, no shop
// icons. A dark version for the journey. The style is fetched once and kept.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Look = 'light' | 'dark';
type Layer = { id: string; type: string; paint?: Record<string, any>; layout?: Record<string, any>; [k: string]: any };

const BASE = 'https://tiles.openfreemap.org/styles/liberty';

const P: Record<Look, Record<string, string>> = {
  light: {
    land: '#f6f4f0', water: '#b5dcf2', waterText: '#4f86a8', park: '#d6ebcb', wood: '#cfe5c2', sand: '#f3ecd9', ice: '#ffffff',
    town: '#f1eee9', building: '#e9e5df', road: '#ffffff', casing: '#e3ded6', major: '#ffffff', majorCasing: '#d8d1c6',
    rail: '#dcd7cf', border: '#bfb7ab', text: '#6f6a62', strong: '#3d3a35', halo: '#ffffff',
  },
  dark: {
    land: '#232322', water: '#1b2830', waterText: '#6d8796', park: '#27302a', wood: '#27302a', sand: '#2a2926', ice: '#2c2c2b',
    town: '#262625', building: '#2c2c2a', road: '#3b3b39', casing: '#2b2b29', major: '#47463f', majorCasing: '#2b2b29',
    rail: '#33332f', border: '#55534d', text: '#a9a59c', strong: '#dedad2', halo: '#232322',
  },
};

const DROP = /^(natural_earth|building-3d|poi_|highway-shield|road_shield|road_one_way|.*_hatching$|park_outline|aeroway_|landuse_(pitch|track|hospital|school|cemetery))/;

function recolour(l: Layer, c: Record<string, string>): Layer | null {
  if (DROP.test(l.id)) return null;
  const id = l.id;
  const paint = { ...(l.paint || {}) };
  const layout = { ...(l.layout || {}) };
  if (l.type === 'background') paint['background-color'] = c.land;
  else if (l.type === 'fill') {
    delete paint['fill-outline-color'];
    const colour = id === 'water' ? c.water : /park|grass/.test(id) ? c.park : /wood|wetland/.test(id) ? c.wood : /sand/.test(id) ? c.sand
      : /ice/.test(id) ? c.ice : /residential/.test(id) ? c.town : /building/.test(id) ? c.building : /road_area/.test(id) ? c.road : null;
    if (!colour) return null;
    paint['fill-color'] = colour;
    paint['fill-opacity'] = /building/.test(id) ? 0.8 : /residential/.test(id) ? 0.7 : 1;
    delete paint['fill-pattern'];
  } else if (l.type === 'line') {
    if (/^waterway/.test(id)) paint['line-color'] = c.water;
    else if (/boundary/.test(id)) { paint['line-color'] = c.border; paint['line-dasharray'] = [2, 2]; }
    else if (/rail/.test(id)) paint['line-color'] = c.rail;
    else if (/casing/.test(id)) paint['line-color'] = /motorway|trunk|primary/.test(id) ? c.majorCasing : c.casing;
    else if (/path_pedestrian/.test(id)) { paint['line-color'] = c.casing; }
    else if (/road|bridge|tunnel/.test(id)) paint['line-color'] = /motorway|trunk|primary/.test(id) ? c.major : c.road;
    else return null;
  } else if (l.type === 'symbol') {
    if (/water/.test(id)) { paint['text-color'] = c.waterText; paint['text-halo-color'] = c.halo; }
    else {
      paint['text-color'] = /label_(city|country|state)/.test(id) ? c.strong : c.text;
      paint['text-halo-color'] = c.halo;
      paint['text-halo-width'] = 1.4;
    }
    paint['text-halo-blur'] = 0;
    // No dots next to city names
    delete layout['icon-image'];
    if (id === 'airport') return null;
  } else return null;
  return { ...l, paint, layout };
}

const styles = new Map<Look, Promise<any>>();

export function mapStyle(look: Look): Promise<any> {
  if (!styles.has(look)) {
    const p = fetch(BASE).then((r) => { if (!r.ok) throw new Error('style'); return r.json(); }).then((s) => ({
      ...s,
      sources: Object.fromEntries(Object.entries(s.sources).filter(([k]) => k !== 'ne2_shaded')),
      layers: (s.layers as Layer[]).map((l) => recolour(l, P[look])).filter(Boolean),
    }));
    p.catch(() => styles.delete(look));
    styles.set(look, p);
  }
  return styles.get(look)!;
}

export const MAP_CREDIT = '© OpenFreeMap © OpenStreetMap';
