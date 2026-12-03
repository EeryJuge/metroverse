import type { CityInfo } from '../network/types';

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';

export interface PlaceResult extends CityInfo {
  kind: string;
  id: string;
}

interface NominatimItem {
  place_id: number;
  osm_type: string;
  osm_id: number;
  name?: string;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox: [string, string, string, string]; // south, north, west, east
  addresstype?: string;
  type?: string;
  category?: string;
}

let lastRequest = 0;

/**
 * Search places (city, district, neighbourhood or address).
 * Respects the Nominatim usage policy: user-triggered only, max ~1 request/second.
 */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const q = query.trim();
  if (!q) return [];
  if (!navigator.onLine) throw new Error('You are offline. Place search needs an internet connection.');
  const wait = 1100 - (Date.now() - lastRequest);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
  const url = `${ENDPOINT}?format=jsonv2&limit=8&q=${encodeURIComponent(q)}&accept-language=${encodeURIComponent(
    navigator.language || 'en',
  )}`;
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new Error('Could not reach the place search service (Nominatim). Check your connection.');
  }
  if (res.status === 429) throw new Error('Place search is rate-limited right now. Wait a few seconds and try again.');
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}).`);
  const items = (await res.json()) as NominatimItem[];
  return items.map((it) => {
    const [s, n, w, e] = it.boundingbox.map(Number);
    return {
      id: `${it.osm_type}/${it.osm_id}`,
      name: it.name || it.display_name.split(',')[0],
      displayName: it.display_name,
      center: [Number(it.lon), Number(it.lat)],
      bbox: [w, s, e, n],
      kind: it.addresstype || it.type || it.category || 'place',
    };
  });
}
