import type { StyleSpecification } from 'maplibre-gl';

export interface BasemapDef {
  id: string;
  label: string;
  dark: boolean;
  tiles?: string[];
  tileSize?: number;
  maxzoom?: number;
  attribution?: string;
  /** Why the style can't be used (e.g. no licensed provider configured). */
  unavailable?: string;
  background: string;
}

const hidpi = typeof window !== 'undefined' && window.devicePixelRatio > 1.5 ? '@2x' : '';
/**
 * CARTO basemaps need a free API key. This is a browser key meant to sit in tile URLs;
 * restrict it to your site's domain in the CARTO dashboard. Override with VITE_CARTO_KEY.
 */
const CARTO_KEY = (import.meta.env.VITE_CARTO_KEY as string | undefined) || 'cb1_4kq9_2_31be11f40a473da5ffae003f';
const carto = (name: string) =>
  ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/${name}/{z}/{x}/{y}${hidpi}.png?key=${encodeURIComponent(CARTO_KEY)}`);
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const CARTO_ATTR = `${OSM_ATTR} © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>`;

const satUrl = import.meta.env.VITE_SATELLITE_TILES as string | undefined;
const satAttr = (import.meta.env.VITE_SATELLITE_ATTRIBUTION as string | undefined) ?? 'Satellite imagery provider';

export const BASEMAPS: BasemapDef[] = [
  { id: 'light', label: 'Minimal light', dark: false, tiles: carto('light_all'), attribution: CARTO_ATTR, background: '#f5f5f3', maxzoom: 20 },
  { id: 'osm', label: 'OpenStreetMap', dark: false, tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: OSM_ATTR, background: '#f2efe9', maxzoom: 19 },
  { id: 'voyager', label: 'Voyager', dark: false, tiles: carto('rastertiles/voyager'), attribution: CARTO_ATTR, background: '#f8f4f0', maxzoom: 20 },
  { id: 'dark', label: 'Dark', dark: true, tiles: carto('dark_all'), attribution: CARTO_ATTR, background: '#1b1c1f', maxzoom: 20 },
  satUrl
    ? { id: 'satellite', label: 'Satellite', dark: true, tiles: [satUrl], attribution: satAttr, background: '#111', maxzoom: 19 }
    : {
        id: 'satellite',
        label: 'Satellite',
        dark: true,
        background: '#111',
        unavailable: 'Needs a licensed imagery provider. Set VITE_SATELLITE_TILES (and VITE_SATELLITE_ATTRIBUTION) when building.',
      },
];

export const basemapById = (id: string) => BASEMAPS.find((b) => b.id === id && !b.unavailable) ?? BASEMAPS[0];

/**
 * Station label glyphs ship with the app (Noto Sans Bold, Unicode 0–12287: Latin incl. Turkish,
 * Greek, Cyrillic, Arabic, Hebrew, Indic, Thai…). CJK is drawn with the device font by MapLibre.
 * Only the ranges a city actually uses are downloaded, then cached for offline use.
 */
export const GLYPHS = `${new URL('./', document.baseURI).href}fonts/{fontstack}/{range}.pbf`;
export const LABEL_FONT = ['Noto Sans Bold'];

export function baseStyle(b: BasemapDef): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      basemap: { type: 'raster', tiles: b.tiles ?? [], tileSize: 256, maxzoom: b.maxzoom ?? 19, attribution: b.attribution },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': b.background } },
      { id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 150 } },
    ],
  };
}
