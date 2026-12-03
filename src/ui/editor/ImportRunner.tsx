import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, TrainFront, XCircle } from 'lucide-react';
import { importMetroNetwork, type ImportOutcome, type ImportProgress, type ImportStage } from '../../osm/importNetwork';
import type { RouteKind } from '../../osm/overpass';
import { Modal } from '../common/Feedback';

const STAGES: { id: ImportStage; label: string }[] = [
  { id: 'query', label: 'Query OpenStreetMap' },
  { id: 'download', label: 'Download transit data' },
  { id: 'parse', label: 'Rebuild lines & stations' },
];

/** Modal that runs an OSM import with visible progress, cancel and retry. */
export function ImportRunner({
  bbox,
  kinds = ['subway', 'light_rail'] as RouteKind[],
  onDone,
  onCancel,
  onStartEmpty,
}: {
  bbox: [number, number, number, number];
  kinds?: RouteKind[];
  onDone: (o: ImportOutcome) => void;
  onCancel: () => void;
  onStartEmpty?: () => void;
}) {
  const [progress, setProgress] = useState<ImportProgress>({ stage: 'query', message: 'Starting…' });
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    importMetroNetwork(bbox, kinds, setProgress, c.signal)
      .then((o) => !c.signal.aborted && onDone(o))
      .catch((e: Error) => {
        if (c.signal.aborted || e.name === 'AbortError') return;
        setError(e.message || 'Import failed.');
      });
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const stageIdx = STAGES.findIndex((s) => s.id === progress.stage);
  const cancel = () => {
    ctrl.current?.abort();
    onCancel();
  };

  return (
    <Modal onClose={cancel} labelledBy="imp-title">
      <div className="p-6">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-ink text-white"><TrainFront size={22} /></span>
          <div>
            <h2 id="imp-title" className="text-[19px] font-extrabold leading-tight">Importing the transit network</h2>
            <p className="text-[13px] text-[#5b616b]">Read-only from OpenStreetMap</p>
          </div>
        </div>

        <ol className="mt-5 space-y-2.5">
          {STAGES.map((s, i) => {
            const done = progress.stage === 'done' || i < stageIdx;
            const active = !error && i === stageIdx;
            const failed = error && i === Math.max(0, stageIdx);
            return (
              <li key={s.id} className="flex items-center gap-3 text-[15px]">
                <span className={`grid h-7 w-7 place-items-center rounded-full ${done ? 'bg-[#00a05a] text-white' : failed ? 'bg-[#e6261f] text-white' : active ? 'bg-ink text-white' : 'bg-mist text-[#8a8f98]'}`}>
                  {done ? <Check size={16} /> : failed ? <XCircle size={16} /> : active ? <Loader2 size={16} className="animate-spin" /> : <span className="text-[12px] font-bold">{i + 1}</span>}
                </span>
                <span className={active || done ? 'font-semibold' : 'text-[#8a8f98]'}>{s.label}</span>
                {s.id === 'download' && progress.bytes ? <span className="ml-auto text-[13px] tabular-nums text-[#5b616b]">{(progress.bytes / 1024 / 1024).toFixed(2)} MB</span> : null}
              </li>
            );
          })}
        </ol>
        {!error && <p className="mt-4 text-[14px] text-[#5b616b]">{progress.message} Large cities can take up to a minute.</p>}

        {error && (
          <div className="mt-4 rounded-xl bg-[#fdecea] p-3 text-[14px] text-[#8a1c17]">
            <p className="font-semibold">The import did not finish.</p>
            <p className="mt-1">{error}</p>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          {error ? (
            <>
              <button className="btn-primary flex-1" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
              {onStartEmpty && <button className="btn-soft flex-1" onClick={onStartEmpty}>Use empty map</button>}
              <button className="btn-ghost flex-1" onClick={cancel}>Cancel</button>
            </>
          ) : (
            <button className="btn-soft flex-1" onClick={cancel}>Cancel</button>
          )}
        </div>
      </div>
    </Modal>
  );
}
