import type { ImportReport, Network } from '../network/types';
import { buildMetroQuery, runOverpass, type RouteKind } from './overpass';
import { parseOverpass } from './parseNetwork';

export type ImportStage = 'query' | 'download' | 'parse' | 'done';

export interface ImportProgress {
  stage: ImportStage;
  message: string;
  bytes?: number;
}

export interface ImportOutcome {
  network: Network;
  report: ImportReport;
}

/**
 * Import the existing metro network for a bounding box from OpenStreetMap (read-only).
 * bbox: [west, south, east, north]
 */
export async function importMetroNetwork(
  bbox: [number, number, number, number],
  kinds: RouteKind[],
  onProgress: (p: ImportProgress) => void,
  signal?: AbortSignal,
): Promise<ImportOutcome> {
  onProgress({ stage: 'query', message: 'Asking OpenStreetMap (Overpass API) for transit routes…' });
  const query = buildMetroQuery(bbox, kinds);
  let endpointHost = '';
  const json = await runOverpass(
    query,
    (p) => {
      endpointHost = new URL(p.endpoint).host;
      onProgress({ stage: 'download', message: `Downloading from ${endpointHost}…`, bytes: p.bytes });
    },
    signal,
  );
  onProgress({ stage: 'parse', message: 'Rebuilding lines, stations and track geometry…' });
  await new Promise((r) => setTimeout(r, 30)); // let the UI paint the stage
  const { network, warnings } = parseOverpass(json);
  const report: ImportReport = {
    importedAt: new Date().toISOString(),
    source: `OpenStreetMap via ${endpointHost || 'Overpass API'} (© OpenStreetMap contributors, ODbL)`,
    lineCount: network.lineOrder.length,
    stationCount: Object.keys(network.stations).length,
    warnings,
  };
  onProgress({ stage: 'done', message: `Imported ${report.lineCount} lines and ${report.stationCount} stations.` });
  return { network, report };
}
