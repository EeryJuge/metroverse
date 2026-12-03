/**
 * Turns an Overpass JSON response into a METROVERSE network.
 *
 * Model of OSM public transport (PTv2) used here:
 *  - route_master relation  → one line (e.g. "M2")
 *  - route relations        → one per direction / variant; members are stop nodes (role stop*),
 *                             platforms (role platform*) and track ways (empty role)
 *  - railway=station nodes  → used to name and position stations
 * Railway ways are never treated as lines on their own.
 */
import { haversine } from '../lib/geo';
import { uid } from '../lib/id';
import { LINE_PALETTE, buildSegments } from '../network/ops';
import { TrackGraph, routeBetweenStops } from './trackGraph';
import { normalizeName } from '../lib/text';
export { normalizeName };
import type { ImportWarning, Line, LineType, LngLat, Network, Station } from '../network/types';

interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
interface OsmWay { type: 'way'; id: number; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }
interface OsmMember { type: 'node' | 'way' | 'relation'; ref: number; role: string }
interface OsmRel { type: 'relation'; id: number; members: OsmMember[]; tags?: Record<string, string> }
type OsmEl = OsmNode | OsmWay | OsmRel;

export interface ParseResult {
  network: Network;
  warnings: ImportWarning[];
}

const SAME_NAME_RADIUS = 600; // m — stops with the same name closer than this are one station
const ANY_NAME_RADIUS = 60; // m — stops this close are one station whatever their names
const STATION_NODE_RADIUS = 700; // m
const GAP_TOLERANCE = 40; // m

const NAMED_COLORS: Record<string, string> = {
  red: '#e6261f', blue: '#0a5cff', green: '#00a05a', yellow: '#ffcd00', orange: '#ff7a00', purple: '#8e44ad',
  violet: '#8e44ad', pink: '#e0479e', brown: '#8d5524', grey: '#8a8f98', gray: '#8a8f98', black: '#222222',
  cyan: '#00a3c4', turquoise: '#00a3a0', magenta: '#d6249f', navy: '#1f3a93', lime: '#7cb342', gold: '#d4a017',
};

export function normalizeColor(c?: string): string | null {
  if (!c) return null;
  const v = c.trim().toLowerCase();
  if (/^#?[0-9a-f]{6}$/.test(v)) return v.startsWith('#') ? v : `#${v}`;
  if (/^#?[0-9a-f]{3}$/.test(v)) {
    const h = v.replace('#', '');
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
  }
  return NAMED_COLORS[v] ?? null;
}

const coordOf = (n: OsmNode): LngLat => [n.lon, n.lat];

interface StopRef { name: string; coord: LngLat; osm: string }

interface Cluster { id: string; name: string; norm: string; coord: LngLat; osm: Set<string>; fromStationNode: boolean }

export function parseOverpass(json: unknown, opts: { lineTypes?: Record<string, LineType> } = {}): ParseResult {
  const els = ((json as { elements?: OsmEl[] })?.elements ?? []) as OsmEl[];
  const nodes = new Map<number, OsmNode>();
  const ways = new Map<number, OsmWay>();
  const rels = new Map<number, OsmRel>();
  for (const e of els) {
    if (e.type === 'node') nodes.set(e.id, e);
    else if (e.type === 'way') ways.set(e.id, e);
    else if (e.type === 'relation') rels.set(e.id, e);
  }
  const warnings: ImportWarning[] = [];
  const routes = [...rels.values()].filter((r) => r.tags?.type === 'route' && (r.tags.route !== 'bus' || isBrt(r.tags)));
  const masters = [...rels.values()].filter((r) => r.tags?.type === 'route_master');
  const routeToMaster = new Map<number, OsmRel>();
  for (const m of masters) for (const mem of m.members) if (mem.type === 'relation') routeToMaster.set(mem.ref, m);

  const stationNodes = [...nodes.values()].filter(
    (n) => n.tags?.name && (/^(station|halt|tram_stop)$/.test(n.tags.railway ?? '') || n.tags.public_transport === 'station'),
  );

  // ---- 1. read every route: ordered stops + stitched track ----
  interface RouteData { rel: OsmRel; stops: StopRef[]; trackWays: LngLat[][] }
  const routeData: RouteData[] = [];
  let unnamedStops = 0;
  for (const rel of routes) {
    const stopMembers = rel.members.filter((m) => /^stop/.test(m.role) && m.type === 'node');
    const platformMembers = rel.members.filter((m) => /^platform/.test(m.role));
    const useMembers = stopMembers.length >= 2 ? stopMembers : platformMembers;
    const stops: StopRef[] = [];
    for (const m of useMembers) {
      let coord: LngLat | null = null;
      let tags: Record<string, string> | undefined;
      if (m.type === 'node') {
        const n = nodes.get(m.ref);
        if (n) { coord = coordOf(n); tags = n.tags; }
      } else if (m.type === 'way') {
        const w = ways.get(m.ref);
        if (w?.geometry?.length) {
          const g = w.geometry;
          coord = [g.reduce((s, p) => s + p.lon, 0) / g.length, g.reduce((s, p) => s + p.lat, 0) / g.length];
          tags = w.tags;
        }
      }
      if (!coord) continue;
      let name = tags?.name ?? '';
      if (!name) {
        const near = stationNodes.find((s) => haversine(coordOf(s), coord!) < 250 && s.tags?.name);
        name = near?.tags?.name ?? '';
      }
      if (!name) unnamedStops++;
      stops.push({ name, coord, osm: `${m.type}/${m.ref}` });
    }
    const trackWays = rel.members
      .filter((m) => m.type === 'way' && !/^(platform|stop)/.test(m.role))
      .map((m) => ways.get(m.ref))
      .filter((w): w is OsmWay => !!w?.geometry?.length && w.tags?.railway !== 'platform' && w.tags?.public_transport !== 'platform')
      .map((w) => w.geometry!.map((p) => [p.lon, p.lat] as LngLat));
    routeData.push({ rel, stops, trackWays });
  }
  if (unnamedStops) warnings.push({ level: 'warning', message: `${unnamedStops} stop(s) have no name in OSM. They were named "Unnamed station".` });

  // ---- 2. cluster stops into shared stations (this is what creates interchanges) ----
  const clusters: Cluster[] = [];
  const clusterFor = (s: StopRef): Cluster => {
    const norm = s.name ? normalizeName(s.name) : '';
    let best: Cluster | null = null;
    let bestD = Infinity;
    for (const c of clusters) {
      const d = haversine(c.coord, s.coord);
      const sameName = norm && c.norm === norm && d < SAME_NAME_RADIUS;
      if ((sameName || d < ANY_NAME_RADIUS) && d < bestD) {
        best = c;
        bestD = d;
      }
    }
    if (best) {
      best.osm.add(s.osm);
      if (!best.name && s.name) { best.name = s.name; best.norm = norm; }
      return best;
    }
    const c: Cluster = { id: uid('st'), name: s.name, norm, coord: s.coord, osm: new Set([s.osm]), fromStationNode: false };
    clusters.push(c);
    return c;
  };
  const routeStationIds = new Map<number, string[]>();
  let trimmedRoutes = 0;
  for (const rd of routeData) {
    const ids: string[] = [];
    for (const s of rd.stops) {
      const c = clusterFor(s);
      if (ids[ids.length - 1] !== c.id) ids.push(c.id);
    }
    // Some relations list the stops of both directions (A…Z…A). Keep the first pass only,
    // unless the repeat is the first stop closing a real loop.
    const seen = new Set<string>();
    let cut = ids.length;
    for (let i = 0; i < ids.length; i++) {
      if (seen.has(ids[i])) {
        const closesLoop = i === ids.length - 1 && ids[i] === ids[0] && ids.length > 3;
        if (!closesLoop) cut = i;
        break;
      }
      seen.add(ids[i]);
    }
    if (cut < ids.length) {
      ids.length = cut;
      trimmedRoutes++;
    }
    routeStationIds.set(rd.rel.id, ids);
  }
  if (trimmedRoutes) warnings.push({ level: 'info', message: `${trimmedRoutes} route(s) listed their stops twice (both directions); only one direction was used.` });
  // Snap clusters to proper station nodes (better names and positions).
  for (const c of clusters) {
    let best: OsmNode | null = null;
    let bestD = STATION_NODE_RADIUS;
    for (const sn of stationNodes) {
      const sname = sn.tags?.name ? normalizeName(sn.tags.name) : '';
      if (c.norm && sname !== c.norm) continue;
      const d = haversine(coordOf(sn), c.coord);
      if (d < bestD && (c.norm || d < 150)) { best = sn; bestD = d; }
    }
    if (best) {
      c.coord = coordOf(best);
      c.name = best.tags?.name || c.name;
      c.osm.add(`node/${best.id}`);
      c.fromStationNode = true;
    }
  }

  // ---- 3. group routes into lines ----
  const groups = new Map<string, { master?: OsmRel; routes: RouteData[] }>();
  for (const rd of routeData) {
    const t = rd.rel.tags ?? {};
    // Bus rapid transit (e.g. İstanbul Metrobüs) runs many overlapping services on one corridor:
    // show it as one line per network, with branches only where it reaches new stops.
    const brtKey = t.route === 'bus' ? `brt:${normalizeName(t.network || 'brt')}` : null;
    const m = brtKey ? undefined : routeToMaster.get(rd.rel.id);
    const key = brtKey ?? (m ? `m${m.id}` : `r:${t.route}:${t.ref || t.name || rd.rel.id}`);
    const g = groups.get(key) ?? { master: m, routes: [] };
    g.routes.push(rd);
    groups.set(key, g);
  }
  const noMaster = [...groups.values()].filter((g) => !g.master).length;
  if (noMaster && masters.length) warnings.push({ level: 'info', message: `${noMaster} line(s) have no route_master in OSM; routes were grouped by their ref.` });

  const network: Network = { stations: {}, lines: {}, lineOrder: [] };
  const usedColors = new Set<string>();
  let paletteIdx = 0;
  const lineEntries: { sortKey: string; line: Line }[] = [];

  for (const g of groups.values()) {
    const tags = { ...(g.routes[0].rel.tags ?? {}), ...(g.master?.tags ?? {}) };
    const ref = tags.ref || g.routes.find((r) => r.rel.tags?.ref)?.rel.tags?.ref || '';
    const routeKind = g.routes[0].rel.tags?.route ?? 'subway';
    const type: LineType = opts.lineTypes?.[routeKind] ?? ROUTE_TO_TYPE[routeKind] ?? 'other';
    const network0 = g.routes[0].rel.tags?.network ?? '';
    const baseName = type === 'brt' && network0
      ? network0
      : cleanLineName(g.master?.tags?.name || g.routes[0].rel.tags?.name || '', ref);
    let color = normalizeColor(g.master?.tags?.colour || g.master?.tags?.color) ||
      normalizeColor(g.routes.map((r) => r.rel.tags?.colour || r.rel.tags?.color).find(Boolean));
    if (!color) {
      while (usedColors.has(LINE_PALETTE[paletteIdx % LINE_PALETTE.length]) && paletteIdx < LINE_PALETTE.length) paletteIdx++;
      color = LINE_PALETTE[paletteIdx++ % LINE_PALETTE.length];
      warnings.push({ level: 'info', message: `${ref || baseName || 'A line'} has no colour in OSM; a colour was assigned.` });
    }
    usedColors.add(color);

    // Longest route first; others are kept only if they serve stations the kept ones don't (branches).
    const sorted = [...g.routes].sort(
      (a, b) => (routeStationIds.get(b.rel.id)!.length - routeStationIds.get(a.rel.id)!.length) || b.trackWays.length - a.trackWays.length,
    );
    const covered = new Set<string>();
    const chosen: RouteData[] = [];
    for (const rd of sorted) {
      const ids = routeStationIds.get(rd.rel.id)!;
      if (ids.length < 2) {
        warnings.push({ level: 'warning', message: `Route "${rd.rel.tags?.name || rd.rel.id}" has fewer than 2 stops in OSM and was skipped.` });
        continue;
      }
      if (ids.every((id) => covered.has(id))) continue;
      chosen.push(rd);
      ids.forEach((id) => covered.add(id));
    }
    // One track graph per line from every variant's ways (better connectivity than any single relation).
    const graph = new TrackGraph(g.routes.flatMap((r) => r.trackWays));
    const clusterById = new Map(clusters.map((c) => [c.id, c]));
    chosen.forEach((rd, vi) => {
      const ids = routeStationIds.get(rd.rel.id)!;
      const lineId = uid('ln');
      const { segVia, offTrack } = routeBetweenStops(ids.map((id) => clusterById.get(id)!.coord), graph);
      const segments = buildSegments(ids, []).map((s, i) => ({ ...s, via: segVia[i] ?? [] }));
      const number = (ref || baseName.slice(0, 4) || `L${lineEntries.length + 1}`) + (vi ? ` ${String.fromCharCode(65 + vi)}` : '');
      const name = (baseName || ref || 'Line') + (vi ? ` (branch ${vi + 1})` : '');
      const line: Line = {
        id: lineId, name, number, color: color!, type, stationIds: ids, segments,
        osmRefs: [`relation/${rd.rel.id}`, ...(g.master ? [`relation/${g.master.id}`] : [])],
      };
      if (!graph.size) warnings.push({ level: 'warning', lineId, message: `${number}: no track geometry in OSM; straight segments were drawn between stations.` });
      else if (offTrack) warnings.push({ level: 'warning', lineId, message: `${number}: ${offTrack} segment(s) could not be matched to the track and were drawn straight.` });
      lineEntries.push({ sortKey: ref || name, line });
    });
  }

  lineEntries.sort((a, b) => a.sortKey.localeCompare(b.sortKey, undefined, { numeric: true }));
  const usedStations = new Set<string>();
  for (const { line } of lineEntries) {
    network.lines[line.id] = line;
    network.lineOrder.push(line.id);
    line.stationIds.forEach((id) => usedStations.add(id));
  }
  for (const c of clusters) {
    if (!usedStations.has(c.id)) continue;
    const st: Station = { id: c.id, name: c.name || 'Unnamed station', coord: c.coord, type: 'standard', osmRefs: [...c.osm] };
    network.stations[c.id] = st;
  }
  if (!routes.length) {
    warnings.push({
      level: 'warning',
      message: stationNodes.length
        ? `OSM has ${stationNodes.length} station(s) here but no route relations for the selected types, so lines could not be rebuilt. Draw the lines manually.`
        : 'No routes of the selected types were found in OpenStreetMap for this area.',
    });
  }
  return { network, warnings };
}

/** Bus routes count only when tagged as rapid transit, not when a stop name merely mentions it. */
export function isBrt(t: Record<string, string>): boolean {
  return /metrob|brt|rapid transit|transmilenio/i.test(t.network ?? '') || /rapid|brt/i.test(t.bus ?? '') || /^\s*metrob/i.test(t.name ?? '');
}

const ROUTE_TO_TYPE: Record<string, LineType> = {
  subway: 'metro',
  light_rail: 'light_rail',
  tram: 'tram',
  train: 'rail',
  bus: 'brt',
  funicular: 'funicular',
  monorail: 'other',
};

function cleanLineName(name: string, ref: string): string {
  let n = name.trim();
  // "M2: Yenikapı => Hacıosman" → keep the descriptive part only when it isn't a direction.
  n = n.replace(/\s*[:：].*(=>|→|->|–>).*$/u, '');
  n = n.replace(/\s*(=>|→|->).*/u, '');
  if (!n && ref) n = ref;
  return n;
}

/** Join railway ways (in relation order) into one polyline, flipping ways as needed. */
export function stitchWays(ways: LngLat[][]): { coords: LngLat[]; gaps: number } {
  if (!ways.length) return { coords: [], gaps: 0 };
  let out = ways[0].slice();
  let gaps = 0;
  for (let i = 1; i < ways.length; i++) {
    const w = ways[i];
    const end = out[out.length - 1];
    const start = out[0];
    const options = [
      { d: haversine(end, w[0]), flipOut: false, flipW: false },
      { d: haversine(end, w[w.length - 1]), flipOut: false, flipW: true },
    ];
    if (i === 1) {
      options.push({ d: haversine(start, w[0]), flipOut: true, flipW: false });
      options.push({ d: haversine(start, w[w.length - 1]), flipOut: true, flipW: true });
    }
    options.sort((a, b) => a.d - b.d);
    const o = options[0];
    if (o.flipOut) out = out.reverse();
    const seg = o.flipW ? w.slice().reverse() : w;
    if (o.d > GAP_TOLERANCE) gaps++;
    out.push(...(o.d < 1 ? seg.slice(1) : seg));
  }
  return { coords: out, gaps };
}
