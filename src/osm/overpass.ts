/**
 * Read-only access to the Overpass API. METROVERSE never writes to OpenStreetMap.
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export type RouteKind = 'subway' | 'light_rail' | 'monorail';

/** bbox: [west, south, east, north] */
export function buildMetroQuery(bbox: [number, number, number, number], kinds: RouteKind[]): string {
  const [w, s, e, n] = bbox.map((v) => +v.toFixed(5));
  const b = `${s},${w},${n},${e}`;
  const routeRe = `^(${kinds.join('|')})$`;
  const stationRe = kinds.includes('light_rail') ? 'subway|light_rail|monorail' : kinds.join('|');
  return `[out:json][timeout:120];
relation["type"="route"]["route"~"${routeRe}"](${b})->.routes;
.routes out body;
rel(br.routes)["type"="route_master"]->.masters;
.masters out body;
node(r.routes)->.stops;
.stops out body;
way(r.routes)->.ways;
.ways out geom;
(
  node["railway"="station"]["station"~"${stationRe}"](${b});
  node["public_transport"="station"]["subway"="yes"](${b});
)->.stations;
.stations out body;`;
}

export interface FetchProgress {
  endpoint: string;
  bytes: number;
}

export async function runOverpass(
  query: string,
  onProgress: (p: FetchProgress) => void,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!navigator.onLine) throw new Error('You are offline. Importing metro data from OpenStreetMap needs an internet connection.');
  const errors: string[] = [];
  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 150_000);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      onProgress({ endpoint, bytes: 0 });
      const res = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status === 504 || res.status >= 500) {
        errors.push(`${host(endpoint)}: busy (HTTP ${res.status})`);
        continue;
      }
      if (!res.ok) {
        errors.push(`${host(endpoint)}: HTTP ${res.status}`);
        continue;
      }
      const text = await readWithProgress(res, (bytes) => onProgress({ endpoint, bytes }));
      const json = JSON.parse(text);
      if (json.remark && /runtime error|timed out/i.test(json.remark)) {
        errors.push(`${host(endpoint)}: ${json.remark}`);
        continue;
      }
      return json;
    } catch (e) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      errors.push(`${host(endpoint)}: ${(e as Error).name === 'AbortError' ? 'timed out' : 'unreachable'}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw new Error(`All Overpass servers failed. ${errors.join(' · ')}`);
}

const host = (u: string) => new URL(u).host;

async function readWithProgress(res: Response, cb: (bytes: number) => void): Promise<string> {
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  let bytes = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    out += decoder.decode(value, { stream: true });
    const now = performance.now();
    if (now - last > 100) {
      cb(bytes);
      last = now;
    }
  }
  out += decoder.decode();
  cb(bytes);
  return out;
}
