// Loads and decodes the baked map (game/data/map.json). Pure JS.
import { SegmentGrid } from './spatial.js';
import { polyBounds, pointSegDist2, closestOnSeg } from './geom.js';

export const MAJOR_CLASSES = new Set(['trunk', 'primary', 'secondary', 'tertiary']);

export async function loadMap(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  let text;
  if (res.body && res.body.getReader && total && onProgress) {
    const reader = res.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length; onProgress(got / total);
    }
    const buf = new Uint8Array(got); let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    text = new TextDecoder().decode(buf);
  } else {
    text = await res.text();
  }
  return decodeMap(JSON.parse(text));
}

export function decodeMap(raw) {
  if (!raw || raw.format !== 'aapla-latur-map/1') throw new Error('Unknown map format');
  const map = {
    bounds: raw.bounds,
    crop: raw.crop || null,
    origin: raw.origin,
    names: raw.names.map(String),
    roadClasses: raw.roadClasses,
    roads: raw.roads.map(([cls, width, name, flags, pts], i) => ({
      i, cls: raw.roadClasses[cls], width, hw: width / 2,
      name: name >= 0 ? String(raw.names[name]) : null,
      oneway: !!(flags & 1), bridge: !!(flags & 2), pts,
    })),
    buildings: raw.buildings.map(([h, kind, pts], i) => ({ i, h, kind, pts, bb: polyBounds(pts) })),
    water: raw.water.map((pts) => ({ pts, bb: polyBounds(pts) })),
    waterways: raw.waterways.map(([width, pts]) => ({ width, pts })),
    parks: raw.parks.map(([k, pts]) => ({ kind: raw.parkKinds[k], pts, bb: polyBounds(pts) })),
    rail: raw.rail.map((pts) => ({ pts })),
    landmarks: raw.landmarks.map((l) => ({ ...l, name: String(l.name) })),
    // real named places from OSM: {x, z, name, mr (Marathi name or null), kind}
    shops: (raw.shops || []).map(([x, z, n, k, mr], i) => ({
      i, x, z, name: String(raw.names[n]), mr: mr >= 0 ? String(raw.names[mr]) : null, kind: raw.shopKinds[k] || 'shop',
    })),
  };
  map.roadGrid = new SegmentGrid(map.bounds, 32);
  for (const r of map.roads) {
    const p = r.pts;
    for (let k = 0; k + 3 < p.length; k += 2) map.roadGrid.add(p[k], p[k + 1], p[k + 2], p[k + 3], r.hw, r.i);
  }
  return map;
}

// Info about the road under / nearest to a point.
// Picks the segment whose EDGE is closest (so a wide main road wins over a
// narrow lane whose centre line happens to be nearer).
export function roadAt(map, x, z, maxR = 40) {
  const g = map.roadGrid;
  let best = -1, bestScore = Infinity, bestD = 0;
  g.forEachNear(x - maxR, z - maxR, x + maxR, z + maxR, (id) => {
    const d = Math.sqrt(pointSegDist2(x, z, g.ax[id], g.az[id], g.bx[id], g.bz[id]));
    const score = d - g.hw[id];
    if (d <= maxR && score < bestScore) { bestScore = score; best = id; bestD = d; }
  });
  if (best < 0) return null;
  const road = map.roads[g.ref[best]];
  const c = closestOnSeg(x, z, g.ax[best], g.az[best], g.bx[best], g.bz[best]);
  return { road, dist: bestD, edgeDist: bestScore, onRoad: bestScore <= 0.6, x: c.x, z: c.z, seg: best };
}
