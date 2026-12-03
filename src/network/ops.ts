/**
 * Pure, immutable editing operations on a Network.
 * Every function returns a new Network (or the same object when nothing changed),
 * which keeps undo/redo trivial and React/Zustand updates cheap.
 */
import { haversine, projectOnPolyline } from '../lib/geo';
import { uid } from '../lib/id';
import { normalizeName } from '../lib/text';
import type { Line, LngLat, Network, Segment, Station } from './types';

export const LINE_PALETTE = [
  '#e6261f', '#0a5cff', '#00a05a', '#ffb400', '#8e44ad', '#ff7a00',
  '#00a3c4', '#e0479e', '#6d4c41', '#7cb342', '#3949ab', '#c62828',
];

// ---------- helpers ----------

export const isLoop = (line: Line) =>
  line.stationIds.length > 2 && line.stationIds[0] === line.stationIds[line.stationIds.length - 1];

export function segmentCoords(net: Network, seg: Segment): LngLat[] | null {
  const a = net.stations[seg.from];
  const b = net.stations[seg.to];
  if (!a || !b) return null;
  return [a.coord, ...seg.via, b.coord];
}

/** Rebuild the segment list for a station sequence, reusing geometry of existing segments. */
export function buildSegments(
  stationIds: string[],
  old: Segment[],
  overrides?: Map<string, LngLat[]>,
): Segment[] {
  const lookup = new Map<string, Segment>();
  for (const s of old) lookup.set(`${s.from}>${s.to}`, s);
  const out: Segment[] = [];
  for (let i = 0; i < stationIds.length - 1; i++) {
    const from = stationIds[i];
    const to = stationIds[i + 1];
    const key = `${from}>${to}`;
    const ov = overrides?.get(key);
    if (ov) {
      out.push({ id: uid('seg'), from, to, via: ov });
      continue;
    }
    const same = lookup.get(key);
    if (same) {
      out.push(same);
      continue;
    }
    const rev = lookup.get(`${to}>${from}`);
    out.push({ id: uid('seg'), from, to, via: rev ? [...rev.via].reverse() : [] });
  }
  return out;
}

/** Remove consecutive duplicate station ids (e.g. after a deletion). */
function collapse(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) if (out[out.length - 1] !== id) out.push(id);
  // A "loop" of only two distinct stations is not meaningful.
  if (out.length === 3 && out[0] === out[2]) out.pop();
  return out;
}

const withLine = (net: Network, line: Line): Network => ({
  ...net,
  lines: { ...net.lines, [line.id]: line },
});

const withStation = (net: Network, st: Station): Network => ({
  ...net,
  stations: { ...net.stations, [st.id]: st },
});

export function nextLineColor(net: Network): string {
  const used = new Set(Object.values(net.lines).map((l) => l.color.toLowerCase()));
  return LINE_PALETTE.find((c) => !used.has(c)) ?? LINE_PALETTE[net.lineOrder.length % LINE_PALETTE.length];
}

export function nextLineNumber(net: Network): string {
  const used = new Set(Object.values(net.lines).map((l) => l.number.toUpperCase()));
  for (let i = 1; i < 1000; i++) if (!used.has(`M${i}`)) return `M${i}`;
  return `L${net.lineOrder.length + 1}`;
}

export function nextStationName(net: Network): string {
  const used = new Set(Object.values(net.stations).map((s) => s.name));
  for (let i = 1; ; i++) if (!used.has(`Station ${i}`)) return `Station ${i}`;
}

// ---------- stations ----------

export function addStation(
  net: Network,
  coord: LngLat,
  props: Partial<Omit<Station, 'id' | 'coord'>> = {},
): { net: Network; id: string } {
  const id = uid('st');
  const st: Station = { id, name: props.name ?? nextStationName(net), coord, type: props.type ?? 'standard', ...props };
  return { net: withStation(net, st), id };
}

export function moveStation(net: Network, id: string, coord: LngLat): Network {
  const st = net.stations[id];
  if (!st) return net;
  return withStation(net, { ...st, coord });
}

export function updateStation(net: Network, id: string, patch: Partial<Omit<Station, 'id'>>): Network {
  const st = net.stations[id];
  if (!st) return net;
  return withStation(net, { ...st, ...patch });
}

/** Delete a station everywhere; neighbouring segments are merged and keep their geometry. */
export function deleteStation(net: Network, id: string): Network {
  if (!net.stations[id]) return net;
  const lines = { ...net.lines };
  for (const line of Object.values(net.lines)) {
    if (!line.stationIds.includes(id)) continue;
    lines[line.id] = removeStationFromLine(line, id);
  }
  const stations = { ...net.stations };
  delete stations[id];
  return { ...net, lines, stations };
}

function removeStationFromLine(line: Line, id: string): Line {
  const ids = line.stationIds;
  const loop = isLoop(line);
  const overrides = new Map<string, LngLat[]>();
  // Work on the open sequence for loops so the closing segment is handled like the others.
  const seq = loop ? ids.slice(0, -1) : ids.slice();
  const segs = line.segments;
  const n = seq.length;
  const keep: string[] = [];
  for (let i = 0; i < n; i++) {
    if (seq[i] !== id) keep.push(seq[i]);
  }
  // Merge geometry around each removed occurrence.
  for (let i = 0; i < n; i++) {
    if (seq[i] !== id) continue;
    const prevIdx = loop ? (i - 1 + n) % n : i - 1;
    const nextIdx = loop ? (i + 1) % n : i + 1;
    if (prevIdx < 0 || nextIdx >= n) continue; // terminal: segment simply disappears
    const before = segs[prevIdx]; // prev → id
    const after = segs[i]; // id → next
    if (!before || !after) continue;
    if (seq[prevIdx] === id || seq[nextIdx] === id) continue;
    overrides.set(`${seq[prevIdx]}>${seq[nextIdx]}`, [...before.via, ...after.via]);
  }
  const newIds = collapse(loop && keep.length > 2 ? [...keep, keep[0]] : keep);
  return { ...line, stationIds: newIds, segments: buildSegments(newIds, line.segments, overrides) };
}

// ---------- lines ----------

export function createLine(
  net: Network,
  props: Partial<Omit<Line, 'id' | 'segments'>> = {},
): { net: Network; id: string } {
  const id = uid('ln');
  const number = props.number ?? nextLineNumber(net);
  const stationIds = props.stationIds ?? [];
  const line: Line = {
    id,
    name: props.name ?? `Line ${number}`,
    number,
    color: props.color ?? nextLineColor(net),
    type: props.type ?? 'metro',
    stationIds,
    segments: buildSegments(stationIds, []),
    osmRefs: props.osmRefs,
  };
  return { net: { ...withLine(net, line), lineOrder: [...net.lineOrder, id] }, id };
}

export function updateLine(net: Network, id: string, patch: Partial<Omit<Line, 'id' | 'segments' | 'stationIds'>>): Network {
  const line = net.lines[id];
  if (!line) return net;
  return withLine(net, { ...line, ...patch });
}

export function deleteLine(net: Network, id: string, removeOrphans = false): Network {
  const line = net.lines[id];
  if (!line) return net;
  const lines = { ...net.lines };
  delete lines[id];
  let out: Network = { ...net, lines, lineOrder: net.lineOrder.filter((l) => l !== id) };
  if (removeOrphans) {
    const used = stationLineMap(out);
    const stations = { ...out.stations };
    for (const sid of line.stationIds) if (!used.has(sid)) delete stations[sid];
    out = { ...out, stations };
  }
  return out;
}

export type AppendResult = 'appended' | 'loop' | 'ignored';

/** Add a station to one end of a line. Tapping the opposite terminal closes a loop. */
export function appendToLine(
  net: Network,
  lineId: string,
  stationId: string,
  atStart = false,
): { net: Network; result: AppendResult } {
  const line = net.lines[lineId];
  if (!line || !net.stations[stationId]) return { net, result: 'ignored' };
  const ids = line.stationIds;
  if (isLoop(line)) return { net, result: 'ignored' };
  const end = atStart ? ids[0] : ids[ids.length - 1];
  if (end === stationId) return { net, result: 'ignored' };
  const other = atStart ? ids[ids.length - 1] : ids[0];
  let result: AppendResult = 'appended';
  if (ids.length >= 3 && other === stationId) {
    result = 'loop';
  } else if (ids.includes(stationId)) {
    // Visiting the same station twice on one line (other than closing a loop) is not supported.
    return { net, result: 'ignored' };
  }
  const newIds = atStart ? [stationId, ...ids] : [...ids, stationId];
  return {
    net: withLine(net, { ...line, stationIds: newIds, segments: buildSegments(newIds, line.segments) }),
    result,
  };
}

/** Insert a station into segment `segIndex` of a line, splitting its geometry at the closest point. */
export function insertIntoSegment(net: Network, lineId: string, segIndex: number, stationId: string): Network {
  const line = net.lines[lineId];
  const st = net.stations[stationId];
  if (!line || !st) return net;
  const seg = line.segments[segIndex];
  if (!seg || seg.from === stationId || seg.to === stationId) return net;
  if (line.stationIds.includes(stationId)) return net;
  const coords = segmentCoords(net, seg);
  let viaA: LngLat[] = [];
  let viaB: LngLat[] = [];
  if (coords && seg.via.length) {
    const p = projectOnPolyline(st.coord, coords);
    if (p) {
      // coords = [from, ...via, to]; via index k is coords index k+1
      viaA = seg.via.slice(0, p.index);
      viaB = seg.via.slice(p.index);
    }
  }
  const ids = [...line.stationIds];
  ids.splice(segIndex + 1, 0, stationId);
  const overrides = new Map<string, LngLat[]>([
    [`${seg.from}>${stationId}`, viaA],
    [`${stationId}>${seg.to}`, viaB],
  ]);
  const segments = buildSegments(ids, line.segments.filter((s) => s !== seg), overrides);
  return withLine(net, { ...line, stationIds: ids, segments });
}

export function reverseLine(net: Network, id: string): Network {
  const line = net.lines[id];
  if (!line) return net;
  const ids = [...line.stationIds].reverse();
  return withLine(net, { ...line, stationIds: ids, segments: buildSegments(ids, line.segments) });
}

/** Straighten a segment (drop its intermediate geometry). */
export function straightenSegment(net: Network, lineId: string, segIndex: number): Network {
  const line = net.lines[lineId];
  const seg = line?.segments[segIndex];
  if (!line || !seg || !seg.via.length) return net;
  const segments = line.segments.map((s, i) => (i === segIndex ? { ...s, via: [] } : s));
  return withLine(net, { ...line, segments });
}

/**
 * Remove one segment. End segments drop the terminal station from the line;
 * a middle segment splits the line in two; a loop is opened at that segment.
 */
export function removeSegment(net: Network, lineId: string, segIndex: number): { net: Network; newLineId?: string } {
  const line = net.lines[lineId];
  if (!line || !line.segments[segIndex]) return { net };
  const ids = line.stationIds;
  if (isLoop(line)) {
    const open = ids.slice(0, -1);
    const start = (segIndex + 1) % open.length;
    const rotated = [...open.slice(start), ...open.slice(0, start)];
    return { net: withLine(net, { ...line, stationIds: rotated, segments: buildSegments(rotated, line.segments) }) };
  }
  const last = ids.length - 2;
  if (segIndex === 0 || segIndex === last) {
    const newIds = segIndex === 0 ? ids.slice(1) : ids.slice(0, -1);
    const finalIds = newIds.length === 1 && ids.length === 2 ? [] : newIds;
    return { net: withLine(net, { ...line, stationIds: finalIds, segments: buildSegments(finalIds, line.segments) }) };
  }
  const a = ids.slice(0, segIndex + 1);
  const b = ids.slice(segIndex + 1);
  let out = withLine(net, { ...line, stationIds: a, segments: buildSegments(a, line.segments) });
  const created = createLine(out, {
    name: `${line.name} (2)`,
    number: `${line.number}'`,
    color: line.color,
    type: line.type,
    stationIds: b,
  });
  out = created.net;
  const nl = out.lines[created.id];
  out = withLine(out, { ...nl, segments: buildSegments(b, line.segments) });
  // Keep the new line right after the original in the list.
  const order = out.lineOrder.filter((x) => x !== created.id);
  order.splice(order.indexOf(lineId) + 1, 0, created.id);
  return { net: { ...out, lineOrder: order }, newLineId: created.id };
}

export function moveLineInOrder(net: Network, id: string, dir: -1 | 1): Network {
  const i = net.lineOrder.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= net.lineOrder.length) return net;
  const order = [...net.lineOrder];
  [order[i], order[j]] = [order[j], order[i]];
  return { ...net, lineOrder: order };
}

// ---------- derived data ----------

/** stationId → ids of lines that serve it (in line order). */
export function stationLineMap(net: Network): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const lid of net.lineOrder) {
    const line = net.lines[lid];
    if (!line) continue;
    for (const sid of new Set(line.stationIds)) {
      const arr = map.get(sid);
      if (arr) arr.push(lid);
      else map.set(sid, [lid]);
    }
  }
  return map;
}

export function terminalStationIds(net: Network): Set<string> {
  const out = new Set<string>();
  for (const line of Object.values(net.lines)) {
    if (line.stationIds.length < 2 || isLoop(line)) continue;
    out.add(line.stationIds[0]);
    out.add(line.stationIds[line.stationIds.length - 1]);
  }
  return out;
}

export function lineLength(net: Network, line: Line): number {
  let d = 0;
  for (const seg of line.segments) {
    const c = segmentCoords(net, seg);
    if (!c) continue;
    for (let i = 1; i < c.length; i++) d += haversine(c[i - 1], c[i]);
  }
  return d;
}

/** Find the nearest station within `maxMeters` (used for snapping). */
export function nearestStation(net: Network, p: LngLat, maxMeters: number): Station | null {
  let best: Station | null = null;
  let bestD = maxMeters;
  for (const st of Object.values(net.stations)) {
    const d = haversine(p, st.coord);
    if (d < bestD) {
      bestD = d;
      best = st;
    }
  }
  return best;
}

/**
 * Add another network (e.g. a fresh OSM import of trams) to this one.
 * Stations with the same name nearby (or practically at the same spot) become one shared station.
 */
export function mergeNetworks(base: Network, incoming: Network): { net: Network; addedLines: number; sharedStations: number } {
  const stations = { ...base.stations };
  const lines = { ...base.lines };
  const lineOrder = [...base.lineOrder];
  const remap = new Map<string, string>();
  const shared = 0;
  // Imported stations stay separate from existing ones (transfers are linked, not merged).
  for (const st of Object.values(incoming.stations)) {
    const id = stations[st.id] ? uid('st') : st.id;
    stations[id] = { ...st, id };
    remap.set(st.id, id);
  }
  let added = 0;
  for (const lid of incoming.lineOrder) {
    const l = incoming.lines[lid];
    if (!l) continue;
    const ids = collapse(l.stationIds.map((x) => remap.get(x) ?? x));
    const oldSegs = l.segments.map((sg) => ({ ...sg, from: remap.get(sg.from) ?? sg.from, to: remap.get(sg.to) ?? sg.to }));
    const id = lines[lid] ? uid('ln') : lid;
    lines[id] = { ...l, id, stationIds: ids, segments: buildSegments(ids, oldSegs) };
    lineOrder.push(id);
    added++;
  }
  return { net: { stations, lines, lineOrder }, addedLines: added, sharedStations: shared };
}

/**
 * Merge station `removeId` into `keepId`: every line that used it now uses `keepId`
 * (turning them into one interchange). Track geometry of the touched segments is kept.
 */
export function mergeStations(net: Network, keepId: string, removeId: string): Network {
  if (keepId === removeId || !net.stations[keepId] || !net.stations[removeId]) return net;
  const lines = { ...net.lines };
  for (const line of Object.values(net.lines)) {
    if (!line.stationIds.includes(removeId)) continue;
    const ids = collapse(line.stationIds.map((x) => (x === removeId ? keepId : x)));
    const old = line.segments.map((sg) => ({ ...sg, from: sg.from === removeId ? keepId : sg.from, to: sg.to === removeId ? keepId : sg.to }));
    lines[line.id] = { ...line, stationIds: ids, segments: buildSegments(ids, old) };
  }
  const stations = { ...net.stations };
  const keep = stations[keepId];
  const gone = stations[removeId];
  stations[keepId] = { ...keep, osmRefs: keep.osmRefs || gone.osmRefs ? [...(keep.osmRefs ?? []), ...(gone.osmRefs ?? [])] : undefined };
  delete stations[removeId];
  return { ...net, lines, stations };
}

export interface TransferLink {
  a: string;
  b: string;
  distanceM: number;
}

const TRANSFER_SAME_NAME_M = 600;
const TRANSFER_ANY_NAME_M = 120;

/**
 * Walking transfers between stations of different lines: same name nearby, or practically
 * next to each other. Stations stay separate; this only links them.
 */
export function transferLinks(net: Network): TransferLink[] {
  const map = stationLineMap(net);
  const list = Object.values(net.stations)
    .filter((s) => map.has(s.id))
    .map((s) => ({ s, norm: normalizeName(s.name), lines: new Set(map.get(s.id)) }));
  const out: TransferLink[] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const A = list[i];
      const B = list[j];
      // quick reject (~0.01° ≈ 1 km)
      if (Math.abs(A.s.coord[1] - B.s.coord[1]) > 0.008 || Math.abs(A.s.coord[0] - B.s.coord[0]) > 0.011) continue;
      if ([...A.lines].every((l) => B.lines.has(l)) && [...B.lines].every((l) => A.lines.has(l))) continue;
      const d = haversine(A.s.coord, B.s.coord);
      const same = A.norm && A.norm === B.norm;
      if ((same && d < TRANSFER_SAME_NAME_M) || d < TRANSFER_ANY_NAME_M) out.push({ a: A.s.id, b: B.s.id, distanceM: d });
    }
  }
  return out;
}

/** Interchange groups: stations joined by shared lines or transfer links, serving ≥2 lines. */
export function interchangeGroups(net: Network, links = transferLinks(net)): string[][] {
  const map = stationLineMap(net);
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const l of links) parent.set(find(l.a), find(l.b));
  const groups = new Map<string, string[]>();
  for (const id of map.keys()) {
    const r = find(id);
    groups.set(r, [...(groups.get(r) ?? []), id]);
  }
  return [...groups.values()].filter((g) => new Set(g.flatMap((id) => map.get(id) ?? [])).size >= 2);
}
