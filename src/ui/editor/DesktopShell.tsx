import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, PanelLeft, PanelRight, WifiOff } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { computeStats } from '../../network/stats';
import { downloadText, projectToJson, safeFileName } from '../../storage/projectFile';
import { useOnline } from '../../hooks/useLayout';
import { LinesPanel, MapDataPanel, StationsPanel, StatsPanel } from './Panels';
import { PropertiesPanel } from './PropertiesPanel';
import { MapControls, PlaceSearch, SaveButton, TOOLS, ToolHint, UndoRedo, activateTool } from './Controls';

type LeftTab = 'lines' | 'stations' | 'data';
type RightTab = 'props' | 'stats';

/** Desktop (≥1280px) and tablet layout: floating side panels over a full-bleed map. */
export function DesktopShell({ tablet, onExit }: { tablet: boolean; onExit: () => void }) {
  const project = useEditor((s) => s.project!);
  const selection = useEditor((s) => s.selection);
  const [leftOpen, setLeftOpen] = useState(!tablet);
  const [rightOpen, setRightOpen] = useState(!tablet);
  const [leftTab, setLeftTab] = useState<LeftTab>('lines');
  const [rightTab, setRightTab] = useState<RightTab>('stats');

  useEffect(() => {
    setLeftOpen(!tablet);
    setRightOpen(!tablet);
  }, [tablet]);

  // Selecting something brings up its properties.
  useEffect(() => {
    if (selection && useEditor.getState().tool !== 'draw') {
      setRightTab('props');
      setRightOpen(true);
      if (tablet) setLeftOpen(false);
    }
  }, [selection, tablet]);

  const closeOnTablet = () => tablet && setLeftOpen(false);

  return (
    <>
      {/* top toolbar */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex flex-col items-center gap-2 px-3" style={{ top: 'calc(var(--safe-top) + 12px)' }}>
        <div className="panel pointer-events-auto flex items-center gap-0.5 p-1">
          {tablet && (
            <button className="icon-btn" aria-label="Toggle lines panel" aria-pressed={leftOpen} onClick={() => setLeftOpen(!leftOpen)}><PanelLeft size={20} /></button>
          )}
          <ToolButtons />
          <span className="mx-1 h-7 w-px bg-[#e6e8eb]" />
          <UndoRedo />
          <SaveButton />
          <button className="icon-btn" aria-label="Export project JSON" title="Export project (JSON)" onClick={() => downloadText(`${safeFileName(project.name)}.metroverse.json`, projectToJson(project))}><Download size={20} /></button>
          {tablet && (
            <button className="icon-btn" aria-label="Toggle properties panel" aria-pressed={rightOpen} onClick={() => setRightOpen(!rightOpen)}><PanelRight size={20} /></button>
          )}
        </div>
        <div className={`pointer-events-auto ${tablet ? 'w-[min(640px,calc(100vw-24px))]' : 'w-[min(640px,calc(100vw-680px))]'}`}><ToolHint touch={tablet} /></div>
      </div>

      {/* left panel */}
      {leftOpen ? (
        <aside className="panel absolute bottom-16 left-3 z-30 flex w-[300px] flex-col overflow-hidden" style={{ top: `calc(var(--safe-top) + ${tablet ? 72 : 12}px)` }} aria-label="Project panel">
          <div className="border-b border-[#eef0f2] p-3">
            <div className="flex items-center gap-1">
              <button className="icon-btn -ml-1" onClick={onExit} aria-label="Back to projects"><ArrowLeft size={20} /></button>
              <span className="text-[13px] font-extrabold tracking-wide">METROVERSE</span>
              {!tablet ? null : <button className="icon-btn ml-auto" aria-label="Hide panel" onClick={() => setLeftOpen(false)}><ChevronLeft size={20} /></button>}
            </div>
            <ProjectName />
            <p className="truncate px-1 text-[13px] text-[#5b616b]" title={project.city.displayName}>{project.city.name}</p>
            <div className="mt-3"><PlaceSearch /></div>
          </div>
          <div className="mx-3 mt-3 flex rounded-xl bg-mist p-1" role="tablist">
            {(['lines', 'stations', 'data'] as LeftTab[]).map((t) => (
              <button key={t} role="tab" aria-selected={leftTab === t} className="tab" onClick={() => setLeftTab(t)}>
                {t === 'lines' ? 'Lines' : t === 'stations' ? 'Stations' : 'Map & data'}
              </button>
            ))}
          </div>
          <div className="scroll-y flex-1 p-3">
            {leftTab === 'lines' && <LinesPanel onPicked={closeOnTablet} />}
            {leftTab === 'stations' && <StationsPanel onPicked={closeOnTablet} />}
            {leftTab === 'data' && <MapDataPanel />}
          </div>
        </aside>
      ) : !tablet ? (
        <button className="panel absolute left-3 top-3 z-30 icon-btn" onClick={() => setLeftOpen(true)} aria-label="Show panel"><ChevronRight size={20} /></button>
      ) : null}

      {/* right panel */}
      {rightOpen && (
        <aside className="panel absolute bottom-16 right-3 z-30 flex w-[320px] flex-col overflow-hidden" style={{ top: `calc(var(--safe-top) + ${tablet ? 72 : 12}px)` }} aria-label="Properties panel">
          <div className="flex items-center gap-1 p-3 pb-0">
            <div className="flex flex-1 rounded-xl bg-mist p-1" role="tablist">
              <button role="tab" aria-selected={rightTab === 'props'} className="tab" onClick={() => setRightTab('props')}>Properties</button>
              <button role="tab" aria-selected={rightTab === 'stats'} className="tab" onClick={() => setRightTab('stats')}>Statistics</button>
            </div>
            <button className="icon-btn" aria-label="Hide panel" onClick={() => setRightOpen(false)}><ChevronRight size={20} /></button>
          </div>
          <div className="scroll-y flex-1 p-3">{rightTab === 'props' ? <PropertiesPanel /> : <StatsPanel />}</div>
        </aside>
      )}

      <MapControls className={`absolute bottom-20 z-20 ${rightOpen ? 'right-[344px]' : 'right-3'}`} />
      <StatusBar />
    </>
  );
}

function ToolButtons() {
  const tool = useEditor((s) => s.tool);
  return (
    <>
      {TOOLS.map((t) => (
        <button key={t.id} className={`btn min-h-[44px] px-3 text-[14px] ${tool === t.id ? 'bg-ink text-white' : 'hover:bg-mist'}`} onClick={() => activateTool(t.id)} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`}>
          <t.icon size={18} />
          <span className="hidden min-[1360px]:inline">{t.label}</span>
        </button>
      ))}
    </>
  );
}

function ProjectName() {
  const name = useEditor((s) => s.project!.name);
  const patch = useEditor((s) => s.patchProject);
  return (
    <input className="mt-1 w-full rounded-lg bg-transparent px-1 py-1 text-[20px] font-extrabold leading-tight outline-none hover:bg-mist focus:bg-mist" value={name}
      onChange={(e) => patch({ name: e.target.value })} aria-label="Project name" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
  );
}

function StatusBar() {
  const net = useEditor((s) => s.project!.network);
  const city = useEditor((s) => s.project!.city.name);
  const zoom = useEditor((s) => s.zoom);
  const dirty = useEditor((s) => s.dirty);
  const online = useOnline();
  const st = useMemo(() => computeStats(net), [net]);
  return (
    <div className="panel absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap px-4 py-2 text-[13px] text-[#3a3f47]" style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}>
      <span className="tabular-nums">z {zoom.toFixed(1)}</span>
      <span className="font-semibold">{city}</span>
      <span>{st.lines} lines</span>
      <span>{st.stations} stations</span>
      <span>{st.interchanges} interchanges</span>
      <span className={dirty ? 'text-[#a86a00]' : 'text-[#00a05a]'}>{dirty ? 'Unsaved' : 'Saved'}</span>
      {!online && <span className="flex items-center gap-1 text-[#a86a00]"><WifiOff size={14} />Offline</span>}
    </div>
  );
}
