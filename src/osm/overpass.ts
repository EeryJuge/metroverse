/**
 * Read-only access to the Overpass API. METROVERSE never writes to OpenStreetMap.
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export type RouteKind = 'subway' | 'light_rail' | 'tram' | 'rail' | 'brt' | 'funicular';

export const ROUTE_KINDS: { id: RouteKind; label: string; hint: string }[] = [
  { id: 'subway', label: 'Metro', hint: 'route=subway' },
  { id: 'light_rail', label: 'Light rail', hint: 'route=light_rail' },
  { id: 'tram', label: 'Tram', hint: 'route=tram' },
  { id: 'rail', label: 'Commuter rail', hint: 'Marmaray, S-Bahn, RER… (commuter/suburban trains)' },
  { id: 'brt', label: 'BRT / Metrobüs', hint: 'bus rapid transit networks' },
  { id: 'funicular', label: 'Funicular', hint: 'route=funicular' },
];

/** bbox: [west, south, east, north] */
export function buildMetroQuery(bbox: [number, number, number, number], kinds: RouteKind[]): string {
  const [w, s, e, n] = bbox.map((v) => +v.toFixed(5));
  const b = `${s},${w},${n},${e}`;
  const simple = kinds.filter((k) => ['subway', 'light_rail', 'tram', 'funicular'].includes(k));
  const parts: string[] = [];
  if (simple.length) parts.push(`relation["type"="route"]["route"~"^(${simple.join('|')})$"](${b});`);
  if (kinds.includes('rail')) {
    // Only urban/commuter trains — intercity routes would pull in hundreds of km of track.
    parts.push(`relation["type"="route"]["route"="train"]["service"~"^(commuter|suburban|urban)$",i](${b});`);
    parts.push(`relation["type"="route"]["route"="train"]["name"~"marmaray|banliy",i](${b});`);
    parts.push(`relation["type"="route"]["route"="train"]["network"~"marmaray|s-bahn|rer|banliy",i](${b});`);
  }
  if (kinds.includes('brt')) {
    parts.push(`relation["type"="route"]["route"="bus"]["network"~"metrob|brt|rapid transit|transmilenio|metrobus",i](${b});`);
    // Only names that START with "Metrobüs": ordinary buses often end at a "… Metrobüs" stop.
    parts.push(`relation["type"="route"]["route"="bus"]["name"~"^metrob",i](${b});`);
    parts.push(`relation["type"="route"]["route"="bus"]["bus"~"rapid|brt",i](${b});`);
  }
  return `[out:json][timeout:180];
(
  ${parts.join('\n  ')}
)->.routes;
.routes out body;
rel(br.routes)["type"="route_master"]->.masters;
.masters out body;
node(r.routes)->.stops;
.stops out body;
way(r.routes)->.ways;
.ways out geom;
(
  node["railway"~"^(station|halt|tram_stop)$"]["name"](${b});
  node["public_transport"="station"]["name"](${b});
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
