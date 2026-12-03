import { useEffect, useRef, useState } from 'react';
import { Copy, MoreHorizontal, Pencil, Plus, Trash2, Upload, WifiOff } from 'lucide-react';
import { deleteProject, listProjects, loadProject, saveProject, type ProjectSummary } from '../../storage/db';
import { projectFromJson } from '../../storage/projectFile';
import { uid } from '../../lib/id';
import { useEditor } from '../../store/editorStore';
import { useOnline } from '../../hooks/useLayout';
import type { Project } from '../../network/types';
import { Modal } from '../common/Feedback';
import { NewProjectDialog } from './NewProjectDialog';

export function HomeScreen({ onOpen }: { onOpen: (p: Project) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useEditor((s) => s.toast);
  const ask = useEditor((s) => s.askConfirm);
  const online = useOnline();

  const refresh = () =>
    listProjects()
      .then(setProjects)
      .catch((e) => {
        setProjects([]);
        setError(`Local storage is unavailable (${(e as Error).message}). Projects can't be saved in this browser mode.`);
      });
  useEffect(() => {
    void refresh();
  }, []);

  const open = async (id: string) => {
    const p = await loadProject(id);
    if (p) onOpen(p);
    else toast('Project not found', 'error');
  };
  const create = async (p: Project) => {
    try {
      await saveProject(p);
    } catch (e) {
      toast(`Could not save: ${(e as Error).message}`, 'error');
    }
    setCreating(false);
    onOpen(p);
  };
  const duplicate = async (s: ProjectSummary) => {
    const p = await loadProject(s.id);
    if (!p) return;
    const now = new Date().toISOString();
    await saveProject({ ...structuredClone(p), id: uid('prj'), name: `${p.name} (copy)`, createdAt: now, updatedAt: now });
    toast('Project duplicated', 'success');
    void refresh();
  };
  const remove = async (s: ProjectSummary) => {
    if (!(await ask({ title: `Delete “${s.name}”?`, body: 'This removes the project from this device. Export a JSON backup first if you may need it.', confirmLabel: 'Delete project', danger: true }))) return;
    await deleteProject(s.id);
    void refresh();
  };
  const importFile = async (f: File) => {
    try {
      const p = projectFromJson(await f.text());
      await saveProject(p);
      toast(`Imported “${p.name}”`, 'success');
      void refresh();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="scroll-y h-full bg-white" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}>
      <header className="relative overflow-hidden bg-ink text-white">
        <HeroLines />
        <div className="relative mx-auto max-w-[1100px] px-5 pb-10 pt-8 sm:px-8 sm:pb-14 sm:pt-12">
          <p className="text-[13px] font-bold text-white/70">Metro network designer</p>
          <h1 className="mt-1 text-[44px] font-extrabold leading-[1.02] sm:text-[64px]">METROVERSE</h1>
          <p className="mt-3 max-w-[30rem] text-[16px] text-white/80 sm:text-[17px]">Redraw the metro of any real city on OpenStreetMap geography. Your designs stay on this device.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button className="btn bg-white px-5 text-ink hover:bg-white/90" onClick={() => setCreating(true)}><Plus size={20} />New project</button>
            <button className="btn bg-white/10 px-5 text-white hover:bg-white/20" onClick={() => fileRef.current?.click()}><Upload size={18} />Open backup</button>
            <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          </div>
          {!online && <p className="mt-4 flex items-center gap-2 text-[14px] text-[#ffcd60]"><WifiOff size={16} />Offline: saved projects open and edit normally. New imports and unvisited map areas need internet.</p>}
        </div>
      </header>

      <main className="mx-auto max-w-[1100px] px-5 py-8 sm:px-8">
        <h2 className="text-[22px] font-extrabold">Your projects</h2>
        {error && <p className="mt-3 rounded-xl bg-[#fdecea] p-3 text-[14px] text-[#8a1c17]">{error}</p>}
        {projects === null ? (
          <p className="mt-4 text-[#5b616b]">Loading…</p>
        ) : projects.length === 0 ? (
          <div className="mt-4 rounded-2xl bg-mist p-6 text-[15px] text-[#3a3f47]">
            <p className="font-bold text-ink">No projects yet</p>
            <p className="mt-1">Start with a city: import its current metro, or begin from an empty map.</p>
            <button className="btn-primary mt-4" onClick={() => setCreating(true)}><Plus size={18} />Create your first project</button>
          </div>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => (
              <ProjectCard key={p.id} p={p} onOpen={() => void open(p.id)} onRename={() => setRenaming(p)} onDuplicate={() => void duplicate(p)} onDelete={() => void remove(p)} />
            ))}
          </ul>
        )}
        <p className="mt-10 text-[12px] text-[#8a8f98]">Map data © OpenStreetMap contributors (ODbL). Basemaps © CARTO. METROVERSE never writes to OpenStreetMap.</p>
      </main>

      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreate={(p) => void create(p)} />}
      {renaming && <RenameDialog p={renaming} onClose={() => { setRenaming(null); void refresh(); }} />}
    </div>
  );
}

function ProjectCard({ p, onOpen, onRename, onDuplicate, onDelete }: { p: ProjectSummary; onOpen: () => void; onRename: () => void; onDuplicate: () => void; onDelete: () => void }) {
  const [menu, setMenu] = useState(false);
  return (
    <li className="relative">
      <button className="w-full overflow-hidden rounded-2xl border border-[#e6e8eb] bg-white text-left transition hover:shadow-float" onClick={onOpen}>
        <div className="flex h-3">
          {(p.colors.length ? p.colors : ['#d5d8dc']).map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)}
        </div>
        <div className="p-4 pr-14">
          <p className="truncate text-[17px] font-extrabold">{p.name}</p>
          <p className="truncate text-[14px] text-[#5b616b]">{p.cityName} · {p.mode === 'existing' ? 'from existing network' : 'from empty map'}</p>
          <p className="mt-2 text-[13px] text-[#3a3f47]">{p.lines} lines · {p.stations} stations · edited {new Date(p.updatedAt).toLocaleDateString()}</p>
        </div>
      </button>
      <button className="icon-btn absolute right-2 top-5" aria-label={`Actions for ${p.name}`} onClick={() => setMenu(!menu)}><MoreHorizontal size={20} /></button>
      {menu && (
        <>
          <div className="fixed inset-0 z-10" onPointerDown={() => setMenu(false)} />
          <div className="panel absolute right-2 top-16 z-20 w-[200px] p-1.5">
            <button className="row-btn" onClick={() => { setMenu(false); onRename(); }}><Pencil size={18} />Rename</button>
            <button className="row-btn" onClick={() => { setMenu(false); onDuplicate(); }}><Copy size={18} />Duplicate</button>
            <button className="row-btn text-[#c4201a]" onClick={() => { setMenu(false); onDelete(); }}><Trash2 size={18} />Delete</button>
          </div>
        </>
      )}
    </li>
  );
}

function RenameDialog({ p, onClose }: { p: ProjectSummary; onClose: () => void }) {
  const [name, setName] = useState(p.name);
  const save = async () => {
    const full = await loadProject(p.id);
    if (full && name.trim()) await saveProject({ ...full, name: name.trim(), updatedAt: new Date().toISOString() });
    onClose();
  };
  return (
    <Modal onClose={onClose} labelledBy="rn-title">
      <form className="p-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h2 id="rn-title" className="text-[20px] font-extrabold">Rename project</h2>
        <input data-autofocus className="field mt-4" value={name} onChange={(e) => setName(e.target.value)} aria-label="Project name" />
        <div className="mt-5 flex gap-3">
          <button type="button" className="btn-soft flex-1" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary flex-1">Save</button>
        </div>
      </form>
    </Modal>
  );
}

/** Decorative metro-diagram lines behind the title. */
function HeroLines() {
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1200 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="none" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" opacity=".9">
        <path d="M640 -20 V120 L760 240 H1260" stroke="#e6261f" />
        <path d="M700 380 V280 L820 160 H1000 L1100 60 V-20" stroke="#0a5cff" />
        <path d="M560 200 H700 L820 320 V400" stroke="#00a05a" opacity=".85" />
        <path d="M900 -20 V100 L960 160 V400" stroke="#ffb400" />
      </g>
      <g fill="#fff" stroke="#14161a" strokeWidth="8">
        <circle cx="820" cy="160" r="20" />
        <circle cx="960" cy="240" r="20" />
        <circle cx="700" cy="200" r="14" stroke="#00a05a" />
        <circle cx="640" cy="120" r="14" stroke="#e6261f" />
        <circle cx="1100" cy="60" r="14" stroke="#0a5cff" />
      </g>
      <rect width="1200" height="360" fill="url(#fade)" />
      <defs>
        <linearGradient id="fade" x1="0" x2="1">
          <stop offset="0.25" stopColor="#14161a" />
          <stop offset="0.55" stopColor="#14161a" stopOpacity="0.55" />
          <stop offset="1" stopColor="#14161a" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}
