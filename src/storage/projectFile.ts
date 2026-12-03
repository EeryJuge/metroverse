import { uid } from '../lib/id';
import { stationLineMap } from '../network/ops';
import type { Project } from '../network/types';

const FORMAT = 'metroverse-project';
const FORMAT_VERSION = 1;

/**
 * JSON backup. The file contains the editable network plus derived, human-readable
 * interchange information (connected lines per station) for use in other tools.
 */
export function projectToJson(p: Project): string {
  const map = stationLineMap(p.network);
  const interchanges = [...map.entries()]
    .filter(([, l]) => l.length > 1)
    .map(([stationId, connectedLines]) => ({ stationId, connectedLines }));
  return JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, exportedAt: new Date().toISOString(), project: p, interchanges }, null, 1);
}

export function projectFromJson(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const d = data as { format?: string; project?: Project };
  if (d.format !== FORMAT || !d.project) throw new Error('This is not a METROVERSE project file.');
  const p = d.project;
  if (!p.network?.stations || !p.network?.lines || !Array.isArray(p.network.lineOrder) || !p.city?.center)
    throw new Error('The project file is incomplete or damaged.');
  const now = new Date().toISOString();
  // Imported projects get a new id so they never overwrite an existing project.
  return { ...p, id: uid('prj'), name: p.name, updatedAt: now };
}

export function downloadText(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const safeFileName = (s: string) => s.replace(/[^\p{L}\p{N}\-_ ]+/gu, '').trim().replace(/\s+/g, '-') || 'project';
