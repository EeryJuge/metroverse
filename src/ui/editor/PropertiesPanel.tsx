import { useMemo } from 'react';
import { ArrowLeftRight, Crosshair, Move, Plus, Scissors, Spline, Trash2, Waypoints } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { LINE_PALETTE, isLoop, lineLength, segmentCoords, stationLineMap, terminalStationIds, transferLinks } from '../../network/ops';
import { LINE_TYPES, STATION_TYPES, type Line, type LngLat, type Station } from '../../network/types';
import { formatKm, haversine, polylineLength } from '../../lib/geo';
import { fitNetwork, flyTo } from '../../map/mapRef';
import { LineBadge } from '../common/LineBadge';

export function PropertiesPanel({ onPicked }: { onPicked?: () => void }) {
  const sel = useEditor((s) => s.selection);
  const net = useEditor((s) => s.project!.network);
  if (!sel) return <EmptyProps />;
  if (sel.kind === 'station') {
    const st = net.stations[sel.id];
    return st ? <StationProps st={st} /> : <EmptyProps />;
  }
  const lineId = sel.kind === 'line' ? sel.id : sel.lineId;
  const line = net.lines[lineId];
  if (!line) return <EmptyProps />;
  return (
    <div className="space-y-5">
      {sel.kind === 'segment' && line.segments[sel.index] && <SegmentProps line={line} index={sel.index} />}
      <LineProps line={line} onPicked={onPicked} />
    </div>
  );
}

function EmptyProps() {
  return (
    <div className="px-1 py-6 text-center text-[15px] text-[#5b616b]">
      <Waypoints className="mx-auto mb-3 text-[#b4b8bf]" size={36} />
      <p className="font-semibold text-ink">Nothing selected</p>
      <p className="mt-1">Tap a station or a line on the map to edit it.</p>
    </div>
  );
}

// ---------------------------------------------------------------- station

function StationProps({ st }: { st: Station }) {
  const net = useEditor((s) => s.project!.network);
  const update = useEditor((s) => s.updateStation);
  const del = useEditor((s) => s.deleteStation);
  const ask = useEditor((s) => s.askConfirm);
  const setTool = useEditor((s) => s.setTool);
  const select = useEditor((s) => s.select);
  const lineIds = useMemo(() => stationLineMap(net).get(st.id) ?? [], [net, st.id]);
  const terminal = useMemo(() => terminalStationIds(net).has(st.id), [net, st.id]);
  const lines = lineIds.map((id) => net.lines[id]);
  const transfers = useMemo(() => {
    const map = stationLineMap(net);
    return transferLinks(net)
      .filter((l) => l.a === st.id || l.b === st.id)
      .map((l) => {
        const other = net.stations[l.a === st.id ? l.b : l.a];
        return { st: other, d: l.distanceM, lines: (map.get(other.id) ?? []).map((id) => net.lines[id]) };
      });
  }, [net, st.id]);
  const merge = useEditor((s) => s.mergeStations);
  const neighbours = useMemo(() => {
    const map = stationLineMap(net);
    return nearestNeighbours(net.stations, st).map((n) => ({ ...n, lines: (map.get(n.id) ?? []).map((id) => net.lines[id]) }));
  }, [net, st]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {lines.map((l) => (
          <button key={l.id} onClick={() => select({ kind: 'line', id: l.id })} aria-label={`Select line ${l.number}`}>
            <LineBadge line={l} />
          </button>
        ))}
        {(lineIds.length > 1 || transfers.length > 0) && <Tag tone="ink">Interchange</Tag>}
        {terminal && <Tag>Terminal</Tag>}
        {!lineIds.length && <Tag>Not on a line</Tag>}
      </div>

      <div>
        <label className="label" htmlFor="st-name">Station name</label>
        <input id="st-name" className="field text-[17px] font-semibold" value={st.name} enterKeyHint="done"
          onChange={(e) => update(st.id, { name: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </div>

      <div>
        <span className="label">Station type</span>
        <div className="grid grid-cols-3 gap-1.5">
          {STATION_TYPES.map((t) => (
            <button key={t.value} onClick={() => update(st.id, { type: t.value })}
              className={`min-h-[44px] rounded-xl text-[14px] font-semibold ${st.type === t.value ? 'bg-ink text-white' : 'bg-mist'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Platforms" value={st.platforms} min={1} max={20} onChange={(v) => update(st.id, { platforms: v })} />
        <NumberField label="Opening year" value={st.openingYear} min={1850} max={2200} onChange={(v) => update(st.id, { openingYear: v })} />
      </div>

      <CoordFields coord={st.coord} onChange={(c) => update(st.id, { coord: c })} />

      <div>
        <label className="label" htmlFor="st-notes">Notes</label>
        <textarea id="st-notes" className="field min-h-[80px] py-2.5" rows={3} value={st.notes ?? ''} onChange={(e) => update(st.id, { notes: e.target.value || undefined })} />
      </div>

      {(lineIds.length > 1 || transfers.length > 0) && (
        <div className="rounded-xl bg-mist p-3 text-[14px]">
          <p className="font-semibold">Transfers</p>
          {lineIds.length > 1 && <p className="mt-1 text-[#5b616b]">Same platform area: {lines.map((l) => l.number).join(', ')}.</p>}
          {transfers.map((t) => (
            <button key={t.st.id} className="mt-1 flex min-h-[40px] w-full items-center gap-2 text-left" onClick={() => { select({ kind: 'station', id: t.st.id }); flyTo(t.st.coord); }}>
              {t.lines.map((l) => <LineBadge key={l.id} line={l} size="sm" />)}
              <span className="flex-1 truncate font-semibold">{t.st.name}</span>
              <span className="text-[13px] text-[#5b616b]">{Math.round(t.d)} m walk</span>
            </button>
          ))}
        </div>
      )}
      {neighbours.length > 0 && (
        <div>
          <span className="label">Nearby stations · merge to make one interchange</span>
          <ul className="space-y-1">
            {neighbours.map((n) => (
              <li key={n.id} className="flex items-center gap-2 rounded-xl bg-mist py-1 pl-3 pr-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{n.name}</span>
                  <span className="flex items-center gap-1 text-[12px] text-[#5b616b]">
                    {formatKm(n.d)} {n.lines.map((l) => <LineBadge key={l.id} line={l} size="sm" />)}
                  </span>
                </span>
                <button className="btn-ghost min-h-[40px] px-3 text-[13px]" onClick={() => { select({ kind: 'station', id: n.id }); flyTo(n.coord); }}>Show</button>
                <button className="btn-primary min-h-[40px] px-3 text-[13px]" onClick={async () => {
                  if (await ask({ title: `Merge ${n.name} into ${st.name}?`, body: `Lines at ${n.name} will stop at ${st.name} instead, making one interchange. You can undo this.`, confirmLabel: 'Merge' })) merge(st.id, n.id);
                }}>Merge</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        <button className="btn-soft px-2 text-[14px]" onClick={() => flyTo(st.coord, 15)}><Crosshair size={18} />Focus</button>
        <button className="btn-soft px-2 text-[14px]" onClick={() => setTool('move')}><Move size={18} />Move</button>
        <button className="btn-soft px-2 text-[14px] text-[#c4201a]" onClick={async () => {
          if (await ask({ title: `Delete ${st.name}?`, body: lineIds.length ? `It is removed from ${lines.map((l) => l.number).join(', ')}.` : undefined, confirmLabel: 'Delete', danger: true })) del(st.id);
        }}><Trash2 size={18} />Delete</button>
      </div>
      {st.osmRefs?.length ? <p className="text-[12px] text-[#8a8f98]">Imported from OSM ({st.osmRefs.slice(0, 3).join(', ')}{st.osmRefs.length > 3 ? '…' : ''}). Changes stay in this project.</p> : null}
    </div>
  );
}

function nearestNeighbours(stations: Record<string, Station>, st: Station) {
  return Object.values(stations)
    .filter((s) => s.id !== st.id)
    .map((s) => ({ id: s.id, name: s.name, coord: s.coord, d: haversine(s.coord, st.coord) }))
    .filter((n) => n.d < 1500)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
}

// ---------------------------------------------------------------- line


function LineProps({ line, onPicked }: { line: Line; onPicked?: () => void }) {
  const net = useEditor((s) => s.project!.network);
  const update = useEditor((s) => s.updateLine);
  const setActive = useEditor((s) => s.setActiveLine);
  const reverse = useEditor((s) => s.reverseLine);
  const del = useEditor((s) => s.deleteLine);
  const ask = useEditor((s) => s.askConfirm);
  const select = useEditor((s) => s.select);
  const length = useMemo(() => lineLength(net, line), [net, line]);
  const loop = isLoop(line);
  const uniqueStations = new Set(line.stationIds).size;
  const linesAt = useMemo(() => stationLineMap(net), [net]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <LineBadge line={line} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-extrabold">{line.name}</p>
          <p className="text-[13px] text-[#5b616b]">
            {uniqueStations} stations · {formatKm(length)}{loop ? ' · loop' : ''}
            {line.segments.length ? ` · avg ${formatKm(length / line.segments.length)}` : ''}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[96px_1fr] gap-3">
        <div>
          <label className="label" htmlFor="ln-num">Symbol</label>
          <input id="ln-num" className="field font-extrabold" maxLength={6} value={line.number} onChange={(e) => update(line.id, { number: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="ln-name">Line name</label>
          <input id="ln-name" className="field" value={line.name} enterKeyHint="done" onChange={(e) => update(line.id, { name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        </div>
      </div>

      <div>
        <span className="label">Colour</span>
        <div className="flex flex-wrap gap-2">
          {LINE_PALETTE.map((c) => (
            <button key={c} aria-label={`Colour ${c}`} onClick={() => update(line.id, { color: c })}
              className="h-11 w-11 rounded-xl ring-offset-2 transition" style={{ background: c, boxShadow: line.color.toLowerCase() === c ? `0 0 0 3px #fff, 0 0 0 5px ${c}` : undefined }} />
          ))}
          <label className="relative h-11 w-11 cursor-pointer overflow-hidden rounded-xl bg-mist" title="Custom colour">
            <input type="color" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={line.color} onChange={(e) => update(line.id, { color: e.target.value })} aria-label="Custom colour" />
            <Plus size={18} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
          </label>
        </div>
      </div>

      <div>
        <span className="label">Type</span>
        <div className="grid grid-cols-2 gap-1.5">
          {LINE_TYPES.map((t) => (
            <button key={t.value} onClick={() => update(line.id, { type: t.value })} className={`min-h-[44px] rounded-xl text-[14px] font-semibold ${line.type === t.value ? 'bg-ink text-white' : 'bg-mist'}`}>{t.label}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button className="btn-primary px-2 text-[14px]" disabled={loop} onClick={() => { setActive(line.id, false); onPicked?.(); }}><Plus size={18} />Extend end</button>
        <button className="btn-soft px-2 text-[14px]" disabled={loop || line.stationIds.length < 1} onClick={() => { setActive(line.id, true); onPicked?.(); }}><Plus size={18} />Extend start</button>
        <button className="btn-soft px-2 text-[14px]" disabled={line.stationIds.length < 2} onClick={() => reverse(line.id)}><ArrowLeftRight size={18} />Reverse</button>
        <button className="btn-soft px-2 text-[14px]" disabled={!line.stationIds.length} onClick={() => { fitNetwork(net, line.id); onPicked?.(); }}><Crosshair size={18} />Show line</button>
      </div>

      {line.stationIds.length > 0 && (
        <div>
          <span className="label">Stations ({line.stationIds[0] === line.stationIds[line.stationIds.length - 1] && loop ? 'loop' : `${line.stationIds.length}`})</span>
          <ol className="relative ml-1">
            {(loop ? line.stationIds.slice(0, -1) : line.stationIds).map((sid, i, arr) => {
              const s = net.stations[sid];
              if (!s) return null;
              const others = (linesAt.get(sid) ?? []).filter((l) => l !== line.id).map((l) => net.lines[l]);
              const end = !loop && (i === 0 || i === arr.length - 1);
              return (
                <li key={`${sid}-${i}`} className="relative">
                  {i < arr.length - 1 || loop ? <span className="absolute left-[13px] top-6 h-full w-[5px]" style={{ background: line.color }} /> : null}
                  <button className="row-btn relative min-h-[44px] pl-1" onClick={() => { select({ kind: 'station', id: sid }); flyTo(s.coord); onPicked?.(); }}>
                    <span className="relative z-10 grid h-[30px] w-[30px] shrink-0 place-items-center">
                      <span className={`block rounded-full bg-white ${others.length ? 'h-[22px] w-[22px] border-[4px] border-ink' : end ? 'h-[20px] w-[20px] border-[4px]' : 'h-[16px] w-[16px] border-[4px]'}`} style={others.length ? undefined : { borderColor: line.color }} />
                    </span>
                    <span className="flex-1 truncate text-[15px]">{s.name}</span>
                    {others.map((o) => <LineBadge key={o.id} line={o} size="sm" />)}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <button className="btn-soft w-full text-[#c4201a]" onClick={async () => {
        const ok = await ask({ title: `Delete line ${line.number}?`, body: 'Stations used only by this line are deleted too; shared stations stay.', confirmLabel: 'Delete line', danger: true });
        if (ok) del(line.id, true);
      }}><Trash2 size={18} />Delete line</button>
    </div>
  );
}

// ---------------------------------------------------------------- segment

function SegmentProps({ line, index }: { line: Line; index: number }) {
  const net = useEditor((s) => s.project!.network);
  const insert = useEditor((s) => s.insertStationOnSegment);
  const straighten = useEditor((s) => s.straightenSegment);
  const remove = useEditor((s) => s.removeSegment);
  const ask = useEditor((s) => s.askConfirm);
  const seg = line.segments[index];
  const coords = segmentCoords(net, seg) ?? [];
  const len = polylineLength(coords);
  const a = net.stations[seg.from]?.name;
  const b = net.stations[seg.to]?.name;
  const middle = !isLoop(line) && index > 0 && index < line.segments.length - 1;
  return (
    <div className="rounded-2xl border border-[#e6e8eb] p-3">
      <p className="text-[13px] font-semibold text-[#5b616b]">Selected segment</p>
      <p className="mt-0.5 text-[16px] font-bold">{a} → {b}</p>
      <p className="text-[13px] text-[#5b616b]">{formatKm(len)}{seg.via.length ? ' · follows track geometry' : ' · straight'}</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <button className="btn-soft px-1 text-[13px]" onClick={() => insert(line.id, index, pointAlong(coords, 0.5))}><Plus size={16} />Station</button>
        <button className="btn-soft px-1 text-[13px]" disabled={!seg.via.length} onClick={() => straighten(line.id, index)}><Spline size={16} />Straight</button>
        <button className="btn-soft px-1 text-[13px] text-[#c4201a]" onClick={async () => {
          const ok = await ask({ title: `Remove ${a} – ${b}?`, body: middle ? `${line.number} will be split into two lines.` : undefined, confirmLabel: 'Remove', danger: true });
          if (ok) remove(line.id, index);
        }}><Scissors size={16} />Remove</button>
      </div>
    </div>
  );
}

function pointAlong(coords: LngLat[], f: number): LngLat {
  const total = polylineLength(coords);
  let target = total * f;
  for (let i = 1; i < coords.length; i++) {
    const d = haversine(coords[i - 1], coords[i]);
    if (d >= target && d > 0) {
      const t = target / d;
      return [coords[i - 1][0] + t * (coords[i][0] - coords[i - 1][0]), coords[i - 1][1] + t * (coords[i][1] - coords[i - 1][1])];
    }
    target -= d;
  }
  return coords[coords.length - 1];
}

// ---------------------------------------------------------------- small fields

function Tag({ children, tone }: { children: React.ReactNode; tone?: 'ink' }) {
  return <span className={`inline-flex h-6 items-center rounded-lg px-2 text-[12px] font-bold ${tone === 'ink' ? 'bg-ink text-white' : 'bg-mist text-[#3a3f47]'}`}>{children}</span>;
}

function NumberField({ label, value, onChange, min, max }: { label: string; value?: number; onChange: (v: number | undefined) => void; min: number; max: number }) {
  const id = `nf-${label.replace(/\s/g, '')}`;
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className="field" type="number" inputMode="numeric" min={min} max={max} value={value ?? ''} placeholder="—"
        onChange={(e) => {
          const v = e.target.value === '' ? undefined : Math.round(Number(e.target.value));
          onChange(v === undefined || Number.isNaN(v) ? undefined : Math.max(min, Math.min(max, v)));
        }} />
    </div>
  );
}

function CoordFields({ coord, onChange }: { coord: LngLat; onChange: (c: LngLat) => void }) {
  const set = (i: 0 | 1, raw: string) => {
    const v = Number(raw.replace(',', '.'));
    if (!raw.trim() || !Number.isFinite(v) || v === coord[i]) return;
    if (i === 1 && Math.abs(v) > 85) return;
    if (i === 0 && Math.abs(v) > 180) return;
    const c: LngLat = [...coord];
    c[i] = v;
    onChange(c);
  };
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="label" htmlFor="st-lat">Latitude</label>
        <input id="st-lat" key={`lat${coord[1]}`} className="field tabular-nums" type="text" inputMode="decimal" defaultValue={coord[1].toFixed(6)} onBlur={(e) => set(1, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </div>
      <div>
        <label className="label" htmlFor="st-lng">Longitude</label>
        <input id="st-lng" key={`lng${coord[0]}`} className="field tabular-nums" type="text" inputMode="decimal" defaultValue={coord[0].toFixed(6)} onBlur={(e) => set(0, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </div>
    </div>
  );
}
