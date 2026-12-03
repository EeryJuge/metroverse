import { describe, expect, it } from 'vitest';
import { cleanSequence, parseOverpass } from '../parseNetwork';
import { normalizeName } from '../../lib/text';
import type { LngLat } from '../../network/types';
import { transferLinks } from '../../network/ops';

const line = (n: number, step = 0.01): LngLat[] => Array.from({ length: n }, (_, i) => [29 + i * step, 41] as LngLat);

describe('cleanSequence', () => {
  it('opens a "loop" whose closing segment is a long jump', () => {
    const pos = line(8);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const idsL = [...ids, 'a'];
    const posL = [...pos, pos[0]];
    expect(cleanSequence(idsL, posL)).toBe(1);
    expect(idsL).toEqual(ids);
  });
  it('drops a stop that jumps far away and back', () => {
    const pos = line(6);
    pos.splice(3, 0, [29.5, 41.2]);
    const ids = ['a', 'b', 'c', 'X', 'd', 'e', 'f'];
    expect(cleanSequence(ids, pos)).toBe(1);
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
  it('drops an end stop far beyond the line', () => {
    const pos = [[28.5, 41.3] as LngLat, ...line(6)];
    const ids = ['far', 'a', 'b', 'c', 'd', 'e', 'f'];
    expect(cleanSequence(ids, pos)).toBe(1);
    expect(ids[0]).toBe('a');
  });
  it('keeps a normal line untouched', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(cleanSequence(ids, line(4))).toBe(0);
  });
});

describe('names', () => {
  it('treats mode words and line refs as noise', () => {
    expect(normalizeName('Aksaray Tramvay Durağı')).toBe(normalizeName('Aksaray'));
    expect(normalizeName('Aksaray (M1)')).toBe('aksaray');
    expect(normalizeName('Aksaray M1A')).toBe('aksaray');
    expect(normalizeName('Laleli-Üniversite')).toBe(normalizeName('Laleli Üniversite'));
    expect(normalizeName('Üsküdar Marmaray')).toBe(normalizeName('Üsküdar'));
  });
});

describe('stops and platforms', () => {
  let id = 1;
  const els: unknown[] = [];
  const node = (lon: number, lat: number, tags?: Record<string, string>) => { els.push({ type: 'node', id, lon, lat, tags }); return id++; };
  const rel = (tags: Record<string, string>, members: [string, number, string][]) => {
    els.push({ type: 'relation', id: id++, tags, members: members.map(([type, ref, role]) => ({ type, ref, role })) });
  };
  // Beyazıt: stop + platform; Laleli: ONLY a platform; Aksaray: stop + platform
  const s1 = node(28.964, 41.0105, { name: 'Beyazıt-Kapalıçarşı' });
  const p1 = node(28.9641, 41.0106, { name: 'Beyazıt-Kapalıçarşı', public_transport: 'platform' });
  const p2 = node(28.958, 41.0095, { name: 'Laleli-Üniversite', public_transport: 'platform' });
  const s3 = node(28.952, 41.009, { name: 'Aksaray' });
  const p3 = node(28.9521, 41.0091, { name: 'Aksaray Tramvay Durağı', public_transport: 'platform' });
  rel({ type: 'route', route: 'tram', ref: 'T1' }, [['node', s1, 'stop'], ['node', p1, 'platform'], ['node', p2, 'platform'], ['node', s3, 'stop'], ['node', p3, 'platform']]);
  // M1 Aksaray, ~400 m away, with a slightly different name
  const m1 = node(28.948, 41.0115, { name: 'Aksaray (M1)' });
  const m2 = node(28.93, 41.013, { name: 'Emniyet-Fatih' });
  rel({ type: 'route', route: 'subway', ref: 'M1A' }, [['node', m1, 'stop'], ['node', m2, 'stop']]);
  // a planned line must not be imported
  const q1 = node(29.05, 41.0, { name: 'Ferhatpaşa' });
  const q2 = node(29.02, 41.02, { name: 'Üsküdar' });
  rel({ type: 'route', route: 'subway', ref: 'M12', state: 'proposed' }, [['node', q1, 'stop'], ['node', q2, 'stop']]);

  const { network } = parseOverpass({ elements: els });
  const byRef = (r: string) => Object.values(network.lines).find((l) => l.number === r)!;
  const names = (r: string) => byRef(r).stationIds.map((x) => network.stations[x].name);

  it('keeps a station mapped only as a platform', () => {
    expect(names('T1')).toEqual(['Beyazıt-Kapalıçarşı', 'Laleli-Üniversite', 'Aksaray']);
  });
  it('does not merge stations of different lines, but links them as a transfer', () => {
    const t1 = byRef('T1').stationIds[2];
    const m1 = byRef('M1A').stationIds[0];
    expect(t1).not.toBe(m1);
    expect(transferLinks(network).some((l) => (l.a === t1 && l.b === m1) || (l.a === m1 && l.b === t1))).toBe(true);
  });
  it('skips planned routes', () => {
    expect(Object.values(network.lines).some((l) => l.number === 'M12')).toBe(false);
  });
});
