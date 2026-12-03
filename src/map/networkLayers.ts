import type { ExpressionSpecification, Map as MLMap, GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, LineString, Point } from 'geojson';
import { segmentCoords, stationLineMap, terminalStationIds, transferLinks, type TransferLink } from '../network/ops';
import type { LngLat, Network } from '../network/types';
import { normalizeName } from '../lib/text';
import { LABEL_FONT } from './styles';

export const SRC = { segs: 'mv-segs', stations: 'mv-stations', original: 'mv-original', draft: 'mv-draft', transfers: 'mv-transfers' } as const;
export const STATION_LAYERS = ['mv-st-regular', 'mv-st-interchange', 'mv-st-orphan'];
export const SEGMENT_LAYERS = ['mv-seg'];

type SegProps = { lineId: string; segIndex: number; color: string; slot: number; type: string };
type StProps = { id: string; name: string; label: string; kind: 'regular' | 'interchange' | 'terminal' | 'orphan'; color: string; planned: number };

export function segmentsGeoJSON(net: Network): FeatureCollection<LineString, SegProps> {
  // Count how many lines run between each station pair so parallel lines can be offset side by side.
  const pairCount = new Map<string, string[]>();
  for (const lid of net.lineOrder) {
    const line = net.lines[lid];
    if (!line) continue;
    for (const s of line.segments) {
      const key = s.from < s.to ? `${s.from}|${s.to}` : `${s.to}|${s.from}`;
      const arr = pairCount.get(key) ?? [];
      if (!arr.includes(lid)) arr.push(lid);
      pairCount.set(key, arr);
    }
  }
  const features: FeatureCollection<LineString, SegProps>['features'] = [];
  for (const lid of net.lineOrder) {
    const line = net.lines[lid];
    if (!line) continue;
    line.segments.forEach((s, i) => {
      const coords = segmentCoords(net, s);
      if (!coords) return;
      const key = s.from < s.to ? `${s.from}|${s.to}` : `${s.to}|${s.from}`;
      const arr = pairCount.get(key)!;
      const n = arr.length;
      const idx = arr.indexOf(lid);
      const slot = n > 1 ? (idx - (n - 1) / 2) * (s.from < s.to ? 1 : -1) : 0;
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { lineId: lid, segIndex: i, color: line.color, slot, type: line.type },
      });
    });
  }
  return { type: 'FeatureCollection', features };
}

export function transfersGeoJSON(net: Network, links: TransferLink[]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: links.map((l) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [net.stations[l.a].coord, net.stations[l.b].coord] },
    })),
  };
}

export function stationsGeoJSON(net: Network, links: TransferLink[] = transferLinks(net)): FeatureCollection<Point, StProps> {
  const map = stationLineMap(net);
  const linked = new Set(links.flatMap((l) => [l.a, l.b]));
  // Stations of different services at the same spot (e.g. M1A and M1B at Yenikapı) are labelled once.
  const labelled: { norm: string; coord: [number, number] }[] = [];
  const labelFor = (name: string, coord: [number, number]) => {
    const norm = normalizeName(name);
    if (norm && labelled.some((l) => l.norm === norm && Math.abs(l.coord[0] - coord[0]) < 0.002 && Math.abs(l.coord[1] - coord[1]) < 0.0015)) return '';
    labelled.push({ norm, coord });
    return name;
  };
  const terminals = terminalStationIds(net);
  return {
    type: 'FeatureCollection',
    features: Object.values(net.stations).map((st) => {
      const lines = map.get(st.id) ?? [];
      const kind: StProps['kind'] = !lines.length
        ? 'orphan'
        : lines.length > 1 || linked.has(st.id)
          ? 'interchange'
          : terminals.has(st.id)
            ? 'terminal'
            : 'regular';
      return {
        type: 'Feature',
        id: undefined,
        geometry: { type: 'Point', coordinates: st.coord },
        properties: {
          id: st.id,
          name: st.name,
          label: labelFor(st.name, st.coord),
          kind,
          color: lines.length ? net.lines[lines[0]].color : '#8a8f98',
          planned: st.type === 'planned' ? 1 : 0,
        },
      };
    }),
  };
}

export function draftGeoJSON(from: LngLat | null, to: LngLat | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: from && to ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [from, to] } }] : [],
  };
}

const width = (k: number): ExpressionSpecification => [
  'interpolate', ['exponential', 1.4], ['zoom'], 8, 1.5 * k, 11, 3.5 * k, 14, 7 * k, 17, 11 * k,
];
/** Line width by mode: trams and funiculars thinner, commuter rail heavier. */
const typeFactor: ExpressionSpecification = ['match', ['get', 'type'], 'tram', 0.62, 'funicular', 0.62, 'brt', 0.85, 'rail', 1.2, 'light_rail', 0.85, 1];
const typedWidth = (k: number): ExpressionSpecification => [
  'interpolate', ['exponential', 1.4], ['zoom'],
  8, ['*', 1.5 * k, typeFactor], 11, ['*', 3.5 * k, typeFactor], 14, ['*', 7 * k, typeFactor], 17, ['*', 11 * k, typeFactor],
];
const stRadius = (k: number): ExpressionSpecification => [
  'interpolate', ['linear'], ['zoom'], 8, 2 * k, 11, 4 * k, 14, 7 * k, 17, 10 * k,
];

/** Add all METROVERSE sources/layers above the basemap. Idempotent. */
export function addNetworkLayers(map: MLMap) {
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
  for (const id of Object.values(SRC)) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty, tolerance: 0.2 });

  const add = (layer: Parameters<MLMap['addLayer']>[0]) => {
    if (!map.getLayer(layer.id)) map.addLayer(layer);
  };
  add({
    id: 'mv-original', type: 'line', source: SRC.original,
    layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
    paint: { 'line-color': ['get', 'color'], 'line-width': width(0.7), 'line-opacity': 0.45, 'line-dasharray': [1.5, 1.5] },
  });
  add({
    id: 'mv-seg-highlight', type: 'line', source: SRC.segs, filter: ['==', ['get', 'lineId'], ''],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': typedWidth(2.4), 'line-opacity': 0.28, 'line-offset': slotOffset() },
  });
  add({
    id: 'mv-seg', type: 'line', source: SRC.segs,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': typedWidth(1), 'line-offset': slotOffset() },
  });
  // Commuter rail: white dashes inside the line (classic railway look).
  add({
    id: 'mv-seg-rail', type: 'line', source: SRC.segs, filter: ['==', ['get', 'type'], 'rail'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': typedWidth(0.32), 'line-dasharray': [2.2, 2.2], 'line-offset': slotOffset() },
  });
  // BRT: a white centre stripe, like a dedicated lane.
  add({
    id: 'mv-seg-brt', type: 'line', source: SRC.segs, filter: ['==', ['get', 'type'], 'brt'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': typedWidth(0.22), 'line-offset': slotOffset() },
  });
  add({
    id: 'mv-seg-selected', type: 'line', source: SRC.segs,
    filter: ['all', ['==', ['get', 'lineId'], ''], ['==', ['get', 'segIndex'], -1]],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': width(0.35), 'line-dasharray': [1, 1.5], 'line-offset': slotOffset() },
  });
  add({
    id: 'mv-draft', type: 'line', source: SRC.draft,
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#14161a', 'line-width': 2.5, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.6 },
  });
  // Walking transfer between stations of different lines.
  add({
    id: 'mv-transfers', type: 'line', source: SRC.transfers,
    layout: { 'line-cap': 'round' },
    paint: {
      'line-color': '#14161a',
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 14, 5, 17, 8],
      'line-opacity': 0.85,
    },
  });
  add({
    id: 'mv-st-orphan', type: 'circle', source: SRC.stations, filter: ['==', ['get', 'kind'], 'orphan'],
    paint: {
      'circle-radius': stRadius(1), 'circle-color': '#ffffff', 'circle-stroke-color': '#8a8f98',
      'circle-stroke-width': 2.5, 'circle-opacity': 0.9,
    },
  });
  add({
    id: 'mv-st-regular', type: 'circle', source: SRC.stations, filter: ['in', ['get', 'kind'], ['literal', ['regular', 'terminal']]],
    paint: {
      'circle-radius': [
        'interpolate', ['linear'], ['zoom'],
        8, ['case', ['==', ['get', 'kind'], 'terminal'], 2.3, 1.8],
        11, ['case', ['==', ['get', 'kind'], 'terminal'], 4.6, 3.6],
        14, ['case', ['==', ['get', 'kind'], 'terminal'], 8, 6.3],
        17, ['case', ['==', ['get', 'kind'], 'terminal'], 11.5, 9],
      ],
      'circle-color': '#ffffff',
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 13, 3, 17, 4],
      'circle-stroke-opacity': ['case', ['==', ['get', 'planned'], 1], 0.45, 1],
    },
  });
  add({
    id: 'mv-st-interchange', type: 'circle', source: SRC.stations, filter: ['==', ['get', 'kind'], 'interchange'],
    paint: {
      'circle-radius': stRadius(1.45),
      'circle-color': '#ffffff',
      'circle-stroke-color': '#14161a',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 13, 3.5, 17, 5],
    },
  });
  add({
    id: 'mv-st-hover', type: 'circle', source: SRC.stations, filter: ['==', ['get', 'id'], ''],
    paint: { 'circle-radius': stRadius(2.1), 'circle-color': '#0a5cff', 'circle-opacity': 0.14 },
  });
  add({
    id: 'mv-st-selected', type: 'circle', source: SRC.stations, filter: ['==', ['get', 'id'], ''],
    paint: {
      'circle-radius': stRadius(2), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#0a5cff', 'circle-stroke-width': 3,
    },
  });
  add({
    id: 'mv-labels', type: 'symbol', source: SRC.stations,
    layout: {
      'text-field': ['get', 'label'],
      'text-font': LABEL_FONT,
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['==', ['get', 'kind'], 'interchange'], 12, 10.5], 15, 14],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 1.1,
      'text-justify': 'auto',
      'text-optional': true,
      'symbol-sort-key': ['case', ['==', ['get', 'kind'], 'interchange'], 0, ['==', ['get', 'kind'], 'terminal'], 1, 2],
    },
    paint: { 'text-color': '#14161a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
  });
}

function slotOffset(): ExpressionSpecification {
  return ['interpolate', ['exponential', 1.4], ['zoom'], 8, ['*', ['get', 'slot'], 1.8], 11, ['*', ['get', 'slot'], 4], 14, ['*', ['get', 'slot'], 7.5], 17, ['*', ['get', 'slot'], 11.5]];
}

export function setSourceData(map: MLMap, id: string, data: FeatureCollection) {
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
}

export function applyLabelTheme(map: MLMap, dark: boolean) {
  if (!map.getLayer('mv-labels')) return;
  map.setPaintProperty('mv-labels', 'text-color', dark ? '#f2f3f5' : '#14161a');
  map.setPaintProperty('mv-labels', 'text-halo-color', dark ? '#14161a' : '#ffffff');
  map.setPaintProperty('mv-draft', 'line-color', dark ? '#ffffff' : '#14161a');
}
