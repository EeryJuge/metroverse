import { describe, expect, it } from 'vitest';
import { parseOverpass } from '../parseNetwork';
import { buildMetroQuery } from '../overpass';
import { lineLength, mergeNetworks, transferLinks } from '../../network/ops';
import { haversine } from '../../lib/geo';

let id = 1;
const els: unknown[] = [];
const node = (lon: number, lat: number, tags?: Record<string, string>) => {
  const n = { type: 'node', id: id++, lon, lat, tags };
  els.push(n);
  return n.id;
};
const way = (pts: [number, number][], tags: Record<string, string> = { railway: 'subway' }) => {
  const w = { type: 'way', id: id++, tags, geometry: pts.map(([lon, lat]) => ({ lon, lat })) };
  els.push(w);
  return w.id;
};
const rel = (tags: Record<string, string>, members: [string, number, string][]) => {
  const r = { type: 'relation', id: id++, tags, members: members.map(([type, ref, role]) => ({ type, ref, role })) };
  els.push(r);
  return r.id;
};

// "M4-like": 6 stops on a wiggly track, ways split small, listed OUT OF ORDER, plus the parallel
// opposite-direction track as separate ways, and one way drawn backwards.
const xs = [29.0, 29.01, 29.02, 29.03, 29.04, 29.05];
const stopsM4 = xs.map((x, i) => node(x, 40.99 + (i % 2) * 0.002, { name: `S${i}` }));
const trackA: number[] = [];
const trackB: number[] = [];
for (let i = 0; i < xs.length - 1; i++) {
  const y0 = 40.99 + (i % 2) * 0.002;
  const y1 = 40.99 + ((i + 1) % 2) * 0.002;
  const mid: [number, number] = [(xs[i] + xs[i + 1]) / 2, (y0 + y1) / 2 + 0.003];
  const pa: [number, number][] = [[xs[i], y0], mid, [xs[i + 1], y1]];
  trackA.push(way(i === 2 ? [...pa].reverse() : pa));
  trackB.push(way(pa.map(([x, y]) => [x, y - 0.0001] as [number, number])));
}
const shuffled = [trackA[3], trackA[0], trackB[2], trackA[4], trackA[1], trackB[0], trackA[2]];
rel({ type: 'route', route: 'subway', ref: 'M4', name: 'M4' }, [
  ...stopsM4.map((s) => ['node', s, 'stop'] as [string, number, string]),
  ...shuffled.map((w) => ['way', w, ''] as [string, number, string]),
]);
// A relation that lists both directions' stops A…Z…A
const back = [...stopsM4].reverse().slice(1);
rel({ type: 'route', route: 'subway', ref: 'M5', name: 'M5', colour: '#8e44ad' }, [
  ...[...stopsM4.slice(0, 3), ...back.slice(-2)].map((s) => ['node', s, 'stop'] as [string, number, string]),
  ...trackA.map((w) => ['way', w, ''] as [string, number, string]),
]);

// Tram
const t1 = node(29.0, 41.02, { name: 'Tram A', railway: 'tram_stop' });
const t2 = node(29.01, 41.02, { name: 'Tram B', railway: 'tram_stop' });
const tw = way([[29.0, 41.02], [29.01, 41.02]], { railway: 'tram' });
rel({ type: 'route', route: 'tram', ref: 'T1', name: 'T1' }, [['node', t1, 'stop'], ['node', t2, 'stop'], ['way', tw, '']]);

// Marmaray (commuter rail) — shares "S0" with the metro
const r1 = node(29.0001, 40.9901, { name: 'S0' });
const r2 = node(28.95, 40.99, { name: 'Sirkeci' });
const rw = way([[28.95, 40.99], [29.0001, 40.9901]], { railway: 'rail' });
rel({ type: 'route', route: 'train', name: 'Marmaray', network: 'Marmaray', ref: 'B1' }, [['node', r2, 'stop'], ['node', r1, 'stop'], ['way', rw, '']]);

// Metrobüs: two services on one corridor -> one line + one branch
const b = [28.9, 28.91, 28.92, 28.93].map((x, i) => node(x, 41.05, { name: `MB${i}`, highway: 'bus_stop' }));
const bExtra = node(28.89, 41.05, { name: 'MB-west', highway: 'bus_stop' });
const bw = way([[28.89, 41.05], [28.9, 41.05], [28.91, 41.05], [28.92, 41.05], [28.93, 41.05]], { highway: 'busway' });
rel({ type: 'route', route: 'bus', ref: '34', network: 'Metrobüs', name: '34: MB0 => MB3' }, [...b.map((s) => ['node', s, 'platform'] as [string, number, string]), ['way', bw, '']]);
rel({ type: 'route', route: 'bus', ref: '34BZ', network: 'Metrobüs', name: '34BZ' }, [['node', bExtra, 'platform'], ['node', b[0], 'platform'], ['node', b[1], 'platform'], ['way', bw, '']]);

// An ordinary feeder bus that ends at a Metrobüs stop must NOT be imported as BRT.
const f1 = node(28.95, 41.07, { name: 'Feeder A' });
const f2 = node(28.96, 41.07, { name: 'Feeder B' });
rel({ type: 'route', route: 'bus', ref: '11ES', network: 'İETT', name: '11ES: Esatpaşa - Altunizade Metrobüs' }, [['node', f1, 'platform'], ['node', f2, 'platform']]);

const { network, warnings } = parseOverpass({ elements: els });
const byNum = (n: string) => Object.values(network.lines).find((l) => l.number === n)!;

describe('multi-mode import', () => {
  it('routes along the track even when ways are shuffled, split and doubled', () => {
    const m4 = byNum('M4');
    expect(m4.stationIds).toHaveLength(6);
    expect(m4.segments.every((s) => s.via.length >= 2)).toBe(true);
    // Each segment follows its own arc: length is close to the arc, never a detour through other segments.
    const len = lineLength(network, m4);
    let arc = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      const y0 = 40.99 + (i % 2) * 0.002, y1 = 40.99 + ((i + 1) % 2) * 0.002;
      const mid: [number, number] = [(xs[i] + xs[i + 1]) / 2, (y0 + y1) / 2 + 0.003];
      arc += haversine([xs[i], y0], mid) + haversine(mid, [xs[i + 1], y1]);
    }
    expect(len).toBeGreaterThan(arc * 0.95);
    expect(len).toBeLessThan(arc * 1.1);
  });

  it('keeps one direction when a relation lists stops both ways', () => {
    expect(byNum('M5').stationIds).toHaveLength(3);
    expect(warnings.some((w) => /both directions/.test(w.message))).toBe(true);
  });

  it('types trams, commuter rail and BRT', () => {
    expect(byNum('T1').type).toBe('tram');
    expect(byNum('B1').type).toBe('rail');
    const mb = Object.values(network.lines).filter((l) => l.type === 'brt');
    expect(mb.map((l) => l.name)).toEqual(['Metrobüs', 'Metrobüs (branch 2)']);
    expect(mb[0].stationIds).toHaveLength(4);
    expect(Object.values(network.lines).some((l) => l.number.startsWith('11ES'))).toBe(false);
  });

  it('links rail and metro stations with a transfer instead of merging them', () => {
    const s0 = Object.values(network.stations).filter((s) => s.name === 'S0');
    expect(s0.length).toBeGreaterThanOrEqual(2);
    const ids = new Set(s0.map((s) => s.id));
    expect(transferLinks(network).some((l) => ids.has(l.a) && ids.has(l.b))).toBe(true);
  });

  it('builds a query for the selected modes only', () => {
    const q = buildMetroQuery([28, 40, 30, 42], ['tram', 'brt']);
    expect(q).toContain('^(tram)$');
    expect(q).toContain('metrob');
    expect(q).toContain('"name"~"^metrob"');
    expect(q).not.toContain('"route"="train"');
  });

  it('adds a new import next to an edited network without merging stations', () => {
    const again = parseOverpass({ elements: els }).network;
    const r = mergeNetworks(network, again);
    expect(r.sharedStations).toBe(0);
    expect(Object.keys(r.net.stations)).toHaveLength(Object.keys(network.stations).length * 2);
    expect(r.net.lineOrder).toHaveLength(network.lineOrder.length * 2);
  });
});
