import { openDB, type IDBPDatabase } from 'idb';
import type { Project } from '../network/types';

const DB_NAME = 'metroverse';
const DB_VERSION = 1;
const STORE = 'projects';

export interface ProjectSummary {
  id: string;
  name: string;
  cityName: string;
  mode: Project['mode'];
  updatedAt: string;
  createdAt: string;
  lines: number;
  stations: number;
  colors: string[];
}

let dbPromise: Promise<IDBPDatabase> | null = null;
function db() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE)) {
          const s = d.createObjectStore(STORE, { keyPath: 'id' });
          s.createIndex('updatedAt', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveProject(p: Project): Promise<void> {
  await (await db()).put(STORE, p);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return (await db()).get(STORE, id);
}

export async function deleteProject(id: string): Promise<void> {
  await (await db()).delete(STORE, id);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = (await (await db()).getAll(STORE)) as Project[];
  return all
    .map((p) => ({
      id: p.id,
      name: p.name,
      cityName: p.city.name,
      mode: p.mode,
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
      lines: p.network.lineOrder.length,
      stations: Object.keys(p.network.stations).length,
      colors: p.network.lineOrder.slice(0, 8).map((id) => p.network.lines[id]?.color).filter(Boolean),
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Ask the browser to keep our storage (reduces eviction risk on mobile). */
export async function requestPersistence(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* not supported */
  }
}
