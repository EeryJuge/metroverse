import { create } from 'zustand';
import * as ops from '../network/ops';
import type { LngLat, Network, Project, Station, Line } from '../network/types';

export type Tool = 'select' | 'draw' | 'station' | 'move' | 'delete';

export type Selection =
  | { kind: 'station'; id: string }
  | { kind: 'line'; id: string }
  | { kind: 'segment'; lineId: string; index: number }
  | null;

export interface Layers {
  lines: boolean;
  stations: boolean;
  labels: boolean;
  original: boolean;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export interface ConfirmRequest {
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

const HISTORY_LIMIT = 150;

interface EditorState {
  project: Project | null;
  past: Network[];
  future: Network[];
  coalesce: { key: string; at: number } | null;
  dirty: boolean;
  lastSavedAt: number | null;

  tool: Tool;
  activeLineId: string | null;
  drawAtStart: boolean;
  selection: Selection;
  hoverStationId: string | null;
  layers: Layers;
  mapStyle: string;
  zoom: number;

  toasts: Toast[];
  confirm: ConfirmRequest | null;

  // lifecycle
  openProject: (p: Project) => void;
  closeProject: () => void;
  markSaved: () => void;
  patchProject: (patch: Partial<Omit<Project, 'id' | 'network'>>) => void;
  /** Remember the camera without touching updatedAt. */
  setView: (v: NonNullable<Project['view']>) => void;

  // history
  commit: (fn: (net: Network) => Network, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;

  // tools & selection
  setTool: (t: Tool) => void;
  select: (s: Selection) => void;
  setActiveLine: (id: string | null, atStart?: boolean) => void;
  setDrawAtStart: (v: boolean) => void;
  setHoverStation: (id: string | null) => void;
  setLayer: (k: keyof Layers, v: boolean) => void;
  setMapStyle: (id: string) => void;
  setZoom: (z: number) => void;

  // network editing
  startNewLine: () => string;
  drawTap: (coord: LngLat, hit: { stationId?: string; lineId?: string; segIndex?: number }) => void;
  addStationAt: (coord: LngLat) => string;
  insertStationOnSegment: (lineId: string, segIndex: number, coord: LngLat) => string;
  beginStationDrag: (id: string) => void;
  dragStation: (id: string, coord: LngLat) => void;
  updateStation: (id: string, patch: Partial<Omit<Station, 'id'>>) => void;
  updateLine: (id: string, patch: Partial<Omit<Line, 'id' | 'segments' | 'stationIds'>>) => void;
  deleteStation: (id: string) => void;
  mergeStations: (keepId: string, removeId: string) => void;
  deleteLine: (id: string, removeOrphans: boolean) => void;
  removeSegment: (lineId: string, index: number) => void;
  reverseLine: (id: string) => void;
  straightenSegment: (lineId: string, index: number) => void;
  moveLine: (id: string, dir: -1 | 1) => void;

  // feedback
  toast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
  askConfirm: (req: Omit<ConfirmRequest, 'resolve'>) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
}

let toastId = 0;

export const useEditor = create<EditorState>((set, get) => {
  /** Apply a network change without touching history (used while dragging). */
  const setNetwork = (net: Network) => {
    const p = get().project;
    if (!p || p.network === net) return;
    set({ project: { ...p, network: net, updatedAt: new Date().toISOString() }, dirty: true });
  };

  const net = () => get().project!.network;

  return {
    project: null,
    past: [],
    future: [],
    coalesce: null,
    dirty: false,
    lastSavedAt: null,
    tool: 'select',
    activeLineId: null,
    drawAtStart: false,
    selection: null,
    hoverStationId: null,
    layers: { lines: true, stations: true, labels: true, original: false },
    mapStyle: 'light',
    zoom: 11,
    toasts: [],
    confirm: null,

    openProject: (p) =>
      set({
        project: p,
        past: [],
        future: [],
        coalesce: null,
        dirty: false,
        lastSavedAt: Date.parse(p.updatedAt) || null,
        tool: 'select',
        activeLineId: null,
        selection: null,
        mapStyle: p.mapStyle ?? 'light',
        layers: { lines: true, stations: true, labels: true, original: false },
      }),
    closeProject: () => set({ project: null, past: [], future: [], selection: null, activeLineId: null }),
    markSaved: () => set({ dirty: false, lastSavedAt: Date.now() }),
    setView: (v) => {
      const p = get().project;
      if (!p) return;
      set({ project: { ...p, view: v }, dirty: true });
    },
    patchProject: (patch) => {
      const p = get().project;
      if (!p) return;
      set({ project: { ...p, ...patch, updatedAt: new Date().toISOString() }, dirty: true });
    },

    commit: (fn, coalesceKey) => {
      const p = get().project;
      if (!p) return;
      const before = p.network;
      const after = fn(before);
      if (after === before) return;
      const now = Date.now();
      const c = get().coalesce;
      const merge = coalesceKey && c && c.key === coalesceKey && now - c.at < 1500;
      set({
        past: merge ? get().past : [...get().past, before].slice(-HISTORY_LIMIT),
        future: [],
        coalesce: coalesceKey ? { key: coalesceKey, at: now } : null,
      });
      setNetwork(after);
    },
    undo: () => {
      const { past, future, project } = get();
      if (!project || !past.length) return;
      const prev = past[past.length - 1];
      set({ past: past.slice(0, -1), future: [project.network, ...future], coalesce: null });
      setNetwork(prev);
      sanitizeSelection();
    },
    redo: () => {
      const { past, future, project } = get();
      if (!project || !future.length) return;
      const next = future[0];
      set({ past: [...past, project.network], future: future.slice(1), coalesce: null });
      setNetwork(next);
      sanitizeSelection();
    },

    setTool: (t) => {
      const s: Partial<EditorState> = { tool: t };
      if (t !== 'draw') s.activeLineId = null;
      set(s);
    },
    select: (s) => set({ selection: s }),
    setActiveLine: (id, atStart = false) =>
      set({ activeLineId: id, drawAtStart: atStart, tool: id ? 'draw' : get().tool, selection: id ? { kind: 'line', id } : get().selection }),
    setDrawAtStart: (v) => set({ drawAtStart: v }),
    setHoverStation: (id) => {
      if (get().hoverStationId !== id) set({ hoverStationId: id });
    },
    setLayer: (k, v) => set({ layers: { ...get().layers, [k]: v } }),
    setMapStyle: (id) => {
      set({ mapStyle: id });
      get().patchProject({ mapStyle: id });
    },
    setZoom: (z) => set({ zoom: z }),

    startNewLine: () => {
      let id = '';
      get().commit((n) => {
        const r = ops.createLine(n);
        id = r.id;
        return r.net;
      });
      set({ activeLineId: id, drawAtStart: false, tool: 'draw', selection: { kind: 'line', id } });
      return id;
    },

    drawTap: (coord, hit) => {
      const s = get();
      let lineId = s.activeLineId;
      if (!lineId || !net().lines[lineId]) lineId = s.startNewLine();
      const line = net().lines[lineId];
      // Tapping the active line's own segment inserts a station there.
      if (!hit.stationId && hit.lineId === lineId && hit.segIndex !== undefined) {
        get().insertStationOnSegment(lineId, hit.segIndex, coord);
        return;
      }
      let result = 'ignored' as ops.AppendResult;
      get().commit((n) => {
        let cur = n;
        let sid = hit.stationId;
        if (!sid) {
          const r = ops.addStation(cur, coord);
          cur = r.net;
          sid = r.id;
          // Tapping another line's track creates a shared station on that line too (instant interchange).
          if (hit.lineId && hit.lineId !== lineId && hit.segIndex !== undefined) {
            cur = ops.insertIntoSegment(cur, hit.lineId, hit.segIndex, sid);
            hit = { ...hit, stationId: sid };
          }
        }
        const a = ops.appendToLine(cur, lineId!, sid, get().drawAtStart);
        result = a.result;
        // If we created a station but could not attach it, keep it anyway (it's a valid standalone station).
        return a.net === cur && !hit.stationId ? cur : a.net;
      });
      const stName = hit.stationId ? net().stations[hit.stationId]?.name : undefined;
      if (result === 'loop') get().toast(`${line.number} is now a loop line`, 'success');
      else if (result === 'ignored' && hit.stationId) {
        const l = net().lines[lineId];
        if (l && ops.isLoop(l)) get().toast('This line is a loop. Remove a segment to open it.', 'warning');
        else if (l?.stationIds.includes(hit.stationId)) get().toast(`${stName} is already on ${l.number}`, 'warning');
      } else if (result === 'appended' && hit.stationId) {
        const lines = ops.stationLineMap(net()).get(hit.stationId);
        if (lines && lines.length > 1) get().toast(`Interchange: ${stName}`, 'success');
      }
    },

    addStationAt: (coord) => {
      let id = '';
      get().commit((n) => {
        const r = ops.addStation(n, coord);
        id = r.id;
        return r.net;
      });
      set({ selection: { kind: 'station', id } });
      return id;
    },

    insertStationOnSegment: (lineId, segIndex, coord) => {
      let id = '';
      get().commit((n) => {
        const r = ops.addStation(n, coord);
        id = r.id;
        return ops.insertIntoSegment(r.net, lineId, segIndex, r.id);
      });
      set({ selection: { kind: 'station', id } });
      return id;
    },

    beginStationDrag: (id) => {
      const p = get().project;
      if (!p || !p.network.stations[id]) return;
      set({ past: [...get().past, p.network].slice(-HISTORY_LIMIT), future: [], coalesce: null });
    },
    dragStation: (id, coord) => setNetwork(ops.moveStation(net(), id, coord)),

    updateStation: (id, patch) => get().commit((n) => ops.updateStation(n, id, patch), `st:${id}:${Object.keys(patch).join()}`),
    updateLine: (id, patch) => get().commit((n) => ops.updateLine(n, id, patch), `ln:${id}:${Object.keys(patch).join()}`),
    deleteStation: (id) => {
      get().commit((n) => ops.deleteStation(n, id));
      sanitizeSelection();
    },
    mergeStations: (keepId, removeId) => {
      get().commit((n) => ops.mergeStations(n, keepId, removeId));
      set({ selection: { kind: 'station', id: keepId } });
    },
    deleteLine: (id, removeOrphans) => {
      get().commit((n) => ops.deleteLine(n, id, removeOrphans));
      if (get().activeLineId === id) set({ activeLineId: null, tool: 'select' });
      sanitizeSelection();
    },
    removeSegment: (lineId, index) => {
      let newId: string | undefined;
      get().commit((n) => {
        const r = ops.removeSegment(n, lineId, index);
        newId = r.newLineId;
        return r.net;
      });
      if (newId) get().toast(`Line split into two lines`, 'info');
      set({ selection: { kind: 'line', id: lineId } });
    },
    reverseLine: (id) => get().commit((n) => ops.reverseLine(n, id)),
    straightenSegment: (lineId, index) => get().commit((n) => ops.straightenSegment(n, lineId, index)),
    moveLine: (id, dir) => get().commit((n) => ops.moveLineInOrder(n, id, dir)),

    toast: (text, tone = 'info') => {
      const id = ++toastId;
      set({ toasts: [...get().toasts.slice(-2), { id, text, tone }] });
      setTimeout(() => get().dismissToast(id), tone === 'error' ? 6000 : 2800);
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
    askConfirm: (req) =>
      new Promise<boolean>((resolve) => {
        get().confirm?.resolve(false);
        set({ confirm: { ...req, resolve } });
      }),
    resolveConfirm: (ok) => {
      const c = get().confirm;
      set({ confirm: null });
      c?.resolve(ok);
    },
  };

  function sanitizeSelection() {
    const { selection, project, activeLineId } = get();
    if (!project) return;
    const n = project.network;
    const patch: Partial<EditorState> = {};
    if (selection) {
      const ok =
        (selection.kind === 'station' && n.stations[selection.id]) ||
        (selection.kind === 'line' && n.lines[selection.id]) ||
        (selection.kind === 'segment' && n.lines[selection.lineId]?.segments[selection.index]);
      if (!ok) patch.selection = null;
    }
    if (activeLineId && !n.lines[activeLineId]) {
      patch.activeLineId = null;
      patch.tool = 'select';
    }
    if (Object.keys(patch).length) set(patch);
  }
});

/** Convenience selector for the current network (never null inside the editor). */
export const useNetwork = () => useEditor((s) => s.project!.network);
