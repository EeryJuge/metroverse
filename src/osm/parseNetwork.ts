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
import { haversine, projectOnPolyline, sliceBetween } from '../lib/geo';
import { uid } from '../lib/id';
import { LINE_PALETTE, buildSegments } from '../network/ops';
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
const TRACK_MAX_OFFSET = 400; // m — stations further than this from the track get straight segments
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

export function normalizeName(n: string): string {
  return n
    .toLocaleLowerCase('en')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(metro|subway|station|istasyonu|u-bahn|underground)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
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
  const routes = [...rels.values()].filter((r) => r.tags?.type === 'route');
  const masters = [...rels.values()].filter((r) => r.tags?.type === 'route_master');
  const routeToMaster = new Map<number, OsmRel>();
  for (const m of masters) for (const mem of m.members) if (mem.type === 'relation') routeToMaster.set(mem.ref, m);

  const stationNodes = [...nodes.values()].filter(
    (n) => n.tags && (n.tags.railway === 'station' || (n.tags.public_transport === 'station' && n.tags.name)),
  );

  // ---- 1. read every route: ordered stops + stitched track ----
  interface RouteData { rel: OsmRel; stops: StopRef[]; track: LngLat[]; gaps: number }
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
    const { coords, gaps } = stitchWays(trackWays);
    routeData.push({ rel, stops, track: coords, gaps });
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
  for (const rd of routeData) {
    const ids: string[] = [];
    for (const s of rd.stops) {
      const c = clusterFor(s);
      if (ids[ids.length - 1] !== c.id) ids.push(c.id);
    }
    routeStationIds.set(rd.rel.id, ids);
  }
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
    const m = routeToMaster.get(rd.rel.id);
    const key = m ? `m${m.id}` : `r:${rd.rel.tags?.ref || rd.rel.tags?.name || rd.rel.id}`;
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
    const type: LineType = opts.lineTypes?.[routeKind] ?? (routeKind === 'subway' ? 'metro' : routeKind === 'light_rail' ? 'light_rail' : 'other');
    const baseName = cleanLineName(g.master?.tags?.name || g.routes[0].rel.tags?.name || '', ref);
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
      (a, b) => (routeStationIds.get(b.rel.id)!.length - routeStationIds.get(a.rel.id)!.length) || b.track.length - a.track.length,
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
    chosen.forEach((rd, vi) => {
      const ids = routeStationIds.get(rd.rel.id)!;
      const lineId = uid('ln');
      const { segVia, offTrack } = sliceTrack(ids.map((id) => clusters.find((c) => c.id === id)!.coord), rd.track);
      const segments = buildSegments(ids, []).map((s, i) => ({ ...s, via: segVia[i] ?? [] }));
      const number = (ref || baseName.slice(0, 4) || `L${lineEntries.length + 1}`) + (vi ? ` ${String.fromCharCode(65 + vi)}` : '');
      const name = (baseName || ref || 'Line') + (vi ? ` (branch ${vi + 1})` : '');
      const line: Line = {
        id: lineId, name, number, color: color!, type, stationIds: ids, segments,
        osmRefs: [`relation/${rd.rel.id}`, ...(g.master ? [`relation/${g.master.id}`] : [])],
      };
      if (!rd.track.length) warnings.push({ level: 'warning', lineId, message: `${number}: no track geometry in OSM; straight segments were drawn between stations.` });
      else if (rd.gaps) warnings.push({ level: 'warning', lineId, message: `${number}: track geometry has ${rd.gaps} gap(s) in OSM; check the alignment.` });
      if (offTrack) warnings.push({ level: 'warning', lineId, message: `${number}: ${offTrack} segment(s) could not be matched to the track and were drawn straight.` });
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
        ? `OSM has ${stationNodes.length} metro station(s) here but no route relations, so lines could not be rebuilt. Draw the lines manually.`
        : 'No metro routes were found in OpenStreetMap for this area.',
    });
  }
  return { network, warnings };
}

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

/** For each consecutive station pair, the track points between them. */
export function sliceTrack(stationCoords: LngLat[], track: LngLat[]): { segVia: LngLat[][]; offTrack: number } {
  const n = stationCoords.length;
  if (track.length < 2 || n < 2) return { segVia: [], offTrack: 0 };
  let proj = stationCoords.map((c) => projectOnPolyline(c, track)!);
  // If stops run against the stitched direction, flip the track.
  if (proj[0].along > proj[n - 1].along) {
    track = track.slice().reverse();
    proj = stationCoords.map((c) => projectOnPolyline(c, track)!);
  }
  const segVia: LngLat[][] = [];
  let offTrack = 0;
  for (let i = 0; i < n - 1; i++) {
    const a = proj[i];
    const b = proj[i + 1];
    if (a.distance > TRACK_MAX_OFFSET || b.distance > TRACK_MAX_OFFSET || b.along < a.along - 50) {
      segVia.push([]);
      offTrack++;
      continue;
    }
    segVia.push([a.point, ...sliceBetween(track, a, b), b.point]);
  }
  return { segVia, offTrack };
}
