import type { LngLat } from '../network/types';

const R = 6371008.8; // mean Earth radius, metres
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversine(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function polylineLength(coords: LngLat[]): number {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

/** Local equirectangular projection to metres around a reference latitude (good for city scale). */
function toXY(p: LngLat, refLat: number): [number, number] {
  return [rad(p[0]) * R * Math.cos(rad(refLat)), rad(p[1]) * R];
}

export interface PolylineProjection {
  /** Index of the polyline segment (between coords[i] and coords[i+1]). */
  index: number;
  /** 0..1 position along that segment. */
  t: number;
  /** Distance from the point to the polyline, metres. */
  distance: number;
  /** Distance along the polyline from its start, metres (approx). */
  along: number;
  point: LngLat;
}

/** Closest point on a polyline to `p`. */
export function projectOnPolyline(p: LngLat, coords: LngLat[]): PolylineProjection | null {
  if (coords.length === 0) return null;
  if (coords.length === 1) {
    return { index: 0, t: 0, distance: haversine(p, coords[0]), along: 0, point: coords[0] };
  }
  const refLat = p[1];
  const P = toXY(p, refLat);
  let best: PolylineProjection | null = null;
  let along = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const A = toXY(coords[i], refLat);
    const B = toXY(coords[i + 1], refLat);
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const X = A[0] + t * dx;
    const Y = A[1] + t * dy;
    const dist = Math.hypot(P[0] - X, P[1] - Y);
    const segLen = Math.sqrt(len2);
    if (!best || dist < best.distance) {
      best = {
        index: i,
        t,
        distance: dist,
        along: along + t * segLen,
        point: [
          coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
          coords[i][1] + t * (coords[i + 1][1] - coords[i][1]),
        ],
      };
    }
    along += segLen;
  }
  return best;
}

/** Slice of a polyline strictly between two projections (exclusive of the projected endpoints). */
export function sliceBetween(coords: LngLat[], a: PolylineProjection, b: PolylineProjection): LngLat[] {
  if (a.along <= b.along) {
    const out: LngLat[] = [];
    for (let i = a.index + 1; i <= b.index; i++) out.push(coords[i]);
    return out;
  }
  return sliceBetween(coords, b, a).reverse();
}

export function bboxOf(points: LngLat[]): [number, number, number, number] | null {
  if (!points.length) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of points) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

export function formatKm(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}
