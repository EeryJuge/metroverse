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
import { TrackGraph, alongTrack, routeBetweenStops } from './trackGraph';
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

const SAME_NAME_RADIUS = 900; // m — stops with the same name closer than this are one station
const ANY_NAME_RADIUS = 60; // m — stops this close are one station whatever their names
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

export function parseOverpass(json: unknown, opts: { lineTypes?: Record<string, LineType>; debug?: string[] } = {}): ParseResult {
  const dbg = (m: string) => opts.debug?.push(m);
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
  const routes = [...rels.values()].filter(
    (r) => r.tags?.type === 'route' && (r.tags.route !== 'bus' || isBrt(r.tags)) && !isNotInService(r.tags),
  );
  const skippedPlanned = [...rels.values()].filter((r) => r.tags?.type === 'route' && isNotInService(r.tags)).length;
  const masters = [...rels.values()].filter((r) => r.tags?.type === 'route_master');
  const routeToMaster = new Map<number, OsmRel>();
  for (const m of masters) for (const mem of m.members) if (mem.type === 'relation') routeToMaster.set(mem.ref, m);

  const stationNodes = [...nodes.values()].filter(
    (n) => n.tags?.name && (/^(station|halt|tram_stop)$/.test(n.tags.railway ?? '') || n.tags.public_transport === 'station'),
  );

  // ---- 1. read every route: ordered stops + stitched track ----
  interface RouteData { rel: OsmRel; stops: StopRef[]; trackWays: LngLat[][] }
  const routeData: RouteData[] = [];
  let notBuilt = 0;
  let unnamedStops = 0;
  for (const rel of routes) {
    // Walk stops AND platforms in member order. A station is often mapped as a stop node plus a
    // platform; sometimes only one of them is present (a missing stop must not drop the station).
    const stops: (StopRef & { isStop: boolean })[] = [];
    for (const m of rel.members) {
      const isStop = /^(stop|terminal)/.test(m.role);
      if (!isStop && !/^platform/.test(m.role)) continue;
      let coord: LngLat | null = null;
      let tags: Record<string, string> | undefined;
      if (m.type === 'node') {
        const n = nodes.get(m.ref);
        if (n) { coord = coordOf(n); tags = n.tags; }
      } else if (m.type === 'way') {
        const w = ways.get(m.ref);
        if (w?.geometry?.length) {
          const g = w.geometry;
          coord = [g.reduce((acc, p) => acc + p.lon, 0) / g.length, g.reduce((acc, p) => acc + p.lat, 0) / g.length];
          tags = w.tags;
        }
      }
      if (!coord) continue;
      let name = tags?.name ?? '';
      if (!name) {
        const near = stationNodes.find((sn) => haversine(coordOf(sn), coord!) < 250);
        name = near?.tags?.name ?? '';
      }
      const last = stops[stops.length - 1];
      if (last) {
        const d = haversine(last.coord, coord);
        const same = name && last.name && normalizeName(name) === normalizeName(last.name);
        if ((same && d < 400) || (d < 120 && (!name || !last.name || same))) {
          // Same station: prefer the stop node's position (it sits on the track) and any name.
          if (isStop && !last.isStop) { last.coord = coord; last.isStop = true; }
          if (!last.name && name) last.name = name;
          last.osm += `,${m.type}/${m.ref}`;
          continue;
        }
      }
      stops.push({ name, coord, osm: `${m.type}/${m.ref}`, isStop });
    }
    unnamedStops += stops.filter((x) => !x.name).length;
    const trackWays = rel.members
      .filter((m) => m.type === 'way' && !/^(platform|stop|terminal)/.test(m.role))
      .map((m) => ways.get(m.ref))
      .filter((w): w is OsmWay => !!w?.geometry?.length && w.tags?.railway !== 'platform' && w.tags?.public_transport !== 'platform')
      .map((w) => w.geometry!.map((p) => [p.lon, p.lat] as LngLat));
    // Routes whose track is mostly proposed / under construction are not in service.
    const wayTags = rel.members.filter((m) => m.type === 'way' && !m.role).map((m) => ways.get(m.ref)?.tags ?? {});
    const unbuilt = wayTags.filter((t) => /^(proposed|construction|abandoned|disused|razed)$/.test(t.railway ?? t.highway ?? '')).length;
    if (wayTags.length && unbuilt / wayTags.length > 0.5) {
      notBuilt++;
      continue;
    }
    routeData.push({ rel, stops, trackWays });
  }
  if (unnamedStops) warnings.push({ level: 'warning', message: `${unnamedStops} stop(s) have no name in OSM. They were named "Unnamed station".` });

  // Which line each route belongs to (route_master, or ref; BRT by network).
  const groupKeyOf = (rd: { rel: OsmRel }) => {
    const t = rd.rel.tags ?? {};
    // Bus rapid transit (e.g. İstanbul Metrobüs) runs many overlapping services on one corridor:
    // show it as one line per network, with branches only where it reaches new stops.
    if (t.route === 'bus') return { key: `brt:${normalizeName(t.network || 'brt')}`, master: undefined };
    const m = routeToMaster.get(rd.rel.id);
    return { key: m ? `m${m.id}` : `r:${t.route}:${t.ref || t.name || rd.rel.id}`, master: m };
  };

  // ---- 2. cluster stops into stations — only within the same line ----
  // Different lines never share a station object, even with the same name: a transfer between
  // two lines is two stations (shown as an interchange link), as in reality. (this is what creates interchanges) ----
  const clusters: Cluster[] = [];
  const clustersByGroup = new Map<string, Cluster[]>();
  const clusterFor = (s: StopRef, group: string): Cluster => {
    const pool = clustersByGroup.get(group) ?? [];
    clustersByGroup.set(group, pool);
    const norm = s.name ? normalizeName(s.name) : '';
    let best: Cluster | null = null;
    let bestD = Infinity;
    for (const c of pool) {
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
    pool.push(c);
    return c;
  };
  const routeStationIds = new Map<number, string[]>();
  /** Original stop positions (on the track) aligned with routeStationIds; used for routing. */
  const routeStopCoords = new Map<number, LngLat[]>();
  let trimmedRoutes = 0;
  let fixedJumps = 0;
  for (const rd of routeData) {
    const ids: string[] = [];
    const pos: LngLat[] = [];
    for (const st of rd.stops) {
      const c = clusterFor(st, groupKeyOf(rd).key);
      if (ids[ids.length - 1] !== c.id) {
        ids.push(c.id);
        pos.push(st.coord);
      }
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
      dbg(`twice: ${rd.rel.tags?.name} cut at ${cut}/${ids.length} (${clusters.find((c) => c.id === ids[cut])?.name})`);
      ids.length = cut;
      pos.length = cut;
      trimmedRoutes++;
    }
    routeStationIds.set(rd.rel.id, ids);
    routeStopCoords.set(rd.rel.id, pos);
  }
  if (notBuilt) warnings.push({ level: 'info', message: `${notBuilt} route(s) run on proposed or under-construction track and were not imported.` });
  const reportJumps = () => fixedJumps && warnings.push({ level: 'info', message: `${fixedJumps} stop(s) were out of order in OSM (they made long jumps) and were left out. Add them back with the Station tool if needed.` });
  let addedFromNodes = 0;
  let reordered = 0;
  if (skippedPlanned) warnings.push({ level: 'info', message: `${skippedPlanned} planned or under-construction route(s) were not imported.` });
  if (trimmedRoutes) warnings.push({ level: 'info', message: `${trimmedRoutes} route(s) repeat stops in OSM (both directions, or stops and platforms listed separately); each stop was used once.` });
  // Unnamed stations take the name of a station node right next to them. Positions stay on the
  // line's own stop, so stations of different lines keep their real, separate places.
  for (const c of clusters) {
    if (c.name) continue;
    const sn = stationNodes.find((n) => haversine(coordOf(n), c.coord) < 150);
    if (sn?.tags?.name) {
      c.name = sn.tags.name;
      c.norm = normalizeName(sn.tags.name);
      c.osm.add(`node/${sn.id}`);
    }
  }

  // Stops of every line, to recognise station points that belong to another line.
  const stopsByGroup = new Map<string, StopRef[]>();
  for (const rd of routeData) {
    const k = groupKeyOf(rd).key;
    stopsByGroup.set(k, [...(stopsByGroup.get(k) ?? []), ...rd.stops]);
  }
  const modeOk = (n: OsmNode, type: LineType) => {
    const t = n.tags ?? {};
    if (type === 'tram') return t.railway === 'tram_stop' || t.tram === 'yes';
    if (type === 'metro' || type === 'light_rail') return (t.railway === 'station' && /subway|light_rail/.test(t.station ?? '')) || t.subway === 'yes' || t.light_rail === 'yes';
    if (type === 'rail') return ((t.railway === 'station' || t.railway === 'halt') && !t.station) || t.train === 'yes';
    return false;
  };
  /** Station points on this line's track, between its terminals, that the route relation lacks. */
  const missingStopsOnTrack = (
    pos: LngLat[], along: number[], dist: Float64Array, graph: TrackGraph, type: LineType, groupKey: string, groupNorms: Set<string>,
  ) => {
    const out: { name: string; coord: LngLat; osm: string; along: number }[] = [];
    const known = new Set(groupNorms);
    const lo = Math.min(...along) + 100;
    const hi = Math.max(...along) - 100;
    for (const sn of stationNodes) {
      if (!modeOk(sn, type)) continue;
      const norm = normalizeName(sn.tags?.name ?? '');
      if (!norm || known.has(norm)) continue;
      const c = coordOf(sn);
      if (pos.some((p) => haversine(p, c) < 150) || out.some((o) => haversine(o.coord, c) < 150)) continue;
      let otherLine = false;
      for (const [k, stops] of stopsByGroup) {
        if (k !== groupKey && stops.some((st) => haversine(st.coord, c) < 300 && normalizeName(st.name) === norm)) { otherLine = true; break; }
      }
      if (otherLine) continue;
      const near = graph.nearest(c);
      if (!near || near.d > 25) continue;
      const a = dist[near.v];
      if (!(a > lo && a < hi)) continue;
      known.add(norm);
      out.push({ name: sn.tags!.name, coord: c, osm: `node/${sn.id}`, along: a });
    }
    return out;
  };

  // ---- 3. group routes into lines ----
  const groups = new Map<string, { master?: OsmRel; routes: RouteData[] }>();
  for (const rd of routeData) {
    const { key, master: m } = groupKeyOf(rd);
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
    const brtWord = g.routes.map((r) => /^(metrob\S*)/i.exec(r.rel.tags?.name ?? '')?.[1]).find(Boolean);
    const baseName = type === 'brt' && (brtWord || network0)
      ? (brtWord || network0)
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
    // One track graph per line from every variant's ways (better connectivity than any single relation).
    const graph = new TrackGraph(g.routes.flatMap((r) => r.trackWays));
    const groupKey = groupKeyOf(g.routes[0]).key;
    const groupNorms = new Set(
      g.routes.flatMap((r) => routeStationIds.get(r.rel.id)!.map((id) => clusters.find((c) => c.id === id)?.norm ?? '')),
    );
    for (const rd of g.routes) {
      let ids = routeStationIds.get(rd.rel.id)!;
      let pos = routeStopCoords.get(rd.rel.id)!;
      const loop = ids.length > 3 && ids[0] === ids[ids.length - 1];
      if (!loop && type !== 'brt' && ids.length >= 2) {
        const own = new TrackGraph(rd.trackWays);
        const at = alongTrack(pos, own);
        if (at) {
          // Station points on this route's own track that the relation forgot (e.g. a tram stop).
          const extra = type === 'tram' || type === 'metro' || type === 'light_rail'
            ? missingStopsOnTrack(pos, at.along, at.dist, own, type, groupKey, groupNorms)
            : [];
          addedFromNodes += extra.length;
          if (extra.length) dbg(`added to ${rd.rel.tags?.name}: ${extra.map((e) => e.name).join(', ')}`);
          let baseIds = ids.slice();
          let basePos = pos.slice();
          for (const e of extra) {
            const c = clusterFor({ name: e.name, coord: e.coord, osm: e.osm }, groupKey);
            // cheapest insertion into the relation's own order
            let best = basePos.length;
            let bestCost = Infinity;
            for (let i = 0; i <= basePos.length; i++) {
              const prev = basePos[i - 1];
              const next = basePos[i];
              const cost = (prev ? haversine(prev, e.coord) : 0) + (next ? haversine(e.coord, next) : 0) - (prev && next ? haversine(prev, next) : 0);
              if (cost < bestCost) { bestCost = cost; best = i; }
            }
            baseIds.splice(best, 0, c.id);
            basePos.splice(best, 0, e.coord);
            ids = [...ids, c.id];
            pos = [...pos, e.coord];
            at.along.push(e.along);
          }
          // Track order fixes stops listed out of order — used only when it gives a shorter line.
          const order = at.along.map((_, i) => i).sort((x, y) => at.along[x] - at.along[y]);
          if (order.indexOf(0) > order.length / 2) order.reverse();
          const trackIds = order.map((i) => ids[i]);
          const trackPos = order.map((i) => pos[i]);
          const pathLen = (p: LngLat[]) => p.slice(1).reduce((acc, q, i) => acc + haversine(p[i], q), 0);
          if (pathLen(trackPos) < pathLen(basePos) * 0.9) {
            baseIds = trackIds;
            basePos = trackPos;
            reordered++;
          }
          ids = baseIds;
          pos = basePos;
          for (let i = ids.length - 1; i > 0; i--) if (ids[i] === ids[i - 1]) { ids.splice(i, 1); pos.splice(i, 1); }
        }
      }
      const before = ids.slice();
      fixedJumps += cleanSequence(ids, pos);
      // Circular routes (roundtrip=yes) end next to where they start: close the loop.
      if (rd.rel.tags?.roundtrip === 'yes' && ids.length > 2 && ids[0] !== ids[ids.length - 1] && haversine(pos[0], pos[pos.length - 1]) < 1500) {
        ids.push(ids[0]);
        pos.push(pos[0]);
      }
      if (before.length !== ids.length) dbg(`jump removed in ${rd.rel.tags?.name}: ${before.filter((x) => !ids.includes(x)).map((x) => clusters.find((c) => c.id === x)?.name).join(', ')}`);
      routeStationIds.set(rd.rel.id, ids);
      routeStopCoords.set(rd.rel.id, pos);
    }
    const sorted = [...g.routes].sort(
      (a, b) => (routeStationIds.get(b.rel.id)!.length - routeStationIds.get(a.rel.id)!.length) || b.trackWays.length - a.trackWays.length,
    );
    const covered = new Set<string>();
    const chosen: { rd: RouteData; ids: string[]; pos: LngLat[] }[] = [];
    for (const rd of sorted) {
      let ids = routeStationIds.get(rd.rel.id)!;
      let pos = routeStopCoords.get(rd.rel.id)!;
      if (ids.length < 2) {
        warnings.push({ level: 'info', message: `Route "${rd.rel.tags?.name || rd.rel.id}" has fewer than 2 stops in OSM and was skipped.` });
        continue;
      }
      if (ids.every((id) => covered.has(id))) continue;
      if (chosen.length) {
        // A branch keeps only the part that leaves the main line, plus the junction station,
        // so it isn't drawn again alongside the shared section.
        const fresh = ids.map((id, i) => (covered.has(id) ? -1 : i)).filter((i) => i >= 0);
        const lo = Math.max(0, fresh[0] - 1);
        const hi = Math.min(ids.length - 1, fresh[fresh.length - 1] + 1);
        ids = ids.slice(lo, hi + 1);
        pos = pos.slice(lo, hi + 1);
        if (ids.length < 2) continue;
      }
      chosen.push({ rd, ids, pos });
      ids.forEach((id) => covered.add(id));
    }
    chosen.forEach(({ rd, ids, pos }, vi) => {
      const lineId = uid('ln');
      const { segVia, offTrack } = routeBetweenStops(pos, graph);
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

  reportJumps();
  if (reordered) warnings.push({ level: 'info', message: `${reordered} route(s) listed stops out of order in OSM; they were put back in track order.` });
  if (addedFromNodes) warnings.push({ level: 'info', message: `${addedFromNodes} stop(s) missing from OSM routes were added from station points on the track.` });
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

/** Routes that are drawn in OSM but not running yet (or anymore). */
function isNotInService(t: Record<string, string>): boolean {
  return (
    /^(proposed|planned|construction|disused|abandoned)$/i.test(t.state ?? '') ||
    'construction' in t || 'proposed' in t ||
    /\b(planned|proposed|under construction|inşaat|yapım aşamasında|planlanan)\b/i.test(t.name ?? '')
  );
}

/**
 * Remove stops that make the line jump far away and come back (mis-ordered members),
 * and loops whose closing segment is a long jump. Returns how many stops were removed.
 */
export function cleanSequence(ids: string[], pos: LngLat[]): number {
  let removed = 0;
  const gaps = () => pos.slice(1).map((p, i) => haversine(pos[i], p));
  const median = () => {
    const g = gaps().sort((a, b) => a - b);
    return g.length ? g[Math.floor(g.length / 2)] : 0;
  };
  // A loop that closes with a long jump is a mistake: open it.
  if (ids.length > 3 && ids[0] === ids[ids.length - 1]) {
    const close = haversine(pos[pos.length - 2], pos[0]);
    if (close > Math.max(3 * median(), 2500)) {
      ids.pop();
      pos.pop();
      removed++;
    }
  }
  // A stop far away from both neighbours, while the neighbours are close to each other.
  for (let changed = true; changed && ids.length > 2; ) {
    changed = false;
    const med = median();
    for (let i = 1; i < ids.length - 1; i++) {
      const ax = haversine(pos[i - 1], pos[i]);
      const xc = haversine(pos[i], pos[i + 1]);
      const ac = haversine(pos[i - 1], pos[i + 1]);
      if (ax + xc > 3 * ac + 1500 && Math.min(ax, xc) > Math.max(4 * med, 2000)) {
        ids.splice(i, 1);
        pos.splice(i, 1);
        removed++;
        changed = true;
        break;
      }
    }
  }
  // An end stop far beyond the rest of the line.
  for (const end of [0, -1]) {
    if (ids.length < 4) break;
    const med = median();
    const d = end === 0 ? haversine(pos[0], pos[1]) : haversine(pos[pos.length - 2], pos[pos.length - 1]);
    if (d > Math.max(6 * med, 5000)) {
      if (end === 0) { ids.shift(); pos.shift(); } else { ids.pop(); pos.pop(); }
      removed++;
    }
  }
  // Removing stops can leave the same station twice in a row.
  for (let i = ids.length - 1; i > 0; i--) if (ids[i] === ids[i - 1]) { ids.splice(i, 1); pos.splice(i, 1); }
  return removed;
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
