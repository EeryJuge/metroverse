import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { MapView } from '../../map/MapView';
import { useEditor } from '../../store/editorStore';
import { useAutosave, flush } from '../../hooks/useAutosave';
import { useLayout } from '../../hooks/useLayout';
import { DesktopShell } from './DesktopShell';
import { MobileShell } from './MobileShell';
import { activateTool, finishDrawing, TOOLS } from './Controls';

export function EditorScreen({ onExit }: { onExit: () => void }) {
  const layout = useLayout();
  useAutosave();
  useShortcuts();

  const exit = async () => {
    if (useEditor.getState().tool === 'draw') finishDrawing();
    await flush();
    onExit();
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapView />
      {layout === 'mobile' ? <MobileShell onExit={exit} /> : <DesktopShell tablet={layout === 'tablet'} onExit={exit} />}
      <ImportNotice mobile={layout === 'mobile'} />
    </div>
  );
}

/** One-time notice after an import with incomplete data. */
function ImportNotice({ mobile }: { mobile: boolean }) {
  const report = useEditor((s) => s.project?.importReport);
  const [dismissed, setDismissed] = useState(false);
  const fresh = report && Date.now() - Date.parse(report.importedAt) < 60_000;
  const warnings = report?.warnings.filter((w) => w.level === 'warning') ?? [];
  if (!fresh || dismissed || !warnings.length) return null;
  return (
    <div className={`panel absolute z-40 flex items-start gap-3 p-3 ${mobile ? 'inset-x-2' : 'left-1/2 w-[440px] -translate-x-1/2'}`} style={{ top: `calc(var(--safe-top) + ${mobile ? 68 : 124}px)` }} role="alert">
      <AlertTriangle className="mt-0.5 shrink-0 text-[#d98e00]" size={20} />
      <div className="flex-1 text-[14px]">
        <p className="font-bold">OSM data for this city is incomplete</p>
        <p className="mt-0.5 text-[#3a3f47]">{warnings[0].message}{warnings.length > 1 ? ` (+${warnings.length - 1} more under Map & data)` : ''} You can fix it by editing.</p>
      </div>
      <button className="icon-btn -m-1" aria-label="Dismiss" onClick={() => setDismissed(true)}><X size={18} /></button>
    </div>
  );
}

function useShortcuts() {
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (await flush()) s.toast('Saved on this device', 'success');
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === 'Escape' || e.key === 'Enter') {
        if (s.tool === 'draw') finishDrawing();
        else if (s.tool !== 'select') activateTool('select');
        else s.select(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const sel = s.selection;
        if (sel?.kind === 'station') {
          const st = s.project!.network.stations[sel.id];
          if (st && (await s.askConfirm({ title: `Delete ${st.name}?`, confirmLabel: 'Delete', danger: true }))) s.deleteStation(sel.id);
        } else if (sel?.kind === 'segment') {
          if (await s.askConfirm({ title: 'Remove this segment?', confirmLabel: 'Remove', danger: true })) s.removeSegment(sel.lineId, sel.index);
        }
        return;
      }
      const tool = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (tool) activateTool(tool.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
