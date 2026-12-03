import { describe, expect, it } from 'vitest';
import { parseOverpass, stitchWays, normalizeColor } from '../parseNetwork';
import { transferLinks } from '../../network/ops';
import { computeStats } from '../../network/stats';
import { fixture } from './fixture';

describe('parseOverpass', () => {
  const { network, warnings } = parseOverpass(fixture);
  const lines = network.lineOrder.map((id) => network.lines[id]);
  const nameOf = (id: string) => network.stations[id].name;

  it('builds one line per route_master plus real branches, ignoring reverse directions', () => {
    expect(lines.map((l) => l.number)).toEqual(['M1', 'M1 B', 'M2']);
    expect(lines[0].stationIds.map(nameOf)).toEqual(['Alpha', 'Central', 'Gamma', 'Delta']);
    // the branch keeps only its own part, from the junction station
    expect(lines[1].stationIds.map(nameOf)).toEqual(['Central', 'Branch End']);
    expect(lines[2].stationIds.map(nameOf)).toEqual(['South', 'Central (M2)', 'North']);
  });

  it('keeps stations of different lines separate and links them as a walking transfer', () => {
    const centrals = Object.values(network.stations).filter((s) => s.name.startsWith('Central'));
    expect(centrals).toHaveLength(2); // M1 (shared with its branch) and M2
    const links = transferLinks(network);
    expect(links).toHaveLength(1);
    expect(links[0].distanceM).toBeLessThan(100);
    expect(Object.keys(network.stations)).toHaveLength(8);
  });

  it('keeps colours and line names', () => {
    expect(lines[0].color).toBe('#e6261f');
    expect(lines[0].name).toBe('M1 Metro');
    expect(lines[2].color).toMatch(/^#/);
  });

  it('attaches track geometry to segments', () => {
    expect(lines[0].segments).toHaveLength(3);
    expect(lines[0].segments[0].via.length).toBeGreaterThan(1);
    // the first segment follows the curved way (lat 41.0002 bump)
    expect(lines[0].segments[0].via.some(([, lat]) => lat > 41.00015)).toBe(true);
  });

  it('reports problems instead of hiding them', () => {
    const text = warnings.map((w) => w.message).join('\n');
    expect(text).toMatch(/fewer than 2 stops/);
    expect(text).toMatch(/M2 has no colour/);
  });

  it('computes real statistics', () => {
    const s = computeStats(network);
    expect(s.lines).toBe(3);
    expect(s.interchanges).toBe(1); // Central: M1 + M1 B at one station, M2 by a walking transfer
    expect(s.transfers).toBe(1);
    expect(s.totalLengthM).toBeGreaterThan(5000);
    expect(s.totalLengthM).toBeLessThan(9000);
  });

  it('handles an empty response', () => {
    const r = parseOverpass({ elements: [] });
    expect(r.network.lineOrder).toHaveLength(0);
    expect(r.warnings[0].message).toMatch(/No routes of the selected types/);
  });
});

describe('helpers', () => {
  it('stitches ways regardless of their drawing direction', () => {
    const { coords, gaps } = stitchWays([
      [[1, 0], [0, 0]],
      [[1, 0], [2, 0]],
      [[3, 0], [2, 0]],
    ]);
    expect(coords.map((c) => c[0])).toEqual([0, 1, 2, 3]);
    expect(gaps).toBe(0);
  });
  it('normalizes OSM colours', () => {
    expect(normalizeColor('F00')).toBe('#ff0000');
    expect(normalizeColor('#00A05A')).toBe('#00a05a');
    expect(normalizeColor('blue')).toBe('#0a5cff');
    expect(normalizeColor('nonsense')).toBeNull();
  });
});
