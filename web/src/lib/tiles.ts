import { apiGet } from './api';

// The map pictures (tiles) for the app's maps. CARTO's (Voyager, and Dark Matter without labels for the journey) when the
// server has a CARTO key: since 2026 they draw "API key required" over every tile without one. Otherwise Esri's, which need
// no key: World Street Map, and the Dark Gray Canvas for the journey.

export interface Tiles { url: string; attribution: string; max_zoom: number }

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const FREE: Record<'light' | 'dark', Tiles> = {
  light: { url: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`, attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors', max_zoom: 19 },
  dark: { url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors', max_zoom: 16 },
};
const CARTO = (style: string, key: string): Tiles => ({
  url: `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(key)}`, attribution: '© OpenStreetMap contributors © CARTO', max_zoom: 19,
});

let key: Promise<string | null> | null = null;
const cartoKey = () => (key ||= apiGet<{ carto_key?: string | null }>('map/config').then((b) => b.carto_key || null).catch(() => null));

export async function tilesFor(look: 'light' | 'dark'): Promise<Tiles> {
  const k = await cartoKey();
  if (!k) return FREE[look];
  return CARTO(look === 'dark' ? 'dark_nolabels' : 'rastertiles/voyager', k);
}
