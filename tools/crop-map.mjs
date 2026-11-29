// Crop the baked full map to a small map around Ganj Golai.
// Usage (from tools/):  node crop-map.mjs [radius=700]
// Reads ../game/data/map.json (run bake-map.mjs first), writes ../game/data/golai.json.
// Same projection and coordinates as the full map; roads are clipped at the
// circle, areas are kept when their centre lies inside it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const R = +(process.argv[2] || 700);
const src = join(here, '..', 'game', 'data', 'map.json');
const dst = join(here, '..', 'game', 'data', 'golai.json');
const m = JSON.parse(readFileSync(src, 'utf8'));
const g = m.landmarks.find((l) => l.kind === 'golai');
if (!g) throw new Error('Ganj Golai landmark missing from map.json');
const cx = g.x, cz = g.z;
const inside = (x, z) => Math.hypot(x - cx, z - cz) <= R;
const r1 = (v) => Math.round(v * 10) / 10;

// Clip a polyline [x,z,...] to the circle; may return several pieces.
function clipLine(p) {
  const out = []; let cur = [];
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i], z = p[i + 1], inn = inside(x, z);
    if (i > 0) {
      const px = p[i - 2], pz = p[i - 1], pin = inside(px, pz);
      if (pin !== inn) {
        // boundary crossing by bisection
        let a = 0, b = 1;
        for (let k = 0; k < 30; k++) { const t = (a + b) / 2; const ix = px + (x - px) * t, iz = pz + (z - pz) * t; if (inside(ix, iz) === pin) a = t; else b = t; }
        const ix = r1(px + (x - px) * a), iz = r1(pz + (z - pz) * a);
        if (pin) { cur.push(ix, iz); out.push(cur); cur = []; } else { cur = [ix, iz]; }
      }
    }
    if (inn) cur.push(x, z);
  }
  if (cur.length >= 4) out.push(cur);
  return out.filter((q) => q.length >= 4);
}
const centreIn = (pts) => { let x = 0, z = 0; const n = pts.length / 2; for (let i = 0; i < pts.length; i += 2) { x += pts[i]; z += pts[i + 1]; } return inside(x / n, z / n); };

const roads = [];
for (const [cls, w, name, flags, pts] of m.roads) for (const piece of clipLine(pts)) roads.push([cls, w, name, flags, piece]);
const bIndex = new Map();
const buildings = [];
m.buildings.forEach((b, i) => { if (centreIn(b[2])) { bIndex.set(i, buildings.length); buildings.push(b); } });
const parkIndex = new Map(); const parks = [];
m.parks.forEach((p, i) => { if (centreIn(p[1])) { parkIndex.set(i, parks.length); parks.push(p); } });
const waterways = [];
for (const [w, pts] of m.waterways) for (const piece of clipLine(pts)) waterways.push([w, piece]);
const rail = [];
for (const pts of m.rail) for (const piece of clipLine(pts)) rail.push(piece);
const landmarks = m.landmarks.filter((l) => inside(l.x, l.z)).map((l) => {
  const o = { ...l };
  if (o.building !== undefined) { if (bIndex.has(o.building)) o.building = bIndex.get(o.building); else delete o.building; }
  if (o.park !== undefined) { if (parkIndex.has(o.park)) o.park = parkIndex.get(o.park); else delete o.park; }
  return o;
});
const pad = 20;
const out = {
  ...m,
  crop: { centre: 'Ganj Golai', x: cx, z: cz, radius: R },
  bounds: { minX: r1(cx - R - pad), maxX: r1(cx + R + pad), minZ: r1(cz - R - pad), maxZ: r1(cz + R + pad) },
  roads, buildings, water: m.water.filter(centreIn), waterways, parks, rail, landmarks,
  shops: (m.shops || []).filter(([x, z]) => inside(x, z)),
};
const json = JSON.stringify(out);
writeFileSync(dst, json);
console.log(`Cropped to ${R} m around Ganj Golai: ${roads.length} road pieces, ${buildings.length} buildings, ${parks.length} parks, ${landmarks.length} landmarks, ${out.shops.length} named places (${landmarks.map((l) => l.name).join(', ')})`);
console.log(`Wrote ${dst} (${(json.length / 1024).toFixed(0)} KB)`);
