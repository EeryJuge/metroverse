import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Download, Expand, Layers, List, MoreVertical, Save, Search, WifiOff, X } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { stationLineMap } from '../../network/ops';
import { downloadText, projectToJson, safeFileName } from '../../storage/projectFile';
import { flush } from '../../hooks/useAutosave';
import { useOnline } from '../../hooks/useLayout';
import { setBottomInset } from '../../map/mapRef';
import { LineBadge } from '../common/LineBadge';
import { LinesPanel, MapDataPanel, StationsPanel, StatsPanel } from './Panels';
import { PropertiesPanel } from './PropertiesPanel';
import { MapControls, PlaceSearch, TOOLS, ToolHint, UndoRedo, activateTool } from './Controls';

type Snap = 'closed' | 'peek' | 'half' | 'full';
type Tab = 'edit' | 'lines' | 'stations' | 'stats' | 'data';
const TABS: { id: Tab; label: string }[] = [
  { id: 'edit', label: 'Edit' },
  { id: 'lines', label: 'Lines' },
  { id: 'stations', label: 'Stations' },
  { id: 'stats', label: 'Stats' },
  { id: 'data', label: 'Map' },
];

/** Phone layout: full-screen map, top bar, bottom sheet and a thumb-reach toolbar. */
export function MobileShell({ onExit }: { onExit: () => void }) {
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const [snap, setSnap] = useState<Snap>('closed');
  const [tab, setTab] = useState<Tab>('lines');
  const [searchOpen, setSearchOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Selection on the map shows a compact summary; clearing it hides the summary.
  const snapRef = useRef(snap);
  snapRef.current = snap;
  useEffect(() => {
    if (selection) {
      if (useEditor.getState().tool !== 'draw') setSnap((s) => (s === 'closed' ? 'peek' : s));
      if (snapRef.current === 'half' || snapRef.current === 'full') setTab('edit');
    } else setSnap((s) => (s === 'peek' ? 'closed' : s));
  }, [selection]);

  // Give the map room while drawing.
  useEffect(() => {
    if (tool === 'draw') setSnap('closed');
  }, [tool]);

  // Keep map attribution and camera padding clear of the bottom UI.
  useLayoutEffect(() => {
    const el = bottomRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height;
      document.documentElement.style.setProperty('--map-bottom-inset', `${Math.round(h)}px`);
      setBottomInset(h);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.setProperty('--map-bottom-inset', '0px');
      setBottomInset(0);
    };
  }, []);

  const openTab = (t: Tab) => {
    setTab(t);
    setSnap((s) => (s === 'full' ? 'full' : 'half'));
  };
  const picked = () => setSnap('peek');

  return (
    <>
      <TopBar onExit={onExit} onSearch={() => setSearchOpen(true)} onOpenData={() => openTab('data')} />
      {searchOpen && (
        <div className="panel absolute inset-x-2 z-40 max-h-[70dvh] overflow-hidden p-3" style={{ top: 'calc(var(--safe-top) + 64px)' }}>
          <div className="flex items-start gap-2">
            <div className="scroll-y max-h-[calc(70dvh-24px)] flex-1"><PlaceSearch autoFocus onDone={() => setSearchOpen(false)} /></div>
            <button className="icon-btn" aria-label="Close search" onClick={() => setSearchOpen(false)}><X size={20} /></button>
          </div>
        </div>
      )}
      <MapControls compact className="absolute right-2 top-[calc(var(--safe-top)+72px)] z-20" />

      <div ref={bottomRef} className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col gap-2 px-2" style={{ paddingBottom: 'calc(var(--safe-bottom) + 8px)' }}>
        <div className="pointer-events-auto"><ToolHint touch /></div>
        <Sheet snap={snap} setSnap={setSnap} tab={tab} setTab={setTab} onPicked={picked} />
        <Toolbar sheetOpen={snap === 'half' || snap === 'full'} onTogglePanel={() => (snap === 'half' || snap === 'full' ? setSnap(selection ? 'peek' : 'closed') : openTab(selection ? 'edit' : tab === 'edit' ? 'lines' : tab))} />
      </div>
    </>
  );
}

function TopBar({ onExit, onSearch, onOpenData }: { onExit: () => void; onSearch: () => void; onOpenData: () => void }) {
  const name = useEditor((s) => s.project!.name);
  const city = useEditor((s) => s.project!.city.name);
  const dirty = useEditor((s) => s.dirty);
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  return (
    <div className="absolute inset-x-2 z-30 flex items-center gap-1" style={{ top: 'calc(var(--safe-top) + 8px)' }}>
      <div className="panel flex min-w-0 flex-1 items-center gap-0.5 p-1">
        <button className="icon-btn" onClick={onExit} aria-label="Back to projects"><ArrowLeft size={20} /></button>
        <div className="min-w-0 flex-1 px-1 leading-tight">
          <p className="truncate text-[15px] font-extrabold">{name}</p>
          <p className="flex items-center gap-1 truncate text-[12px] text-[#5b616b]">
            {!online && <WifiOff size={12} className="shrink-0 text-[#a86a00]" />}
            {city} · <span className={dirty ? 'text-[#a86a00]' : 'text-[#00a05a]'}>{dirty ? 'saving…' : 'saved'}</span>
          </p>
        </div>
        <button className="icon-btn" onClick={onSearch} aria-label="Search places"><Search size={20} /></button>
        <UndoRedo compact />
        <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="More" aria-expanded={menu}><MoreVertical size={20} /></button>
      </div>
      {menu && <TopMenu onClose={() => setMenu(false)} onOpenData={onOpenData} />}
    </div>
  );
}

function TopMenu({ onClose, onOpenData }: { onClose: () => void; onOpenData: () => void }) {
  const project = useEditor((s) => s.project!);
  const toast = useEditor((s) => s.toast);
  const canFs = !!document.fullscreenEnabled;
  const item = 'row-btn text-[15px]';
  return (
    <>
      <div className="fixed inset-0 z-30" onPointerDown={onClose} />
      <div className="panel absolute right-0 top-[60px] z-40 w-[240px] p-1.5">
        <button className={item} onClick={async () => { onClose(); if (await flush()) toast('Saved on this device', 'success'); }}><Save size={19} />Save now</button>
        <button className={item} onClick={() => { onClose(); downloadText(`${safeFileName(project.name)}.metroverse.json`, projectToJson(project)); }}><Download size={19} />Export JSON backup</button>
        <button className={item} onClick={() => { onClose(); onOpenData(); }}><Layers size={19} />Map style & layers</button>
        {canFs && <button className={item} onClick={() => { onClose(); void document.documentElement.requestFullscreen().catch(() => undefined); }}><Expand size={19} />Full screen</button>}
      </div>
    </>
  );
}

function Toolbar({ sheetOpen, onTogglePanel }: { sheetOpen: boolean; onTogglePanel: () => void }) {
  const tool = useEditor((s) => s.tool);
  return (
    <nav className="panel pointer-events-auto flex items-stretch justify-between p-1" aria-label="Tools">
      {TOOLS.map((t) => (
        <button key={t.id} onClick={() => activateTool(t.id)} aria-pressed={tool === t.id}
          className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold ${tool === t.id ? 'bg-ink text-white' : 'text-[#3a3f47] active:bg-mist'}`}>
          <t.icon size={21} />
          {t.id === 'draw' && tool === 'draw' ? 'Done' : t.label}
        </button>
      ))}
      <button onClick={onTogglePanel} aria-pressed={sheetOpen} aria-label="Panels"
        className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold ${sheetOpen ? 'bg-accent text-white' : 'text-[#3a3f47] active:bg-mist'}`}>
        <List size={21} />
        Panel
      </button>
    </nav>
  );
}

// ---------------------------------------------------------------- bottom sheet

function Sheet({ snap, setSnap, tab, setTab, onPicked }: { snap: Snap; setSnap: (s: Snap) => void; tab: Tab; setTab: (t: Tab) => void; onPicked: () => void }) {
  const [dragDy, setDragDy] = useState<number | null>(null);
  const start = useRef<{ y: number; t: number } | null>(null);
  const heights: Record<Snap, string> = { closed: '0px', peek: 'auto', half: '44dvh', full: 'calc(100dvh - var(--safe-top) - 160px - var(--safe-bottom))' };

  const onDown = (e: React.PointerEvent) => {
    start.current = { y: e.clientY, t: performance.now() };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragDy(0);
  };
  const onMove = (e: React.PointerEvent) => {
    if (start.current) setDragDy(e.clientY - start.current.y);
  };
  const onUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dy = e.clientY - start.current.y;
    const v = dy / Math.max(1, performance.now() - start.current.t);
    start.current = null;
    setDragDy(null);
    const order: Snap[] = ['closed', 'peek', 'half', 'full'];
    let i = order.indexOf(snap);
    if (Math.abs(dy) < 6) i = snap === 'peek' ? 2 : snap === 'half' ? 3 : 2; // tap on handle cycles
    else if (dy < -40 || v < -0.5) i = Math.min(3, i + (dy < -220 ? 2 : 1));
    else if (dy > 40 || v > 0.5) i = Math.max(0, i - (dy > 220 ? 2 : 1));
    setSnap(order[i]);
  };

  if (snap === 'closed') return null;

  const expanded = snap === 'half' || snap === 'full';
  return (
    <section
      className="panel pointer-events-auto flex flex-col overflow-hidden transition-[height] duration-200"
      style={{ height: expanded ? heights[snap] : undefined, transform: dragDy ? `translateY(${Math.max(-80, dragDy) * (dragDy > 0 ? 1 : 0.3)}px)` : undefined }}
      aria-label="Panel"
    >
      <div className="touch-none cursor-grab select-none pt-2" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="mx-auto h-1.5 w-10 rounded-full bg-[#d5d8dc]" />
        {snap === 'peek' ? <SelectionSummary onOpen={() => { setTab('edit'); setSnap('half'); }} /> : <div className="h-2" />}
      </div>
      {expanded && (
        <>
          <div className="mx-2 flex shrink-0 rounded-xl bg-mist p-1" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className="tab min-h-[40px] text-[13px]" onClick={() => setTab(t.id)}>{t.label}</button>
            ))}
          </div>
          <div className="scroll-y flex-1 p-3 pb-6">
            {tab === 'edit' && <PropertiesPanel onPicked={onPicked} />}
            {tab === 'lines' && <LinesPanel onPicked={onPicked} />}
            {tab === 'stations' && <StationsPanel onPicked={onPicked} />}
            {tab === 'stats' && <StatsPanel />}
            {tab === 'data' && <MapDataPanel />}
          </div>
        </>
      )}
    </section>
  );
}

function SelectionSummary({ onOpen }: { onOpen: () => void }) {
  const sel = useEditor((s) => s.selection);
  const net = useEditor((s) => s.project!.network);
  const select = useEditor((s) => s.select);
  const lineMap = useMemo(() => stationLineMap(net), [net]);
  if (!sel) return <div className="h-3" />;
  let title = '';
  let sub = '';
  let badges: { id: string; number: string; color: string }[] = [];
  if (sel.kind === 'station') {
    const st = net.stations[sel.id];
    if (!st) return null;
    title = st.name;
    badges = (lineMap.get(st.id) ?? []).map((id) => net.lines[id]);
    sub = badges.length > 1 ? 'Interchange' : badges.length ? 'Station' : 'Not on a line';
  } else {
    const line = net.lines[sel.kind === 'line' ? sel.id : sel.lineId];
    if (!line) return null;
    title = line.name;
    badges = [line];
    sub = `${new Set(line.stationIds).size} stations${sel.kind === 'segment' ? ' · segment selected' : ''}`;
  }
  return (
    <div className="flex items-center gap-2 px-2 pb-2 pt-1">
      <button className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left active:bg-mist" onClick={onOpen} onPointerDown={(e) => e.stopPropagation()}>
        <span className="flex shrink-0 gap-1">{badges.slice(0, 3).map((b) => <LineBadge key={b.id} line={b} />)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-bold">{title}</span>
          <span className="block text-[12px] text-[#5b616b]">{sub} · tap to edit</span>
        </span>
        <ChevronRight size={20} className="shrink-0 text-[#8a8f98]" />
      </button>
      <button className="icon-btn" aria-label="Clear selection" onPointerDown={(e) => e.stopPropagation()} onClick={() => select(null)}><X size={20} /></button>
    </div>
  );
}
