/** Small synthetic Overpass response that exercises the tricky cases of real OSM data. */
const node = (id: number, lon: number, lat: number, tags?: Record<string, string>) => ({ type: 'node', id, lon, lat, tags });
const way = (id: number, pts: [number, number][], tags: Record<string, string> = { railway: 'subway' }) => ({
  type: 'way', id, tags, geometry: pts.map(([lon, lat]) => ({ lon, lat })),
});
const rel = (id: number, tags: Record<string, string>, members: [string, number, string][]) => ({
  type: 'relation', id, tags, members: members.map(([type, ref, role]) => ({ type, ref, role })),
});

export const fixture = {
  elements: [
    // M1 stop positions
    node(1, 29.0, 41.0001, { name: 'Alpha', public_transport: 'stop_position' }),
    node(2, 29.01, 41.0001, { name: 'Central', public_transport: 'stop_position' }),
    node(3, 29.02, 41.0001, { name: 'Gamma', public_transport: 'stop_position' }),
    node(4, 29.03, 41.0001, { name: 'Delta', public_transport: 'stop_position' }),
    node(5, 29.015, 41.008, { name: 'Branch End', public_transport: 'stop_position' }),
    // M2 stops — "Central" on another track 50 m away (should merge into one interchange)
    node(11, 29.0102, 40.99, { name: 'South' }),
    node(12, 29.0102, 41.0005, { name: 'Central (M2)' }),
    node(13, 29.0102, 41.01, { name: 'North' }),
    // proper station node
    node(20, 29.0101, 41.0003, { railway: 'station', station: 'subway', name: 'Central' }),
    // M3 with a single stop
    node(30, 28.9, 41.05, { name: 'Lonely' }),
    // M1 track ways (w2 is drawn in the opposite direction on purpose)
    way(101, [[29.0, 41.0001], [29.005, 41.0002], [29.01, 41.0001]]),
    way(102, [[29.02, 41.0001], [29.015, 41.0002], [29.01, 41.0001]]),
    way(103, [[29.02, 41.0001], [29.03, 41.0001]]),
    way(104, [[29.01, 41.0001], [29.015, 41.008]]),
    way(105, [[29.0, 41.0001], [29.0, 41.0002]], { railway: 'platform' }),
    // M2 track
    way(201, [[29.0102, 40.99], [29.0102, 41.0], [29.0102, 41.01]]),
    // routes
    rel(1001, { type: 'route', route: 'subway', ref: 'M1', name: 'M1: Alpha => Delta' },
      [['node', 1, 'stop'], ['way', 105, 'platform'], ['node', 2, 'stop'], ['node', 3, 'stop'], ['node', 4, 'stop'],
       ['way', 101, ''], ['way', 102, ''], ['way', 103, '']]),
    rel(1002, { type: 'route', route: 'subway', ref: 'M1', name: 'M1: Delta => Alpha' },
      [['node', 4, 'stop'], ['node', 3, 'stop'], ['node', 2, 'stop'], ['node', 1, 'stop'],
       ['way', 103, ''], ['way', 102, ''], ['way', 101, '']]),
    rel(1003, { type: 'route', route: 'subway', ref: 'M1', name: 'M1: Alpha => Branch End' },
      [['node', 1, 'stop'], ['node', 2, 'stop'], ['node', 5, 'stop'], ['way', 101, ''], ['way', 104, '']]),
    rel(2001, { type: 'route', route: 'subway', ref: 'M2', name: 'M2: South => North' },
      [['node', 11, 'stop'], ['node', 12, 'stop'], ['node', 13, 'stop'], ['way', 201, '']]),
    rel(3001, { type: 'route', route: 'subway', ref: 'M3' }, [['node', 30, 'stop']]),
    rel(9001, { type: 'route_master', route_master: 'subway', ref: 'M1', name: 'M1 Metro', colour: 'red' },
      [['relation', 1001, ''], ['relation', 1002, ''], ['relation', 1003, '']]),
    rel(9002, { type: 'route_master', route_master: 'subway', ref: 'M2', name: 'M2 Metro' }, [['relation', 2001, '']]),
  ],
};
