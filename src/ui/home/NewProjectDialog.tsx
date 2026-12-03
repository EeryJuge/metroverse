import { useState } from 'react';
import { ArrowLeft, Loader2, Map as MapIcon, Search, TrainFront } from 'lucide-react';
import { searchPlaces, type PlaceResult } from '../../osm/nominatim';
import type { CityInfo, ImportReport, Network, Project, ProjectMode } from '../../network/types';
import { emptyNetwork } from '../../network/types';
import { uid } from '../../lib/id';
import { Modal } from '../common/Feedback';
import { ImportRunner } from '../editor/ImportRunner';
import type { RouteKind } from '../../osm/overpass';

/** A few well-known cities so the first project works without a search round-trip. */
const QUICK: CityInfo[] = [
  { name: 'İstanbul', displayName: 'İstanbul, Türkiye', center: [28.98, 41.04], bbox: [28.55, 40.8, 29.45, 41.3] },
  { name: 'Ankara', displayName: 'Ankara, Türkiye', center: [32.85, 39.93], bbox: [32.55, 39.8, 33.05, 40.05] },
  { name: 'İzmir', displayName: 'İzmir, Türkiye', center: [27.14, 38.42], bbox: [26.95, 38.3, 27.3, 38.55] },
  { name: 'London', displayName: 'London, United Kingdom', center: [-0.12, 51.507], bbox: [-0.55, 51.28, 0.3, 51.7] },
  { name: 'Paris', displayName: 'Paris, France', center: [2.35, 48.857], bbox: [2.1, 48.7, 2.6, 48.98] },
  { name: 'Berlin', displayName: 'Berlin, Germany', center: [13.4, 52.52], bbox: [13.08, 52.33, 13.77, 52.68] },
  { name: 'Madrid', displayName: 'Madrid, Spain', center: [-3.7, 40.42], bbox: [-3.9, 40.25, -3.5, 40.6] },
  { name: 'New York', displayName: 'New York, United States', center: [-73.95, 40.72], bbox: [-74.27, 40.49, -73.68, 40.92] },
];

export function NewProjectDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (p: Project) => void }) {
  const [step, setStep] = useState<'city' | 'mode'>('city');
  const [city, setCity] = useState<CityInfo | null>(null);
  const [mode, setMode] = useState<ProjectMode>('existing');
  const [name, setName] = useState('');
  const [lightRail, setLightRail] = useState(true);
  const [importing, setImporting] = useState(false);

  const pickCity = (c: CityInfo) => {
    setCity(c);
    setName(`My ${c.name}`);
    setStep('mode');
  };

  const build = (network: Network, m: ProjectMode, report?: ImportReport): Project => {
    const now = new Date().toISOString();
    return {
      id: uid('prj'),
      name: name.trim() || `My ${city!.name}`,
      city: city!,
      mode: m,
      createdAt: now,
      updatedAt: now,
      network,
      originalNetworkSnapshot: m === 'existing' && report && !report.error ? structuredClone(network) : undefined,
      importReport: report,
      mapStyle: 'light',
    };
  };

  const create = () => {
    if (!city) return;
    if (mode === 'empty') onCreate(build(emptyNetwork(), 'empty'));
    else setImporting(true);
  };

  if (importing && city) {
    const kinds: RouteKind[] = lightRail ? ['subway', 'light_rail'] : ['subway'];
    return (
      <ImportRunner
        bbox={city.bbox}
        kinds={kinds}
        onCancel={() => setImporting(false)}
        onStartEmpty={() =>
          onCreate(build(emptyNetwork(), 'empty', {
            importedAt: new Date().toISOString(), source: 'OpenStreetMap', lineCount: 0, stationCount: 0, warnings: [],
            error: 'The import did not finish; the project started empty. Retry from Map & data.',
          }))
        }
        onDone={({ network, report }) => onCreate(build(network, 'existing', report))}
      />
    );
  }

  return (
    <Modal onClose={onClose} labelledBy="np-title" wide>
      <div className="flex max-h-[92dvh] flex-col">
        <div className="flex items-center gap-2 border-b border-[#eef0f2] p-4">
          {step === 'mode' && <button className="icon-btn -ml-2" aria-label="Back" onClick={() => setStep('city')}><ArrowLeft size={20} /></button>}
          <h2 id="np-title" className="flex-1 text-[20px] font-extrabold">{step === 'city' ? 'Choose a city' : `New project · ${city?.name}`}</h2>
          <button className="btn-ghost min-h-[40px] px-3 text-[14px]" onClick={onClose}>Cancel</button>
        </div>
        <div className="scroll-y p-4">
          {step === 'city' ? <CityStep onPick={pickCity} /> : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <ModeCard active={mode === 'existing'} onClick={() => setMode('existing')} icon={<TrainFront size={22} />} title="Existing metro network"
                  text="Import today's lines and stations from OpenStreetMap, then change anything." />
                <ModeCard active={mode === 'empty'} onClick={() => setMode('empty')} icon={<MapIcon size={22} />} title="Empty map"
                  text="Only the geography. Design a network from scratch." />
              </div>
              {mode === 'existing' && (
                <label className="flex min-h-[44px] items-center gap-3 rounded-xl bg-mist px-3 text-[15px]">
                  <input type="checkbox" className="h-5 w-5 accent-ink" checked={lightRail} onChange={(e) => setLightRail(e.target.checked)} />
                  Include light-rail metro lines
                </label>
              )}
              <div>
                <label className="label" htmlFor="np-name">Project name</label>
                <input id="np-name" className="field" value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="go" onKeyDown={(e) => e.key === 'Enter' && create()} />
              </div>
              {mode === 'existing' && <p className="text-[13px] text-[#5b616b]">Needs an internet connection. OSM data can be incomplete; you'll see what's missing and can fix it. Nothing is uploaded to OpenStreetMap.</p>}
              <button className="btn-primary w-full" onClick={create} data-autofocus>
                {mode === 'existing' ? 'Import and start' : 'Start with empty map'}
              </button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ModeCard({ active, onClick, icon, title, text }: { active: boolean; onClick: () => void; icon: React.ReactNode; title: string; text: string }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`rounded-2xl border-2 p-4 text-left transition ${active ? 'border-ink bg-white' : 'border-transparent bg-mist'}`}>
      <span className={`mb-3 grid h-10 w-10 place-items-center rounded-xl ${active ? 'bg-ink text-white' : 'bg-white'}`}>{icon}</span>
      <span className="block text-[16px] font-extrabold">{title}</span>
      <span className="mt-1 block text-[14px] text-[#5b616b]">{text}</span>
    </button>
  );
}

function CityStep({ onPick }: { onPick: (c: CityInfo) => void }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const run = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      setResults(await searchPlaces(q));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a8f98]" />
          <input data-autofocus className="field pl-10" type="search" enterKeyHint="search" placeholder="Any city in the world" value={q} onChange={(e) => setQ(e.target.value)} aria-label="City" />
        </div>
        <button className="btn-primary" type="submit" disabled={busy || !q.trim()}>{busy ? <Loader2 size={18} className="animate-spin" /> : 'Search'}</button>
      </form>
      {err && <p className="text-[14px] text-[#c4201a]">{err}</p>}
      {results && (
        <ul className="space-y-0.5">
          {results.length === 0 && <li className="px-2 text-[14px] text-[#5b616b]">No places found. Try another spelling.</li>}
          {results.map((r) => (
            <li key={r.id}>
              <button className="row-btn" onClick={() => onPick(r)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{r.name}</span>
                  <span className="block truncate text-[12px] text-[#5b616b]">{r.kind} · {r.displayName}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div>
        <p className="label">Popular</p>
        <div className="flex flex-wrap gap-2">
          {QUICK.map((c) => (
            <button key={c.name} className="btn-soft min-h-[44px] px-4 text-[15px]" onClick={() => onPick(c)}>{c.name}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
