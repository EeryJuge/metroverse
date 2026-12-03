import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Download, Eye, EyeOff, Info, Plus, RefreshCw, Search } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { stationLineMap } from '../../network/ops';
import { computeStats } from '../../network/stats';
import { formatKm } from '../../lib/geo';
import { fitNetwork, flyTo, getMap } from '../../map/mapRef';
import { BASEMAPS } from '../../map/styles';
import { downloadText, projectToJson, safeFileName } from '../../storage/projectFile';
import { useOnline } from '../../hooks/useLayout';
import { LineBadge } from '../common/LineBadge';
import { ImportRunner } from './ImportRunner';
import type { ImportReport, Network } from '../../network/types';
import { mergeNetworks } from '../../network/ops';
import type { RouteKind } from '../../osm/overpass';
import { KindPicker, loadKinds } from '../common/KindPicker';
import { Modal } from '../common/Feedback';

// ---------------------------------------------------------------- lines

export function LinesPanel({ onPicked }: { onPicked?: () => void }) {
  const net = useEditor((s) => s.project!.network);
  const sel = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const startNewLine = useEditor((s) => s.startNewLine);
  const moveLine = useEditor((s) => s.moveLine);
  const stats = useMemo(() => computeStats(net), [net]);
  const selectedLine = sel?.kind === 'line' ? sel.id : sel?.kind === 'segment' ? sel.lineId : null;

  return (
    <div className="space-y-2">
      <button className="btn-primary w-full" onClick={() => { startNewLine(); onPicked?.(); }}>
        <Plus size={18} /> Create line
      </button>
      {net.lineOrder.length === 0 && (
        <p className="px-2 py-4 text-center text-[15px] text-[#5b616b]">No lines yet. Create one, then tap the map to place stations.</p>
      )}
      <ul className="space-y-0.5">
        {net.lineOrder.map((id, i) => {
          const line = net.lines[id];
          const st = stats.perLine.find((p) => p.id === id);
          const active = selectedLine === id;
          return (
            <li key={id} className={`group flex items-center rounded-xl ${active ? 'bg-mist' : ''}`}>
              <button className="row-btn flex-1" onClick={() => { select({ kind: 'line', id }); fitNetwork(net, id); onPicked?.(); }}>
                <LineBadge line={line} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{line.name}</span>
                  <span className="block text-[13px] text-[#5b616b]">{st?.stations ?? 0} stations · {formatKm(st?.lengthM ?? 0)}</span>
                </span>
              </button>
              <div className="flex flex-col opacity-60 group-hover:opacity-100">
                <button className="icon-btn min-h-[24px]" aria-label="Move up" disabled={i === 0} onClick={() => moveLine(id, -1)}><ChevronUp size={16} /></button>
                <button className="icon-btn min-h-[24px]" aria-label="Move down" disabled={i === net.lineOrder.length - 1} onClick={() => moveLine(id, 1)}><ChevronDown size={16} /></button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- stations

export function StationsPanel({ onPicked }: { onPicked?: () => void }) {
  const net = useEditor((s) => s.project!.network);
  const sel = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const [q, setQ] = useState('');
  const [onlyInterchanges, setOnlyInterchanges] = useState(false);
  const map = useMemo(() => stationLineMap(net), [net]);
  const list = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    return Object.values(net.stations)
      .filter((s) => (!needle || s.name.toLocaleLowerCase().includes(needle)) && (!onlyInterchanges || (map.get(s.id)?.length ?? 0) > 1))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [net.stations, q, onlyInterchanges, map]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a8f98]" />
        <input className="field pl-10" placeholder={`Filter ${Object.keys(net.stations).length} stations`} value={q} onChange={(e) => setQ(e.target.value)} type="search" enterKeyHint="search" />
      </div>
      <label className="flex min-h-[40px] items-center gap-2 px-1 text-[14px] font-semibold">
        <input type="checkbox" className="h-5 w-5 accent-ink" checked={onlyInterchanges} onChange={(e) => setOnlyInterchanges(e.target.checked)} />
        Interchanges only
      </label>
      {list.length === 0 && <p className="px-2 py-4 text-center text-[15px] text-[#5b616b]">{Object.keys(net.stations).length ? 'No matching stations.' : 'No stations yet.'}</p>}
      <ul>
        {list.slice(0, 400).map((s) => {
          const lines = (map.get(s.id) ?? []).map((id) => net.lines[id]);
          return (
            <li key={s.id}>
              <button className={`row-btn ${sel?.kind === 'station' && sel.id === s.id ? 'bg-mist' : ''}`} onClick={() => { select({ kind: 'station', id: s.id }); flyTo(s.coord); onPicked?.(); }}>
                <span className={`block shrink-0 rounded-full bg-white ${lines.length > 1 ? 'h-[18px] w-[18px] border-[4px] border-ink' : 'h-[14px] w-[14px] border-[3px]'}`} style={lines.length === 1 ? { borderColor: lines[0].color } : lines.length ? undefined : { borderColor: '#8a8f98' }} />
                <span className="min-w-0 flex-1 truncate text-[15px]">{s.name}</span>
                <span className="flex shrink-0 gap-1">{lines.slice(0, 4).map((l) => <LineBadge key={l.id} line={l} size="sm" />)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {list.length > 400 && <p className="px-2 text-[13px] text-[#5b616b]">Showing 400 of {list.length}. Use the filter to narrow down.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- statistics

export function StatsPanel() {
  const net = useEditor((s) => s.project!.network);
  const s = useMemo(() => computeStats(net), [net]);
  const tiles: [string, string][] = [
    ['Lines', String(s.lines)],
    ['Stations', String(s.stations)],
    ['Interchanges', String(s.interchanges)],
    ['Walking transfers', String(s.transfers)],
    ['Route length', formatKm(s.totalLengthM)],
    ['Avg. spacing', s.avgSpacingM ? formatKm(s.avgSpacingM) : '—'],
    ['Terminals', String(s.terminals)],
    ['Line connections', String(s.lineConnections)],
    ['Not on a line', String(s.unlinkedStations)],
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-mist px-3 py-2.5">
            <div className="text-[13px] font-semibold text-[#5b616b]">{k}</div>
            <div className="text-[22px] font-extrabold tabular-nums leading-tight">{v}</div>
          </div>
        ))}
      </div>
      {s.perLine.length > 0 && (
        <table className="w-full text-[14px]">
          <thead>
            <tr className="text-left text-[12px] font-semibold text-[#5b616b]">
              <th className="py-1 font-semibold">Line</th>
              <th className="py-1 text-right font-semibold">Stations</th>
              <th className="py-1 text-right font-semibold">Length</th>
              <th className="py-1 text-right font-semibold">Spacing</th>
            </tr>
          </thead>
          <tbody>
            {s.perLine.map((p) => (
              <tr key={p.id} className="border-t border-[#eef0f2]">
                <td className="py-1.5"><LineBadge line={net.lines[p.id]} size="sm" /></td>
                <td className="py-1.5 text-right tabular-nums">{p.stations}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatKm(p.lengthM)}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{p.avgSpacingM ? formatKm(p.avgSpacingM) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-[12px] text-[#8a8f98]">Distances are great-circle lengths along each segment's geometry, from real coordinates.</p>
    </div>
  );
}

// ---------------------------------------------------------------- map & data

export function MapDataPanel() {
  const project = useEditor((s) => s.project!);
  const mapStyle = useEditor((s) => s.mapStyle);
  const setMapStyle = useEditor((s) => s.setMapStyle);
  const layers = useEditor((s) => s.layers);
  const setLayer = useEditor((s) => s.setLayer);
  const [showWarnings, setShowWarnings] = useState(false);
  const [importArea, setImportArea] = useState<[number, number, number, number] | null>(null);
  const [kinds, setKinds] = useState<RouteKind[]>(loadKinds);
  const online = useOnline();
  const report = project.importReport;

  const toggles: [keyof typeof layers, string, boolean][] = [
    ['lines', 'Lines', true],
    ['stations', 'Stations', true],
    ['labels', 'Station names', true],
    ['original', 'Original OSM network (reference)', !!project.originalNetworkSnapshot],
  ];

  const viewBbox = (): [number, number, number, number] | null => {
    const b = getMap()?.getBounds();
    return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
  };

  return (
    <div className="space-y-5">
      <section>
        <h3 className="label">Map style</h3>
        <div className="grid grid-cols-2 gap-2">
          {BASEMAPS.map((b) => (
            <button key={b.id} disabled={!!b.unavailable} title={b.unavailable} onClick={() => setMapStyle(b.id)}
              className={`min-h-[48px] rounded-xl px-3 text-left text-[14px] font-semibold ${mapStyle === b.id ? 'bg-ink text-white' : 'bg-mist'} disabled:opacity-45`}>
              {b.label}
              {b.unavailable && <span className="block text-[11px] font-normal">Not configured</span>}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="label">Layers</h3>
        {toggles.filter((t) => t[2]).map(([k, label]) => (
          <button key={k} className="row-btn" onClick={() => setLayer(k, !layers[k])} aria-pressed={layers[k]}>
            {layers[k] ? <Eye size={20} /> : <EyeOff size={20} className="text-[#8a8f98]" />}
            <span className={`flex-1 text-[15px] ${layers[k] ? '' : 'text-[#8a8f98]'}`}>{label}</span>
          </button>
        ))}
      </section>

      <section className="space-y-2">
        <h3 className="label">OpenStreetMap data</h3>
        {report ? (
          <div className="rounded-xl bg-mist p-3 text-[14px]">
            {report.error ? (
              <p className="font-semibold text-[#c4201a]">Import failed: {report.error}</p>
            ) : (
              <p><span className="font-semibold">Imported {report.lineCount} lines, {report.stationCount} stations</span> on {new Date(report.importedAt).toLocaleString()}.</p>
            )}
            <p className="mt-1 text-[12px] text-[#5b616b]">{report.source}</p>
            {report.warnings.length > 0 && (
              <button className="mt-2 flex min-h-[40px] items-center gap-2 font-semibold text-[#a86a00]" onClick={() => setShowWarnings(!showWarnings)}>
                <AlertTriangle size={18} /> {report.warnings.length} data note{report.warnings.length > 1 ? 's' : ''} {showWarnings ? '▴' : '▾'}
              </button>
            )}
            {showWarnings && (
              <ul className="mt-1 space-y-1.5">
                {report.warnings.map((w, i) => (
                  <li key={i} className="flex gap-2 text-[13px]">
                    {w.level === 'warning' ? <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#d98e00]" /> : <Info size={15} className="mt-0.5 shrink-0 text-[#0a5cff]" />}
                    <span>{w.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-[14px] text-[#5b616b]">This project started from an empty map. You can still pull in the real network as a starting point.</p>
        )}
        <p className="text-[12px] text-[#8a8f98]">Your edits stay in this app. Nothing is ever uploaded to OpenStreetMap.</p>
        <span className="label mt-3">Import from OpenStreetMap</span>
        <KindPicker value={kinds} onChange={setKinds} />
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-soft px-2 text-[14px]" disabled={!online || !kinds.length} onClick={() => setImportArea(project.city.bbox)}><RefreshCw size={17} />Import city</button>
          <button className="btn-soft px-2 text-[14px]" disabled={!online || !kinds.length} onClick={() => setImportArea(viewBbox())}><RefreshCw size={17} />Import view</button>
        </div>
        {!online && <p className="text-[13px] text-[#a86a00]">Offline — importing needs a connection. Editing keeps working.</p>}
      </section>

      <section>
        <h3 className="label">Backup</h3>
        <button className="btn-soft w-full" onClick={() => downloadText(`${safeFileName(project.name)}.metroverse.json`, projectToJson(project))}>
          <Download size={18} /> Export project (JSON)
        </button>
      </section>

      {importArea && <EditorImport bbox={importArea} kinds={kinds} onClose={() => setImportArea(null)} />}
    </div>
  );
}

function EditorImport({ bbox, kinds, onClose }: { bbox: [number, number, number, number]; kinds: RouteKind[]; onClose: () => void }) {
  const project = useEditor((s) => s.project!);
  const commit = useEditor((s) => s.commit);
  const patch = useEditor((s) => s.patchProject);
  const toast = useEditor((s) => s.toast);
  const [result, setResult] = useState<{ network: Network; report: ImportReport } | null>(null);
  const hasContent = project.network.lineOrder.length > 0 || Object.keys(project.network.stations).length > 0;

  const replace = (network: Network, report: ImportReport) => {
    commit(() => network);
    patch({ originalNetworkSnapshot: network, importReport: report });
    fitNetwork(network);
    toast(`Imported ${report.lineCount} lines`, 'success');
    onClose();
  };
  const add = (network: Network, report: ImportReport) => {
    const r = mergeNetworks(project.network, network);
    commit(() => r.net);
    const snap = project.originalNetworkSnapshot ? mergeNetworks(project.originalNetworkSnapshot, network).net : network;
    patch({ originalNetworkSnapshot: snap, importReport: { ...report, warnings: [...report.warnings] } });
    toast(`Added ${r.addedLines} lines${r.sharedStations ? ` · ${r.sharedStations} shared stations` : ''}`, 'success');
    onClose();
  };

  if (result) {
    return (
      <Modal onClose={onClose} labelledBy="merge-title">
        <div className="p-6">
          <h2 id="merge-title" className="text-[20px] font-extrabold leading-tight">{result.report.lineCount} lines found</h2>
          <p className="mt-2 text-[15px] text-[#5b616b]">Add them to your current network, or replace everything? Stations with the same name nearby become shared interchanges. You can undo either.</p>
          <div className="mt-6 flex flex-col gap-2">
            <button data-autofocus className="btn-primary" disabled={!result.report.lineCount} onClick={() => add(result.network, result.report)}>Add to my network</button>
            <button className="btn-soft text-[#c4201a]" onClick={() => replace(result.network, result.report)}>Replace everything</button>
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <ImportRunner
      bbox={bbox}
      kinds={kinds}
      onCancel={onClose}
      onDone={({ network, report }) => (hasContent ? setResult({ network, report }) : replace(network, report))}
    />
  );
}
