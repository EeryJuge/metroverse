import { ROUTE_KINDS, type RouteKind } from '../../osm/overpass';

const KEY = 'mv-import-kinds';
const DEFAULT: RouteKind[] = ['subway', 'light_rail', 'tram', 'rail', 'brt'];

export function loadKinds(): RouteKind[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(v) && v.length) return v.filter((k) => ROUTE_KINDS.some((r) => r.id === k));
  } catch {
    /* ignore */
  }
  return DEFAULT;
}

export function saveKinds(k: RouteKind[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(k));
  } catch {
    /* ignore */
  }
}

/** Which kinds of transit to import from OSM. */
export function KindPicker({ value, onChange }: { value: RouteKind[]; onChange: (k: RouteKind[]) => void }) {
  const toggle = (k: RouteKind) => {
    const next = value.includes(k) ? value.filter((x) => x !== k) : [...value, k];
    onChange(next);
    saveKinds(next);
  };
  return (
    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Transit types to import">
      {ROUTE_KINDS.map((k) => (
        <label key={k.id} title={k.hint} className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-3 text-[14px] font-semibold ${value.includes(k.id) ? 'bg-ink text-white' : 'bg-mist'}`}>
          <input type="checkbox" className="sr-only" checked={value.includes(k.id)} onChange={() => toggle(k.id)} />
          <span className={`grid h-4 w-4 place-items-center rounded border-2 ${value.includes(k.id) ? 'border-white bg-white' : 'border-[#8a8f98]'}`}>
            {value.includes(k.id) && <span className="h-2 w-2 rounded-sm bg-ink" />}
          </span>
          {k.label}
        </label>
      ))}
    </div>
  );
}
