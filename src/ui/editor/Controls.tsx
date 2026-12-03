import { useEffect, useRef, useState } from 'react';
import {
  Check, CirclePlus, Compass, Expand, Loader2, Minimize, Minus, MousePointer2, Move, Plus, Redo2, Route, Save, Search, Shrink, Trash2, Undo2, X,
} from 'lucide-react';
import { useEditor, type Tool } from '../../store/editorStore';
import { fitBbox, fitNetwork, flyTo, getMap } from '../../map/mapRef';
import { searchPlaces, type PlaceResult } from '../../osm/nominatim';
import { flush } from '../../hooks/useAutosave';
import { isLoop } from '../../network/ops';
import { LineBadge } from '../common/LineBadge';

export const TOOLS: { id: Tool; label: string; icon: typeof Move; key: string }[] = [
  { id: 'select', label: 'Select', icon: MousePointer2, key: 'V' },
  { id: 'draw', label: 'New line', icon: Route, key: 'L' },
  { id: 'station', label: 'Station', icon: CirclePlus, key: 'S' },
  { id: 'move', label: 'Move', icon: Move, key: 'M' },
  { id: 'delete', label: 'Delete', icon: Trash2, key: 'D' },
];

/** Tool activation shared by all layouts. "New line" always starts a fresh line. */
export function activateTool(t: Tool) {
  const s = useEditor.getState();
  if (t === 'draw') {
    if (s.tool === 'draw') return finishDrawing();
    s.startNewLine();
    return;
  }
  if (s.tool === 'draw') finishDrawing();
  useEditor.getState().setTool(t);
}

/** Leave draw mode; drop the line if nothing was drawn. */
export function finishDrawing() {
  const s = useEditor.getState();
  const id = s.activeLineId;
  const line = id ? s.project?.network.lines[id] : undefined;
  if (line && line.stationIds.length === 0) {
    s.deleteLine(line.id, false);
    s.select(null);
  } else if (line) s.select({ kind: 'line', id: line.id });
  useEditor.getState().setTool('select');
}

export function UndoRedo({ compact }: { compact?: boolean }) {
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  return (
    <>
      <button className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={compact ? 20 : 20} /></button>
      <button className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={20} /></button>
    </>
  );
}

export function SaveButton({ withLabel }: { withLabel?: boolean }) {
  const dirty = useEditor((s) => s.dirty);
  const toast = useEditor((s) => s.toast);
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={withLabel ? 'btn-ghost px-3' : 'icon-btn'}
      aria-label="Save"
      title={dirty ? 'Save now (Ctrl+S)' : 'All changes saved on this device'}
      onClick={async () => {
        setBusy(true);
        const ok = await flush();
        setBusy(false);
        if (ok) toast('Saved on this device', 'success');
      }}
    >
      {busy ? <Loader2 size={20} className="animate-spin" /> : dirty ? <Save size={20} /> : <Check size={20} className="text-[#00a05a]" />}
      {withLabel && <span className="text-[14px]">{dirty ? 'Save' : 'Saved'}</span>}
    </button>
  );
}

/** Contextual strip shown while a tool needs explanation (drawing, placing, moving, deleting). */
export function ToolHint({ touch }: { touch: boolean }) {
  const tool = useEditor((s) => s.tool);
  const activeLineId = useEditor((s) => s.activeLineId);
  const line = useEditor((s) => (s.activeLineId ? s.project?.network.lines[s.activeLineId] : undefined));
  const atStart = useEditor((s) => s.drawAtStart);
  const setAtStart = useEditor((s) => s.setDrawAtStart);
  const tap = touch ? 'Tap' : 'Click';

  if (tool === 'draw' && activeLineId && line) {
    const n = line.stationIds.length;
    const msg = isLoop(line)
      ? 'Loop closed. Tap Done.'
      : n === 0
        ? `${tap} the map or a station to start.`
        : touch
          ? 'Tap to add the next stop. Tap another line for an interchange.'
          : 'Click to add the next stop · click a station to connect · click another line to create an interchange.';
    return (
      <div className="panel flex items-center gap-2 px-2 py-1.5">
        <LineBadge line={line} />
        <p className="min-w-0 flex-1 text-[13px] leading-snug sm:text-[14px]">{msg}</p>
        {n >= 2 && !isLoop(line) && (
          <div className="flex shrink-0 rounded-lg bg-mist p-0.5 text-[12px] font-bold" role="group" aria-label="Extend from">
            <button className={`min-h-[36px] rounded-md px-2 ${atStart ? 'bg-white shadow-sm' : 'text-[#5b616b]'}`} onClick={() => setAtStart(true)}>Start</button>
            <button className={`min-h-[36px] rounded-md px-2 ${!atStart ? 'bg-white shadow-sm' : 'text-[#5b616b]'}`} onClick={() => setAtStart(false)}>End</button>
          </div>
        )}
        <button className="btn-primary min-h-[40px] shrink-0 px-3 text-[14px]" onClick={finishDrawing}>Done</button>
      </div>
    );
  }
  const text: Partial<Record<Tool, string>> = {
    station: `${tap} the map to place a station, or ${tap.toLowerCase()} a line to insert one.`,
    move: touch ? 'Drag a station to move it.' : 'Drag a station to move it.',
    delete: `${tap} a station or a line segment to delete it.`,
  };
  if (!text[tool]) return null;
  return (
    <div className="panel flex items-center gap-2 px-3 py-2">
      <p className="flex-1 text-[13px] sm:text-[14px]">{text[tool]}</p>
      <button className="icon-btn min-h-[36px] min-w-[36px]" aria-label="Back to select" onClick={() => activateTool('select')}><X size={18} /></button>
    </div>
  );
}

// ---------------------------------------------------------------- map controls

export function MapControls({ className = '', compact }: { className?: string; compact?: boolean }) {
  const [bearing, setBearing] = useState(0);
  const [fs, setFs] = useState(false);
  const net = useEditor((s) => s.project!.network);
  const city = useEditor((s) => s.project!.city);
  useEffect(() => {
    const m = getMap();
    const on = () => setBearing(m?.getBearing() ?? 0);
    m?.on('rotate', on);
    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      m?.off('rotate', on);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);
  const canFs = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  return (
    <div className={`panel flex flex-col p-1 ${className}`}>
      {!compact && <button className="icon-btn" aria-label="Zoom in" onClick={() => getMap()?.zoomIn()}><Plus size={20} /></button>}
      {!compact && <button className="icon-btn" aria-label="Zoom out" onClick={() => getMap()?.zoomOut()}><Minus size={20} /></button>}
      <button className="icon-btn" aria-label="Reset north" title="Reset rotation" onClick={() => getMap()?.easeTo({ bearing: 0, pitch: 0 })}>
        <Compass size={20} style={{ transform: `rotate(${-bearing - 45}deg)` }} />
      </button>
      <button className="icon-btn" aria-label="Show whole network" title="Show whole network" onClick={() => (Object.keys(net.stations).length ? fitNetwork(net) : fitBbox(city.bbox))}>
        <Shrink size={20} />
      </button>
      {canFs && (
        <button className="icon-btn" aria-label={fs ? 'Exit full screen' : 'Full screen'} onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => undefined))}>
          {fs ? <Minimize size={20} /> : <Expand size={20} />}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- place search

export function PlaceSearch({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const run = async () => {
    if (!q.trim()) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setErr(null);
    try {
      setResults(await searchPlaces(q, c.signal));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pick = (r: PlaceResult) => {
    const [w, s, e, n] = r.bbox;
    if (Math.abs(e - w) < 0.002 && Math.abs(n - s) < 0.002) flyTo(r.center, 16);
    else fitBbox(r.bbox, 17);
    setResults(null);
    onDone?.();
  };

  return (
    <div className="relative">
      <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="relative">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a8f98]" />
        <input ref={inputRef} className="field pl-10 pr-10" type="search" enterKeyHint="search" placeholder="Search district, street or address" value={q}
          onChange={(e) => { setQ(e.target.value); if (!e.target.value) setResults(null); }} aria-label="Search places" />
        {busy && <Loader2 size={18} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-[#8a8f98]" />}
      </form>
      {err && <p className="mt-2 text-[13px] text-[#c4201a]">{err}</p>}
      {results && (
        <ul className="mt-2 space-y-0.5">
          {results.length === 0 && <li className="px-3 py-2 text-[14px] text-[#5b616b]">No places found.</li>}
          {results.map((r) => (
            <li key={r.id}>
              <button className="row-btn py-1.5" onClick={() => pick(r)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{r.name}</span>
                  <span className="block truncate text-[12px] text-[#5b616b]">{r.kind} · {r.displayName}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
