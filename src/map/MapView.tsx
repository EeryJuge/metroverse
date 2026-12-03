import { useEffect, useMemo, useRef } from 'react';
import maplibregl, { type Map as MLMap, type MapMouseEvent, type MapTouchEvent, type PointLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEditor } from '../store/editorStore';
import { isLoop } from '../network/ops';
import type { LngLat } from '../network/types';
import { baseStyle, basemapById } from './styles';
import {
  SEGMENT_LAYERS, SRC, STATION_LAYERS, addNetworkLayers, applyLabelTheme, draftGeoJSON,
  segmentsGeoJSON, setSourceData, stationsGeoJSON, transfersGeoJSON,
} from './networkLayers';
import { transferLinks } from '../network/ops';
import { fitPadding, setMapInstance } from './mapRef';

interface Hit {
  stationId?: string;
  lineId?: string;
  segIndex?: number;
}

const LONG_PRESS_MS = 380;

export function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const readyRef = useRef(false);

  const network = useEditor((s) => s.project?.network);
  const original = useEditor((s) => s.project?.originalNetworkSnapshot);
  const mapStyle = useEditor((s) => s.mapStyle);
  const selection = useEditor((s) => s.selection);
  const hover = useEditor((s) => s.hoverStationId);
  const layers = useEditor((s) => s.layers);
  const tool = useEditor((s) => s.tool);
  const activeLineId = useEditor((s) => s.activeLineId);

  const segData = useMemo(() => (network ? segmentsGeoJSON(network) : null), [network]);
  const links = useMemo(() => (network ? transferLinks(network) : []), [network]);
  const stData = useMemo(() => (network ? stationsGeoJSON(network, links) : null), [network, links]);
  const trData = useMemo(() => (network ? transfersGeoJSON(network, links) : null), [network, links]);
  const origData = useMemo(() => (original ? segmentsGeoJSON(original) : null), [original]);

  // ---------- create the map once ----------
  useEffect(() => {
    const st = useEditor.getState();
    const p = st.project!;
    const b = basemapById(st.mapStyle);
    const map = new maplibregl.Map({
      container: containerRef.current!,
      style: baseStyle(b),
      center: p.view?.center ?? p.city.center,
      zoom: p.view?.zoom ?? 11,
      bearing: p.view?.bearing ?? 0,
      pitch: 0,
      maxPitch: 0,
      attributionControl: { compact: true },
      dragRotate: true,
      touchPitch: false,
      fadeDuration: 120,
      refreshExpiredTiles: false,
      maxTileCacheSize: 400,
    });
    map.touchZoomRotate.enableRotation();
    mapRef.current = map;
    setMapInstance(map);
    (map as unknown as { _basemapId: string })._basemapId = b.id;

    map.on('load', () => {
      addNetworkLayers(map);
      applyLabelTheme(map, b.dark);
      readyRef.current = true;
      if (!p.view) {
        const [w, s, e, n] = p.city.bbox;
        map.fitBounds([[w, s], [e, n]], { padding: fitPadding(), duration: 0, maxZoom: 13 });
      }
      // push current data
      const cur = useEditor.getState();
      const net = cur.project?.network;
      if (net) {
        setSourceData(map, SRC.segs, segmentsGeoJSON(net));
        const l = transferLinks(net);
        setSourceData(map, SRC.stations, stationsGeoJSON(net, l));
        setSourceData(map, SRC.transfers, transfersGeoJSON(net, l));
      }
      if (cur.project?.originalNetworkSnapshot) setSourceData(map, SRC.original, segmentsGeoJSON(cur.project.originalNetworkSnapshot));
      map.fire('mv:ready');
    });
    map.on('zoom', () => useEditor.getState().setZoom(map.getZoom()));
    map.on('moveend', () => {
      const c = map.getCenter();
      useEditor.getState().setView({ center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: 0 });
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current!);
    const cleanupInteractions = attachInteractions(map);
    return () => {
      cleanupInteractions();
      ro.disconnect();
      readyRef.current = false;
      setMapInstance(null);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---------- basemap switching (keeps our layers) ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const b = basemapById(mapStyle);
      const m = map as unknown as { _basemapId: string };
      if (m._basemapId === b.id) return;
      m._basemapId = b.id;
      if (map.getLayer('basemap')) map.removeLayer('basemap');
      if (map.getSource('basemap')) map.removeSource('basemap');
      map.addSource('basemap', { type: 'raster', tiles: b.tiles ?? [], tileSize: 256, maxzoom: b.maxzoom ?? 19, attribution: b.attribution });
      const firstOurs = map.getStyle().layers?.find((l) => l.id.startsWith('mv-'))?.id;
      map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 150 } }, firstOurs);
      map.setPaintProperty('background', 'background-color', b.background);
      applyLabelTheme(map, b.dark);
    };
    if (readyRef.current) apply();
    else map.once('mv:ready', apply);
  }, [mapStyle]);

  // ---------- data ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !segData || !stData || !trData) return;
    setSourceData(map, SRC.segs, segData);
    setSourceData(map, SRC.stations, stData);
    setSourceData(map, SRC.transfers, trData);
  }, [segData, stData, trData]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    setSourceData(map, SRC.original, origData ?? { type: 'FeatureCollection', features: [] });
  }, [origData]);

  // ---------- selection & visibility ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const selLine = selection?.kind === 'line' ? selection.id : selection?.kind === 'segment' ? selection.lineId : activeLineId ?? '';
      map.setFilter('mv-seg-highlight', ['==', ['get', 'lineId'], selLine || '']);
      map.setFilter('mv-seg-selected', [
        'all',
        ['==', ['get', 'lineId'], selection?.kind === 'segment' ? selection.lineId : ''],
        ['==', ['get', 'segIndex'], selection?.kind === 'segment' ? selection.index : -1],
      ]);
      map.setFilter('mv-st-selected', ['==', ['get', 'id'], selection?.kind === 'station' ? selection.id : '']);
      map.setFilter('mv-st-hover', ['==', ['get', 'id'], hover ?? '']);
    };
    if (readyRef.current) apply();
    else map.once('mv:ready', apply);
  }, [selection, hover, activeLineId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const vis = (on: boolean) => (on ? 'visible' : 'none');
      for (const id of ['mv-seg', 'mv-seg-rail', 'mv-seg-brt', 'mv-seg-highlight', 'mv-seg-selected']) map.setLayoutProperty(id, 'visibility', vis(layers.lines));
      for (const id of [...STATION_LAYERS, 'mv-st-selected', 'mv-st-hover', 'mv-transfers']) map.setLayoutProperty(id, 'visibility', vis(layers.stations));
      map.setLayoutProperty('mv-labels', 'visibility', vis(layers.labels && layers.stations));
      map.setLayoutProperty('mv-original', 'visibility', vis(layers.original));
    };
    if (readyRef.current) apply();
    else map.once('mv:ready', apply);
  }, [layers]);

  // Clear the draft preview when leaving draw mode.
  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current && tool !== 'draw') setSourceData(map, SRC.draft, draftGeoJSON(null, null));
    if (containerRef.current) containerRef.current.dataset.tool = tool;
  }, [tool, activeLineId]);

  // MapLibre forces position:relative on its container, so it sits inside an absolutely positioned wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="mv-map h-full w-full" data-tool={tool} aria-label="Map" />
    </div>
  );
}

// =====================================================================
// Interactions: one code path for mouse and touch, reading state on demand
// =====================================================================

function attachInteractions(map: MLMap): () => void {
  const S = () => useEditor.getState();
  const canvas = map.getCanvasContainer();
  let lastPointer: string = 'mouse';
  const onPointerDown = (e: PointerEvent) => (lastPointer = e.pointerType);
  canvas.addEventListener('pointerdown', onPointerDown, { capture: true });

  const existing = (ids: string[]) => ids.filter((id) => map.getLayer(id));

  function hitStation(p: maplibregl.Point, coarse: boolean): string | undefined {
    if (!S().layers.stations) return undefined;
    const tol = coarse ? 24 : 10;
    const box: [PointLike, PointLike] = [[p.x - tol, p.y - tol], [p.x + tol, p.y + tol]];
    const feats = map.queryRenderedFeatures(box, { layers: existing(STATION_LAYERS) });
    let best: string | undefined;
    let bestD = Infinity;
    for (const f of feats) {
      const c = (f.geometry as GeoJSON.Point).coordinates as LngLat;
      const q = map.project(c);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = f.properties?.id as string;
      }
    }
    return best;
  }

  function hitSegment(p: maplibregl.Point, coarse: boolean): Hit | undefined {
    if (!S().layers.lines) return undefined;
    const tol = coarse ? 16 : 7;
    const box: [PointLike, PointLike] = [[p.x - tol, p.y - tol], [p.x + tol, p.y + tol]];
    const feats = map.queryRenderedFeatures(box, { layers: existing(SEGMENT_LAYERS) });
    if (!feats.length) return undefined;
    const st = S();
    const prefer = st.activeLineId ?? (st.selection?.kind === 'line' ? st.selection.id : st.selection?.kind === 'segment' ? st.selection.lineId : null);
    const f = feats.find((x) => x.properties?.lineId === prefer) ?? feats[0];
    return { lineId: f.properties!.lineId as string, segIndex: Number(f.properties!.segIndex) };
  }

  function hitTest(p: maplibregl.Point, coarse: boolean): Hit {
    const sid = hitStation(p, coarse);
    if (sid) return { stationId: sid };
    return hitSegment(p, coarse) ?? {};
  }

  // ---------------- click / tap ----------------
  // A click that belongs to a drag/long-press gesture arrives right after it ends; ignore only that one.
  let suppressUntil = 0;

  const onClick = async (e: MapMouseEvent) => {
    if (performance.now() < suppressUntil) return;
    const coarse = lastPointer !== 'mouse';
    const st = S();
    if (!st.project) return;
    const hit = hitTest(e.point, coarse);
    const coord: LngLat = [e.lngLat.lng, e.lngLat.lat];
    switch (st.tool) {
      case 'select':
      case 'move':
        if (hit.stationId) st.select({ kind: 'station', id: hit.stationId });
        else if (hit.lineId !== undefined) st.select({ kind: 'segment', lineId: hit.lineId, index: hit.segIndex! });
        else st.select(null);
        break;
      case 'draw':
        st.drawTap(coord, hit);
        updateDraft(e.point, coord);
        break;
      case 'station':
        if (hit.stationId) st.select({ kind: 'station', id: hit.stationId });
        else if (hit.lineId !== undefined) st.insertStationOnSegment(hit.lineId, hit.segIndex!, coord);
        else st.addStationAt(coord);
        break;
      case 'delete': {
        const net = st.project.network;
        if (hit.stationId) {
          const name = net.stations[hit.stationId]?.name;
          st.select({ kind: 'station', id: hit.stationId });
          const ok = await st.askConfirm({ title: `Delete ${name}?`, body: 'The station is removed from every line that uses it.', confirmLabel: 'Delete station', danger: true });
          if (ok) S().deleteStation(hit.stationId);
        } else if (hit.lineId !== undefined) {
          const line = net.lines[hit.lineId];
          const seg = line?.segments[hit.segIndex!];
          if (!line || !seg) return;
          st.select({ kind: 'segment', lineId: hit.lineId, index: hit.segIndex! });
          const a = net.stations[seg.from]?.name;
          const b = net.stations[seg.to]?.name;
          const middle = !isLoop(line) && hit.segIndex! > 0 && hit.segIndex! < line.segments.length - 1;
          const ok = await st.askConfirm({
            title: `Remove ${a} – ${b}?`,
            body: middle ? `${line.number} will be split into two lines.` : `This segment of ${line.number} is removed.`,
            confirmLabel: 'Remove segment',
            danger: true,
          });
          if (ok) S().removeSegment(hit.lineId, hit.segIndex!);
        }
        break;
      }
    }
  };
  map.on('click', onClick);

  // ---------------- drawing preview (mouse) ----------------
  function updateDraft(p: maplibregl.Point | null, coord: LngLat | null) {
    const st = S();
    if (st.tool !== 'draw' || !st.activeLineId || !st.project || lastPointer !== 'mouse') {
      setSourceData(map, SRC.draft, draftGeoJSON(null, null));
      return;
    }
    const line = st.project.network.lines[st.activeLineId];
    if (!line || !line.stationIds.length || isLoop(line) || !p || !coord) {
      setSourceData(map, SRC.draft, draftGeoJSON(null, null));
      return;
    }
    const endId = st.drawAtStart ? line.stationIds[0] : line.stationIds[line.stationIds.length - 1];
    const from = st.project.network.stations[endId]?.coord ?? null;
    const snap = hitStation(p, false);
    const to = snap ? st.project.network.stations[snap].coord : coord;
    setSourceData(map, SRC.draft, draftGeoJSON(from, to));
  }

  // ---------------- dragging stations ----------------
  let drag: { id: string; started: boolean; x: number; y: number } | null = null;
  let pending: LngLat | null = null;
  let raf = 0;
  let longPress: ReturnType<typeof setTimeout> | null = null;
  let lpStart: { x: number; y: number } | null = null;

  const flushMove = () => {
    raf = 0;
    if (drag && pending) S().dragStation(drag.id, pending);
    pending = null;
  };
  const scheduleMove = (c: LngLat) => {
    pending = c;
    if (!raf) raf = requestAnimationFrame(flushMove);
  };
  const startDrag = () => {
    if (!drag || drag.started) return;
    drag.started = true;
    S().beginStationDrag(drag.id);
    S().select({ kind: 'station', id: drag.id });
    canvas.classList.add('mv-dragging');
  };
  const endDrag = () => {
    if (longPress) clearTimeout(longPress);
    longPress = null;
    lpStart = null;
    if (drag?.started) {
      if (raf) cancelAnimationFrame(raf);
      flushMove();
      suppressUntil = performance.now() + 120;
    }
    drag = null;
    canvas.classList.remove('mv-dragging');
    if (!map.dragPan.isEnabled()) map.dragPan.enable();
  };
  const draggableTool = () => ['select', 'move', 'station'].includes(S().tool);

  const onMouseDown = (e: MapMouseEvent) => {
    if (e.originalEvent.button !== 0 || !draggableTool()) return;
    const id = hitStation(e.point, false);
    if (!id) return;
    e.preventDefault(); // stop the map from panning
    drag = { id, started: false, x: e.point.x, y: e.point.y };
  };
  const onMouseMove = (e: MapMouseEvent) => {
    if (drag) {
      if (!drag.started && Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > 3) startDrag();
      if (drag.started) scheduleMove([e.lngLat.lng, e.lngLat.lat]);
      return;
    }
    if (lastPointer !== 'mouse') return;
    const id = hitStation(e.point, false);
    S().setHoverStation(id ?? null);
    const seg = id ? undefined : hitSegment(e.point, false);
    const tool = S().tool;
    canvas.style.cursor = id
      ? draggableTool() ? 'grab' : 'pointer'
      : seg && tool !== 'draw' ? 'pointer' : tool === 'draw' || tool === 'station' ? 'crosshair' : '';
    if (tool === 'draw') updateDraft(e.point, [e.lngLat.lng, e.lngLat.lat]);
  };
  map.on('mousedown', onMouseDown);
  map.on('mousemove', onMouseMove);
  map.on('mouseup', endDrag);
  const onWindowUp = () => drag && endDrag();
  window.addEventListener('mouseup', onWindowUp);
  const onMouseOut = () => S().setHoverStation(null);
  map.on('mouseout', onMouseOut);

  // Touch: Move tool drags immediately; other tools use press-and-hold on a station.
  const onTouchStart = (e: MapTouchEvent) => {
    if (e.points.length !== 1) {
      endDrag();
      return;
    }
    const id = hitStation(e.point, true);
    if (!id) return;
    const tool = S().tool;
    if (tool === 'move') {
      e.preventDefault();
      drag = { id, started: false, x: e.point.x, y: e.point.y };
      return;
    }
    if (tool === 'delete') return;
    lpStart = { x: e.point.x, y: e.point.y };
    longPress = setTimeout(() => {
      longPress = null;
      map.dragPan.disable();
      drag = { id, started: false, x: lpStart?.x ?? 0, y: lpStart?.y ?? 0 };
      startDrag();
      try {
        navigator.vibrate?.(12);
      } catch {
        /* ignore */
      }
    }, LONG_PRESS_MS);
  };
  const onTouchMove = (e: MapTouchEvent) => {
    if (longPress && lpStart && Math.hypot(e.point.x - lpStart.x, e.point.y - lpStart.y) > 10) {
      clearTimeout(longPress);
      longPress = null;
    }
    if (!drag) return;
    if (e.points.length !== 1) return endDrag();
    if (!drag.started && Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > 4) startDrag();
    if (drag.started) {
      e.preventDefault();
      scheduleMove([e.lngLat.lng, e.lngLat.lat]);
    }
  };
  map.on('touchstart', onTouchStart);
  map.on('touchmove', onTouchMove);
  map.on('touchend', endDrag);
  map.on('touchcancel', endDrag);


  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('mouseup', onWindowUp);
    if (longPress) clearTimeout(longPress);
    if (raf) cancelAnimationFrame(raf);
  };
}
