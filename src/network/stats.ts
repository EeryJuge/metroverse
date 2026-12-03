import { interchangeGroups, isLoop, lineLength, stationLineMap, terminalStationIds, transferLinks } from './ops';
import type { Network } from './types';

export interface LineStats {
  id: string;
  stations: number;
  lengthM: number;
  avgSpacingM: number | null;
}

export interface NetworkStats {
  lines: number;
  stations: number;
  /** Stations not used by any line. */
  unlinkedStations: number;
  interchanges: number;
  /** Walking links between stations of different lines. */
  transfers: number;
  terminals: number;
  totalLengthM: number;
  avgSpacingM: number | null;
  /** Unordered pairs of lines that share at least one station. */
  lineConnections: number;
  perLine: LineStats[];
}

/** All figures are computed from real coordinates (great-circle distances along segment geometry). */
export function computeStats(net: Network): NetworkStats {
  const map = stationLineMap(net);
  let totalLength = 0;
  let totalSegments = 0;
  const perLine: LineStats[] = [];
  for (const id of net.lineOrder) {
    const line = net.lines[id];
    if (!line) continue;
    const len = lineLength(net, line);
    totalLength += len;
    totalSegments += line.segments.length;
    const unique = new Set(line.stationIds).size;
    perLine.push({
      id,
      stations: unique,
      lengthM: len,
      avgSpacingM: line.segments.length ? len / line.segments.length : null,
    });
  }
  const links = transferLinks(net);
  const groups = interchangeGroups(net, links);
  const pairs = new Set<string>();
  for (const g of groups) {
    const lines = [...new Set(g.flatMap((id) => map.get(id) ?? []))];
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) pairs.add([lines[i], lines[j]].sort().join('|'));
  }
  const interchanges = groups.length;
  const stationCount = Object.keys(net.stations).length;
  return {
    lines: net.lineOrder.length,
    stations: stationCount,
    unlinkedStations: stationCount - map.size,
    interchanges,
    transfers: links.length,
    terminals: terminalStationIds(net).size,
    totalLengthM: totalLength,
    avgSpacingM: totalSegments ? totalLength / totalSegments : null,
    lineConnections: pairs.size,
    perLine,
  };
}

export { isLoop };
