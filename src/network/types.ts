/** [longitude, latitude] — same order as GeoJSON / MapLibre. */
export type LngLat = [number, number];

export type StationType =
  | 'standard'
  | 'underground'
  | 'elevated'
  | 'surface'
  | 'express'
  | 'planned';

export const STATION_TYPES: { value: StationType; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'underground', label: 'Underground' },
  { value: 'elevated', label: 'Elevated' },
  { value: 'surface', label: 'Surface' },
  { value: 'express', label: 'Express' },
  { value: 'planned', label: 'Planned' },
];
// "Interchange" and "Terminal" are not stored: they are derived from how lines use the station.

export type LineType = 'metro' | 'light_rail' | 'tram' | 'rail' | 'brt' | 'funicular' | 'other';

export const LINE_TYPES: { value: LineType; label: string }[] = [
  { value: 'metro', label: 'Metro' },
  { value: 'light_rail', label: 'Light rail' },
  { value: 'tram', label: 'Tram' },
  { value: 'rail', label: 'Commuter rail' },
  { value: 'brt', label: 'BRT / Metrobüs' },
  { value: 'funicular', label: 'Funicular' },
  { value: 'other', label: 'Other' },
];

export interface Station {
  id: string;
  name: string;
  coord: LngLat;
  type: StationType;
  platforms?: number;
  notes?: string;
  openingYear?: number;
  /** OSM element ids this station was built from (reference only, never written back). */
  osmRefs?: string[];
}

/**
 * The geometry between two consecutive stations of a line.
 * `via` holds intermediate points only; the endpoints are always the live station coordinates,
 * so moving a station keeps the segment attached.
 */
export interface Segment {
  id: string;
  from: string;
  to: string;
  via: LngLat[];
}

export interface Line {
  id: string;
  name: string;
  /** Short symbol shown in the badge, e.g. "M2". */
  number: string;
  color: string;
  type: LineType;
  /** Ordered station ids. A loop line repeats the first id at the end. */
  stationIds: string[];
  /** segments[i] connects stationIds[i] → stationIds[i+1]. Always length stationIds.length-1 (or 0). */
  segments: Segment[];
  osmRefs?: string[];
}

export interface Network {
  stations: Record<string, Station>;
  lines: Record<string, Line>;
  /** Display order of lines. */
  lineOrder: string[];
}

export interface CityInfo {
  name: string;
  displayName: string;
  center: LngLat;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
}

export type ProjectMode = 'existing' | 'empty';

export interface ImportWarning {
  level: 'info' | 'warning';
  message: string;
  lineId?: string;
}

export interface ImportReport {
  importedAt: string;
  source: string;
  lineCount: number;
  stationCount: number;
  warnings: ImportWarning[];
  /** Set when the import failed or was never completed. */
  error?: string;
}

export interface MapView {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface Project {
  id: string;
  name: string;
  city: CityInfo;
  mode: ProjectMode;
  createdAt: string;
  updatedAt: string;
  network: Network;
  /** Untouched copy of the imported OSM network, kept as a reference layer. */
  originalNetworkSnapshot?: Network;
  importReport?: ImportReport;
  view?: MapView;
  mapStyle?: string;
}

export const emptyNetwork = (): Network => ({ stations: {}, lines: {}, lineOrder: [] });
