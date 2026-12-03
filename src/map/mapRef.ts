import type { Map as MLMap } from 'maplibre-gl';
import { bboxOf } from '../lib/geo';
import type { LngLat, Network } from '../network/types';

/** The single live map instance, so non-map UI (search, lists) can move the camera. */
let current: MLMap | null = null;
/** Space covered by floating UI at the bottom (mobile bottom sheet), in px. */
let bottomInset = 0;
export const setBottomInset = (px: number) => (bottomInset = px);
export const setMapInstance = (m: MLMap | null) => {
  current = m;
  (window as unknown as { __metroverseMap: MLMap | null }).__metroverseMap = m;
};
export const getMap = () => current;

export function flyTo(center: LngLat, zoom?: number) {
  current?.flyTo({ center, zoom: zoom ?? Math.max(current.getZoom(), 14), speed: 1.6, padding: { top: 0, left: 0, right: 0, bottom: bottomInset } });
}

export function fitBbox(b: [number, number, number, number], maxZoom = 15) {
  current?.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: fitPadding(), maxZoom, duration: 900 });
}

export function fitNetwork(net: Network, lineId?: string) {
  const pts: LngLat[] = [];
  const ids = lineId ? net.lines[lineId]?.stationIds ?? [] : Object.keys(net.stations);
  for (const id of ids) {
    const s = net.stations[id];
    if (s) pts.push(s.coord);
  }
  const b = bboxOf(pts);
  if (b) fitBbox(b);
}

/** Padding that keeps content clear of the floating UI on each layout. */
export function fitPadding() {
  const w = window.innerWidth;
  if (w < 768 || window.innerHeight < 500) return { top: 80, bottom: Math.max(90, bottomInset + 20), left: 24, right: 24 };
  if (w < 1280) return { top: 90, bottom: 60, left: 40, right: 40 };
  return { top: 90, bottom: 60, left: 320, right: 340 };
}
