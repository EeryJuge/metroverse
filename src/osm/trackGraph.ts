/**
 * Track routing that does not trust the order of ways in an OSM route relation.
 *
 * Real relations often list ways out of order, include both directions' tracks,
 * or have small gaps. Instead of stitching ways one after another, all track ways
 * become a graph and the line between two consecutive stops follows the shortest
 * path on that graph.
 */
import { haversine } from '../lib/geo';
import type { LngLat } from '../network/types';

const SNAP_GAP = 30; // m — join way ends that don't share a node but are this close
const MAX_STOP_OFFSET = 400; // m — a stop further than this from any track gets a straight segment

export class TrackGraph {
  readonly pts: LngLat[] = [];
  private index = new Map<string, number>();
  private adj: { to: number; w: number }[][] = [];

  constructor(ways: LngLat[][]) {
    const ends: number[] = [];
    const wayOf: number[] = [];
    ways.forEach((w, wi) => {
      let prev = -1;
      for (const p of w) {
        const v = this.vertex(p);
        if (wayOf[v] === undefined) wayOf[v] = wi;
        if (prev >= 0 && prev !== v) this.edge(prev, v);
        prev = v;
      }
      if (w.length) {
        ends.push(this.vertex(w[0]), this.vertex(w[w.length - 1]));
      }
    });
    // Bridge small gaps between ways that should touch but don't share a node.
    for (const e of ends) {
      if (this.adj[e].length > 1) continue; // already connected through
      let best = -1;
      let bestD = SNAP_GAP;
      for (let v = 0; v < this.pts.length; v++) {
        if (v === e || wayOf[v] === wayOf[e]) continue;
        const d = haversine(this.pts[e], this.pts[v]);
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      if (best >= 0) this.edge(e, best);
    }
  }

  get size() {
    return this.pts.length;
  }

  private vertex(p: LngLat): number {
    const k = `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
    let v = this.index.get(k);
    if (v === undefined) {
      v = this.pts.length;
      this.pts.push(p);
      this.adj.push([]);
      this.index.set(k, v);
    }
    return v;
  }

  private edge(a: number, b: number) {
    const w = haversine(this.pts[a], this.pts[b]);
    this.adj[a].push({ to: b, w });
    this.adj[b].push({ to: a, w });
  }

  nearest(p: LngLat): { v: number; d: number } | null {
    let v = -1;
    let d = Infinity;
    for (let i = 0; i < this.pts.length; i++) {
      const di = haversine(p, this.pts[i]);
      if (di < d) {
        d = di;
        v = i;
      }
    }
    return v < 0 ? null : { v, d };
  }

  /** Shortest track distance from vertex `a` to every vertex (Infinity = unreachable). */
  distancesFrom(a: number): Float64Array {
    const dist = new Float64Array(this.pts.length).fill(Infinity);
    dist[a] = 0;
    const heap = new MinHeap();
    heap.push(0, a);
    while (heap.size) {
      const [d, u] = heap.pop()!;
      if (d > dist[u]) continue;
      for (const { to, w } of this.adj[u]) {
        const nd = d + w;
        if (nd < dist[to]) {
          dist[to] = nd;
          heap.push(nd, to);
        }
      }
    }
    return dist;
  }

  /** Dijkstra; returns vertex coordinates from a to b inclusive, or null if unreachable. */
  path(a: number, b: number, limit: number): LngLat[] | null {
    if (a === b) return [this.pts[a]];
    const dist = new Map<number, number>([[a, 0]]);
    const prev = new Map<number, number>();
    const heap = new MinHeap();
    heap.push(0, a);
    while (heap.size) {
      const [d, u] = heap.pop()!;
      if (u === b) break;
      if (d > (dist.get(u) ?? Infinity) || d > limit) continue;
      for (const { to, w } of this.adj[u]) {
        const nd = d + w;
        if (nd < (dist.get(to) ?? Infinity)) {
          dist.set(to, nd);
          prev.set(to, u);
          heap.push(nd, to);
        }
      }
    }
    if (!prev.has(b)) return null;
    const out: LngLat[] = [];
    for (let v: number | undefined = b; v !== undefined; v = prev.get(v)) {
      out.push(this.pts[v]);
      if (v === a) break;
    }
    return out.reverse();
  }
}

class MinHeap {
  private a: [number, number][] = [];
  get size() {
    return this.a.length;
  }
  push(k: number, v: number) {
    const a = this.a;
    a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] | undefined {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Geometry between each pair of consecutive stops, following the track graph.
 * Returns intermediate points for each segment ([] = straight) and how many fell back.
 */
export function routeBetweenStops(stops: LngLat[], graph: TrackGraph): { segVia: LngLat[][]; offTrack: number } {
  const segVia: LngLat[][] = [];
  let offTrack = 0;
  if (graph.size < 2) return { segVia: stops.slice(1).map(() => []), offTrack: 0 };
  const snapped = stops.map((s) => graph.nearest(s));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = snapped[i];
    const b = snapped[i + 1];
    if (!a || !b || a.d > MAX_STOP_OFFSET || b.d > MAX_STOP_OFFSET) {
      segVia.push([]);
      offTrack++;
      continue;
    }
    const direct = haversine(stops[i], stops[i + 1]);
    // A track path much longer than the straight distance means a wrong turn (depot, other branch).
    const limit = Math.max(direct * 4, direct + 3000);
    let p = graph.path(a.v, b.v, limit);
    if (!p) {
      // The nearest track point may sit on a disconnected piece (e.g. the other direction's
      // track). Retry with the closest point that is actually reachable along the track.
      const dist = graph.distancesFrom(a.v);
      let best = -1;
      let bestD = MAX_STOP_OFFSET;
      for (let v = 0; v < graph.size; v++) {
        if (!Number.isFinite(dist[v]) || dist[v] > limit) continue;
        const dv = haversine(stops[i + 1], graph.pts[v]);
        if (dv < bestD) { bestD = dv; best = v; }
      }
      if (best >= 0) {
        p = graph.path(a.v, best, limit);
        if (p) snapped[i + 1] = { v: best, d: bestD };
      }
    }
    if (!p || p.length < 2) {
      segVia.push([]);
      offTrack++;
      continue;
    }
    segVia.push(p);
  }
  return { segVia, offTrack };
}

/**
 * Position of each point along the track, measured from one terminal (metres), or null when
 * the points are not all on one connected track.
 */
export function alongTrack(points: LngLat[], graph: TrackGraph, maxOffset = MAX_STOP_OFFSET): { along: number[]; dist: Float64Array } | null {
  if (graph.size < 2 || points.length < 2) return null;
  const snapped = points.map((p) => graph.nearest(p));
  if (snapped.some((s) => !s || s.d > maxOffset)) return null;
  const d0 = graph.distancesFrom(snapped[0]!.v);
  if (snapped.some((s) => !Number.isFinite(d0[s!.v]))) return null;
  let far = 0;
  snapped.forEach((s, i) => { if (d0[s!.v] > d0[snapped[far]!.v]) far = i; });
  const dT = graph.distancesFrom(snapped[far]!.v);
  return { along: snapped.map((s) => dT[s!.v]), dist: dT };
}
