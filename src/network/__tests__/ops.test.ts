import { describe, expect, it } from 'vitest';
import * as ops from '../ops';
import { emptyNetwork, type LngLat, type Network } from '../types';

function build(points: LngLat[]) {
  let net: Network = emptyNetwork();
  const ids: string[] = [];
  for (const p of points) {
    const r = ops.addStation(net, p);
    net = r.net;
    ids.push(r.id);
  }
  const l = ops.createLine(net, { stationIds: ids });
  return { net: l.net, ids, lineId: l.id };
}

describe('network ops', () => {
  it('appends, closes loops and refuses duplicates', () => {
    const { net, ids, lineId } = build([[0, 0], [0.01, 0], [0.01, 0.01]]);
    expect(ops.appendToLine(net, lineId, ids[1]).result).toBe('ignored');
    const loop = ops.appendToLine(net, lineId, ids[0]);
    expect(loop.result).toBe('loop');
    expect(ops.isLoop(loop.net.lines[lineId])).toBe(true);
    expect(loop.net.lines[lineId].segments).toHaveLength(3);
  });

  it('deleting a middle station merges segment geometry', () => {
    let { net, ids, lineId } = build([[0, 0], [0.01, 0], [0.02, 0]]);
    const line = net.lines[lineId];
    net = { ...net, lines: { ...net.lines, [lineId]: { ...line, segments: [
      { ...line.segments[0], via: [[0.005, 0.001]] },
      { ...line.segments[1], via: [[0.015, 0.001]] },
    ] } } };
    const out = ops.deleteStation(net, ids[1]);
    const l = out.lines[lineId];
    expect(l.stationIds).toEqual([ids[0], ids[2]]);
    expect(l.segments[0].via).toEqual([[0.005, 0.001], [0.015, 0.001]]);
  });

  it('inserting into a segment splits its geometry', () => {
    let { net, lineId } = build([[0, 0], [0.02, 0]]);
    const line = net.lines[lineId];
    net = { ...net, lines: { ...net.lines, [lineId]: { ...line, segments: [{ ...line.segments[0], via: [[0.005, 0.001], [0.015, 0.001]] }] } } };
    const r = ops.addStation(net, [0.01, 0.001]);
    const out = ops.insertIntoSegment(r.net, lineId, 0, r.id);
    const l = out.lines[lineId];
    expect(l.stationIds).toHaveLength(3);
    expect(l.segments.map((s) => s.via.length)).toEqual([1, 1]);
  });

  it('removing a middle segment splits the line; an end segment trims it', () => {
    const { net, lineId } = build([[0, 0], [0.01, 0], [0.02, 0], [0.03, 0]]);
    const split = ops.removeSegment(net, lineId, 1);
    expect(split.newLineId).toBeDefined();
    expect(split.net.lines[lineId].stationIds).toHaveLength(2);
    expect(split.net.lines[split.newLineId!].stationIds).toHaveLength(2);
    const trim = ops.removeSegment(net, lineId, 2);
    expect(trim.net.lines[lineId].stationIds).toHaveLength(3);
  });

  it('reverse keeps geometry attached to the right stations', () => {
    let { net, lineId } = build([[0, 0], [0.01, 0]]);
    const line = net.lines[lineId];
    net = { ...net, lines: { ...net.lines, [lineId]: { ...line, segments: [{ ...line.segments[0], via: [[0.002, 0], [0.008, 0]] }] } } };
    const r = ops.reverseLine(net, lineId).lines[lineId];
    expect(r.segments[0].via).toEqual([[0.008, 0], [0.002, 0]]);
  });
});
