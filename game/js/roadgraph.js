// Road graph for traffic and pedestrians. Pure JS.
// OSM ways that share a node project to identical rounded coordinates, so
// vertices used by more than one way (or twice by one way) are junctions.
import { Grid } from './spatial.js';

const DRIVE = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']);

export function buildRoadGraph(map) {
  const key = (x, z) => Math.round(x * 10) + ',' + Math.round(z * 10);
  const uses = new Map();
  for (const r of map.roads) {
    if (!DRIVE.has(r.cls)) continue;
    const p = r.pts;
    for (let i = 0; i < p.length; i += 2) { const k = key(p[i], p[i + 1]); uses.set(k, (uses.get(k) || 0) + 1); }
  }
  const nodes = []; const nodeIdx = new Map();
  const nodeAt = (x, z) => {
    const k = key(x, z); let n = nodeIdx.get(k);
    if (n === undefined) { n = nodes.length; nodes.push({ x, z, out: [], all: [] }); nodeIdx.set(k, n); }
    return n;
  };
  const edges = [];
  for (const r of map.roads) {
    if (!DRIVE.has(r.cls)) continue;
    const p = r.pts, m = p.length / 2;
    let start = 0;
    for (let i = 1; i < m; i++) {
      const junction = i === m - 1 || uses.get(key(p[2 * i], p[2 * i + 1])) > 1;
      if (!junction) continue;
      const pts = [];
      for (let j = start; j <= i; j++) pts.push(p[2 * j], p[2 * j + 1]);
      // cumulative lengths
      const cum = [0];
      for (let j = 1; j < pts.length / 2; j++) cum.push(cum[j - 1] + Math.hypot(pts[2 * j] - pts[2 * j - 2], pts[2 * j + 1] - pts[2 * j - 1]));
      const len = cum[cum.length - 1];
      if (len > 0.5) {
        const a = nodeAt(pts[0], pts[1]), b = nodeAt(pts[pts.length - 2], pts[pts.length - 1]);
        const e = { i: edges.length, a, b, pts, cum, len, road: r.i, cls: r.cls, hw: r.hw, oneway: r.oneway, major: ['trunk', 'primary', 'secondary', 'tertiary'].includes(r.cls) };
        edges.push(e);
        nodes[a].out.push({ e: e.i, dir: 1 });            // leaving a along the polyline
        if (!r.oneway) nodes[b].out.push({ e: e.i, dir: -1 }); // leaving b against it
        nodes[a].all.push({ e: e.i, dir: 1 }); nodes[b].all.push({ e: e.i, dir: -1 }); // walkers ignore one-way
      }
      start = i;
    }
  }
  // spatial index of edges for spawning near the player
  const grid = new Grid(map.bounds, 100);
  for (const e of edges) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let j = 0; j < e.pts.length; j += 2) { x0 = Math.min(x0, e.pts[j]); x1 = Math.max(x1, e.pts[j]); z0 = Math.min(z0, e.pts[j + 1]); z1 = Math.max(z1, e.pts[j + 1]); }
    grid.insertBox(e.i, x0, z0, x1, z1);
  }
  return { nodes, edges, grid };
}

// Position on an edge at distance s (from node a), with lateral offset `lat`
// to the LEFT of travel direction dir (+1 = a->b, -1 = b->a).
// Returns {x, z, dx, dz} where (dx, dz) is the unit travel direction.
export function edgePose(e, s, dir, lat = 0, out = {}) {
  const sa = dir > 0 ? s : e.len - s;
  const cum = e.cum, p = e.pts;
  let j = 0;
  // binary search the segment
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= sa) lo = mid; else hi = mid; }
  j = lo;
  const segL = cum[j + 1] - cum[j] || 1;
  const t = Math.max(0, Math.min(1, (sa - cum[j]) / segL));
  const ax = p[2 * j], az = p[2 * j + 1], bx = p[2 * j + 2], bz = p[2 * j + 3];
  let dx = (bx - ax) / segL, dz = (bz - az) / segL;
  if (dir < 0) { dx = -dx; dz = -dz; }
  // left of travel direction (dx, dz) is (dz, -dx)
  out.x = ax + (bx - ax) * t + dz * lat;
  out.z = az + (bz - az) * t - dx * lat;
  out.dx = dx; out.dz = dz;
  return out;
}

export function edgesNear(graph, x, z, r, fn) {
  graph.grid.query(x - r, z - r, x + r, z + r, graph.edges.length, fn);
}
