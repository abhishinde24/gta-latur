// World layout: landmark placement, procedural buildings ("lots"), trees,
// colliders and the spawn point. Pure JS (no Three.js) and deterministic,
// so it can be checked in Node (tools/check-world.mjs).
import {
  rng, clamp, boxSegDist, boxesOverlap, pointInPoly, polyBounds, polyCentroid, polyArea,
  principalAngle, pointSegDist2, closestOnSeg,
} from './geom.js';
import { Grid, SegmentGrid } from './spatial.js';
import { CollisionWorld } from './colliders.js';
import { MAJOR_CLASSES } from './mapdata.js';
import { buildClutter } from './clutter.js';

export const SEED = 20261124;
// Weathered, desaturated house colours (lime-wash whites, faded pastels).
// Photos 06/07: mostly white, off-white, cream, beige and light grey, a few faded
// pastels, some bare grey concrete.
export const PALETTE = [
  0xe9dfc8, 0xe2d5b8, 0xdccdae, 0xd6c6a6, 0xcfc0a2, 0xe6dcc6, 0xd9cfbd, 0xc9bda6,
  0xbcb5a8, 0xaea89c, 0x9f9a90, 0xe8d6c8, 0xdcc8c4, 0xc8d2d4, 0xd0d6c4, 0xeadfb8,
];

function hashInt(n) {
  let h = (n ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
function mkBox(cx, cz, angle, hu, hv) { return { cx, cz, angle, c: Math.cos(angle), s: Math.sin(angle), hu, hv }; }

// Obstacles used while placing things.
class Obstacles {
  constructor(map) {
    this.map = map;
    this.segs = new SegmentGrid(map.bounds, 32); // non-road segments with half width
    this.polys = []; this.polyGrid = new Grid(map.bounds, 64);
    this.boxes = []; this.boxGrid = new Grid(map.bounds, 24);
  }
  addPoly(pts) {
    const bb = polyBounds(pts); const id = this.polys.length; this.polys.push({ pts, bb });
    this.polyGrid.insertBox(id, bb.x0, bb.z0, bb.x1, bb.z1);
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) this.segs.add(pts[2 * j], pts[2 * j + 1], pts[2 * i], pts[2 * i + 1], 0.3, -1);
  }
  addLine(pts, hw) { for (let k = 0; k + 3 < pts.length; k += 2) this.segs.add(pts[k], pts[k + 1], pts[k + 2], pts[k + 3], hw, -1); }
  addBox(b) { const id = this.boxes.length; this.boxes.push(b); const r = Math.hypot(b.hu, b.hv); this.boxGrid.insertBox(id, b.cx - r, b.cz - r, b.cx + r, b.cz + r); }
  addCircle(x, z, r) { this.addBox(mkBox(x, z, 0, r, r)); }

  boxFits(b, roadMargin = 0.5) {
    const B = this.map.bounds;
    const R = Math.hypot(b.hu, b.hv);
    if (b.cx - R < B.minX || b.cx + R > B.maxX || b.cz - R < B.minZ || b.cz + R > B.maxZ) return false;
    let ok = true;
    const rg = this.map.roadGrid, pad = R + 8;
    rg.forEachNear(b.cx - pad, b.cz - pad, b.cx + pad, b.cz + pad, (id) => {
      if (boxSegDist(b, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]) < rg.hw[id] + roadMargin) { ok = false; return false; }
    });
    if (!ok) return false;
    const sg = this.segs;
    sg.forEachNear(b.cx - pad, b.cz - pad, b.cx + pad, b.cz + pad, (id) => {
      if (boxSegDist(b, sg.ax[id], sg.az[id], sg.bx[id], sg.bz[id]) < sg.hw[id]) { ok = false; return false; }
    });
    if (!ok) return false;
    this.polyGrid.query(b.cx, b.cz, b.cx, b.cz, this.polys.length, (id) => {
      if (pointInPoly(b.cx, b.cz, this.polys[id].pts)) { ok = false; return false; }
    });
    if (!ok) return false;
    this.boxGrid.query(b.cx - R, b.cz - R, b.cx + R, b.cz + R, this.boxes.length, (id) => {
      if (boxesOverlap(b, this.boxes[id], 0.05)) { ok = false; return false; }
    });
    return ok;
  }
}

function nearestRoadDir(map, x, z, maxR = 120, majorOnly = false) {
  const rg = map.roadGrid;
  const n = rg.nearest(x, z, maxR, majorOnly ? (id) => MAJOR_CLASSES.has(map.roads[rg.ref[id]].cls) : null);
  if (!n) return { angle: 0, dist: Infinity };
  return { angle: Math.atan2(rg.bz[n.id] - rg.az[n.id], rg.bx[n.id] - rg.ax[n.id]), dist: n.dist, n };
}
function nearestRailDir(map, x, z) {
  let best = Infinity, ang = 0;
  for (const r of map.rail) {
    const p = r.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const d2 = pointSegDist2(x, z, p[k], p[k + 1], p[k + 2], p[k + 3]);
      if (d2 < best) { best = d2; ang = Math.atan2(p[k + 3] - p[k + 1], p[k + 2] - p[k]); }
    }
  }
  return { angle: ang, dist: Math.sqrt(best) };
}
function buildingContaining(map, x, z) {
  for (const b of map.buildings) {
    if (x < b.bb.x0 || x > b.bb.x1 || z < b.bb.z0 || z > b.bb.z1) continue;
    if (pointInPoly(x, z, b.pts)) return b;
  }
  return null;
}

export function buildLayout(map) {
  const obs = new Obstacles(map);
  const colliders = new CollisionWorld(map.bounds, 16);
  const B = map.bounds;

  // ---- static obstacles from the data
  for (const b of map.buildings) obs.addPoly(b.pts);
  for (const w of map.water) obs.addPoly(w.pts);
  for (const p of map.parks) obs.addPoly(p.pts);
  for (const w of map.waterways) obs.addLine(w.pts, w.width / 2 + 1);
  for (const r of map.rail) obs.addLine(r.pts, 4.5);

  // ---- landmarks
  const landmarks = [];
  const buildingTint = new Map(); // building index -> colour
  const golaiOsm = map.landmarks.find((l) => l.kind === 'golai');
  // The ring's outer facade stands at the inner edge of the roundabout road
  // (from the data). The smaller OSM "Ganj Golai Market" polygon (r ~18.7 m)
  // did not match the reference photos, so it is not used as the wall.
  const golai = golaiOsm ? { ...golaiOsm, r: golaiFacadeRadius(map, golaiOsm) } : null;
  const skipBuilding = new Set(); // OSM buildings replaced by hand-built models
  for (const lm of map.landmarks) {
    const L = { name: lm.name, kind: lm.kind, x: lm.x, z: lm.z, osm: lm.osm, labelY: 12, pieces: [] };
    landmarks.push(L);
    if (lm.kind === 'golai') {
      L.footprint = lm.footprint; L.osmR = lm.r; L.r = golai.r; L.labelY = 24;
      obs.addPoly(lm.footprint);
      // Donut building (owner's drone photo 07): outer facade at the roundabout edge,
      // open courtyard inside whose wall is the OSM "Ganj Golai Market" polygon.
      const rOut = golai.r, rIn = lm.r;
      L.rIn = rIn;
      const tn = map.landmarks.find((q) => q.kind === 'shrine');
      const tb = tn ? gateBearing(map, lm, tn) : 0;
      L.gateBearing = tb;
      // the passage through the gateway into the courtyard stays open (half width 1.6 m)
      const passHalf = 1.6;
      const gapOut = Math.asin(passHalf / rOut), gapIn = Math.asin(passHalf / rIn);
      const arcSegs = (r, gap) => {
        const n = 64, a0 = tb + gap, a1 = tb + 2 * Math.PI - gap;
        for (let k = 0; k < n; k++) {
          const p = a0 + ((a1 - a0) * k) / n, q = a0 + ((a1 - a0) * (k + 1)) / n;
          colliders.addSeg(lm.x + Math.cos(p) * r, lm.z + Math.sin(p) * r, lm.x + Math.cos(q) * r, lm.z + Math.sin(q) * r, 0.2);
        }
      };
      arcSegs(rOut, gapOut); arcSegs(rIn, gapIn);
      // passage side walls through the ring, and the gateway pavilion piers
      const ux = Math.cos(tb), uz = Math.sin(tb), vx = -uz, vz = ux;
      for (const sd of [-1, 1]) {
        colliders.addSeg(lm.x + ux * rIn + vx * sd * passHalf, lm.z + uz * rIn + vz * sd * passHalf, lm.x + ux * (rOut + 0.85) + vx * sd * passHalf, lm.z + uz * (rOut + 0.85) + vz * sd * passHalf, 0.2);
        const px = lm.x + ux * (rOut - 0.6) + vx * sd * 4.3, pz = lm.z + uz * (rOut - 0.6) + vz * sd * 4.3;
        colliders.addBox(px, pz, tb + Math.PI / 2, 2.5, 1.45); // pavilion piers either side of the passage
      }
      // free-standing temple in the courtyard: OSM has an (unnamed) building footprint
      // right at the centre (drone photo 07 agrees); use its centre and radius.
      // (The "Jagdamba Temple Golai" node lies ~9.8 m off-centre and is not used.)
      L.domeX = lm.x; L.domeZ = lm.z; L.templeR = 7.0;
      for (const b of map.buildings) {
        const [bx, bz] = polyCentroid(b.pts);
        if (Math.hypot(bx - lm.x, bz - lm.z) < 3) {
          let rr = 0; for (let k = 0; k < b.pts.length; k += 2) rr = Math.max(rr, Math.hypot(b.pts[k] - bx, b.pts[k + 1] - bz));
          L.domeX = bx; L.domeZ = bz; L.templeR = rr; L.templeBuilding = b.i; skipBuilding.add(b.i);
        }
      }
      colliders.addCircle(L.domeX, L.domeZ, Math.max(L.templeR, 9.0)); // the drawn drum/plinth is ~9 m
      continue;
    }
    if (lm.kind === 'shrine') {
      // Jagdamba temple sits inside the Ganj Golai ring: drawn on the Golai's
      // central court, no separate collider.
      L.onGolai = !!(golai && Math.hypot(lm.x - golai.x, lm.z - golai.z) < golai.r);
      L.labelY = L.onGolai ? 16 : 12;
      if (!L.onGolai) { colliders.addCircle(lm.x, lm.z, 1.5); obs.addCircle(lm.x, lm.z, 3); }
      continue;
    }
    if (lm.kind === 'osmbuilding' && lm.building !== undefined) {
      const b = map.buildings[lm.building];
      L.building = lm.building; L.labelY = b.h + 7;
      [L.x, L.z] = polyCentroid(b.pts);
      buildingTint.set(lm.building, lm.name.includes('Market') ? 0xf08a4b : lm.name.includes('Station') ? 0xc8553d : 0xf3e3b5);
      continue;
    }
    if (lm.kind === 'park') { L.labelY = 9; continue; }
    if (lm.kind === 'stadium') {
      const park = map.parks[lm.park];
      L.labelY = 18;
      if (park) {
        L.stadium = { pts: park.pts, angle: principalAngle(park.pts) };
        // floodlight poles near the polygon's principal-axis extremes
        const [cx, cz] = polyCentroid(park.pts);
        const a = L.stadium.angle, c = Math.cos(a), s = Math.sin(a);
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (let i = 0; i < park.pts.length; i += 2) {
          const dx = park.pts[i] - cx, dz = park.pts[i + 1] - cz;
          const u = dx * c + dz * s, v = -dx * s + dz * c;
          u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
        }
        L.poles = [];
        for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]) {
          const px = cx + (u * 0.82) * c - (v * 0.82) * s, pz = cz + (u * 0.82) * s + (v * 0.82) * c;
          if (pointInPoly(px, pz, park.pts) && obs.boxFits(mkBox(px, pz, 0, 0.6, 0.6), 0.5)) {
            L.poles.push([px, pz]); colliders.addCircle(px, pz, 0.45);
          }
        }
        L.x = cx; L.z = cz;
      }
      continue;
    }
    if (lm.kind === 'busstand') {
      const fp = lm.footprint;
      L.footprint = fp; L.labelY = 14;
      const a = principalAngle(fp);
      const [cx, cz] = polyCentroid(fp);
      const c = Math.cos(a), s = Math.sin(a);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < fp.length; i += 2) {
        const dx = fp[i] - cx, dz = fp[i + 1] - cz;
        const u = dx * c + dz * s, v = -dx * s + dz * c;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      const hu = Math.min(30, (u1 - u0) * 0.28), hv = Math.min(8, (v1 - v0) * 0.2);
      L.canopy = mkBox(cx, cz, a, hu, hv);
      L.x = cx; L.z = cz;
      L.pillars = [];
      for (let k = 0; k <= 4; k++) for (const sv of [-1, 1]) {
        const u = -hu + (2 * hu * k) / 4, v = sv * (hv - 0.6);
        const px = cx + u * c - v * s, pz = cz + u * s + v * c;
        if (obs.boxFits(mkBox(px, pz, 0, 0.4, 0.4), 0.3)) { L.pillars.push([px, pz]); colliders.addCircle(px, pz, 0.35); }
      }
      obs.addPoly(fp);
      continue;
    }
    if (lm.kind === 'chowk') {
      const nd = nearestRoadDir(map, lm.x, lm.z, 30);
      const onRoad = nd.n && nd.dist < map.roads[map.roadGrid.ref[nd.n.id]].hw + 2.2;
      // On the carriageway keep the solid pedestal small (it acts as a tiny
      // roundabout); the collider always matches the drawn pedestal.
      L.pedestalR = onRoad ? 1.3 : 2.4;
      L.labelY = 10;
      colliders.addCircle(lm.x, lm.z, L.pedestalR);
      obs.addCircle(lm.x, lm.z, L.pedestalR + 1);
      continue;
    }
    // Node landmarks with a placeholder building: temple, station, college, market.
    const host = buildingContaining(map, lm.x, lm.z);
    if (host) {
      // The node sits inside a mapped building: decorate that building instead.
      L.building = host.i; L.labelY = host.h + (lm.kind === 'temple' ? 18 : 7);
      L.hostTop = host.h;
      buildingTint.set(host.i, lm.kind === 'temple' ? 0xf6efe0 : lm.kind === 'station' ? 0xc8553d : 0xf3e3b5);
      if (lm.kind === 'temple') L.pieces.push({ type: 'shikhara', x: lm.x, z: lm.z, base: host.h, size: 6 });
      continue;
    }
    const sizes = {
      temple: [[7, 7], [5.5, 5.5], [4, 4], [3, 3]],
      station: [[18, 6], [13, 5], [9, 4.5], [6, 4]],
      college: [[16, 8], [12, 7], [8, 6], [5, 4.5]],
      market: [[9, 6], [7, 5], [5, 4], [3.5, 3]],
    }[lm.kind] || [[5, 5]];
    const dir = lm.kind === 'station' ? nearestRailDir(map, lm.x, lm.z) : nearestRoadDir(map, lm.x, lm.z, 150);
    let placed = null;
    for (const [hu, hv] of sizes) {
      const b = mkBox(lm.x, lm.z, dir.angle, hu, hv);
      if (obs.boxFits(b, 0.8)) { placed = b; break; }
    }
    if (!placed) {
      // The node lies on/at a road: put the placeholder at the roadside right
      // next to it (both sides tried, at most ~20 m from the mapped point).
      const rd = nearestRoadDir(map, lm.x, lm.z, 40);
      if (rd.n) {
        const a = rd.angle, nx = -Math.sin(a), nz = Math.cos(a);
        outer: for (const [hu, hv] of sizes) for (const side of [1, -1]) {
          const off = rd.n.hw + 1.2 + hv;
          const cx = rd.n.x + nx * side * off, cz = rd.n.z + nz * side * off;
          if (Math.hypot(cx - lm.x, cz - lm.z) > 20) continue;
          const b = mkBox(cx, cz, a, hu, hv);
          if (obs.boxFits(b, 0.8)) { placed = b; L.offsetFromNode = +Math.hypot(cx - lm.x, cz - lm.z).toFixed(1); break outer; }
        }
      }
    }
    if (!placed) { // keep a small marker only
      L.marker = true; L.labelY = 9;
      colliders.addCircle(lm.x, lm.z, 0.4);
      continue;
    }
    L.box = placed;
    L.labelY = { temple: 26, station: 13, college: 17, market: 10 }[lm.kind] || 12;
    obs.addBox(placed);
    colliders.addBox(placed.cx, placed.cz, placed.angle, placed.hu, placed.hv);
  }

  // ---- keep the Ganj Golai visible: nothing generated inside the roundabout
  // and nothing on the sight lines from each approach road to the ring.
  const sight = golai ? golaiSightLines(map, golai) : [];
  if (golai) {
    const ring = [];
    // open plaza: the roundabout plus a setback before the first shop fronts
    for (let k = 0; k < 36; k++) { const a = (k / 36) * Math.PI * 2; ring.push(golai.x + Math.cos(a) * 47, golai.z + Math.sin(a) * 47); }
    obs.addPoly(ring);
    // keep the view of the Golai open along the main approach roads (lanes are straight radials anyway)
    for (const p of sight) if (MAJOR_CLASSES.has(map.roads[p.road].cls) && p.along <= 160) obs.segs.add(p.x, p.z, golai.x, golai.z, 2.0, -2);
  }

  // ---- procedural lots along roads
  const gx = golai ? golai.x : 0, gz = golai ? golai.z : 0;
  const lots = [];
  const fillerTrees = [];
  const order = map.roads.map((r) => r.i).sort((a, b) => {
    const ca = map.roadClasses.indexOf(map.roads[a].cls), cb = map.roadClasses.indexOf(map.roads[b].cls);
    return ca - cb || a - b;
  });
  for (const ri of order) {
    const road = map.roads[ri];
    if (road.cls === 'path' || road.cls === 'track') continue;
    const major = MAJOR_CLASSES.has(road.cls);
    const R = rng(SEED ^ hashInt(ri + 1));
    const p = road.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 5) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      const nx = -uz, nz = ux;
      const ang = Math.atan2(uz, ux);
      for (const side of [-1, 1]) {
        let s = 1 + R() * 3;
        while (s < L - 2) {
          const mx = ax + ux * s, mz = az + uz * s;
          const d = Math.hypot(mx - gx, mz - gz);
          const core = clamp(1 - (d - 450) / 1700, 0, 1);          // 1 in the old town, 0 beyond ~2.1 km
          const far = clamp((d - 2200) / 2500, 0, 1);
          let prob = 0.06 + 0.9 * core * core + (major ? 0.35 * (1 - core) : 0) - 0.04 * far;
          if (map.crop) prob = 0.97; // photo 07: an almost continuous carpet of buildings
          if (road.cls === 'service') prob *= 0.4;
          const width = map.crop ? 3.8 + R() * 9 : core > 0.6 ? 4.5 + R() * 4.5 : 7 + R() * 8;
          if (R() > prob) {
            if (core < 0.5 && R() < 0.08) fillerTrees.push([mx + nx * side * (road.hw + 4), mz + nz * side * (road.hw + 4)]);
            s += width + 2 + R() * 6; continue;
          }
          const sc = Math.min(s + width / 2, L - 1.5);
          const cx0 = ax + ux * sc, cz0 = az + uz * sc;
          const setback = map.crop ? 0.65 + R() * 0.3 : core > 0.6 ? 0.5 + R() * 0.7 : 1.2 + R() * 3.5; // just past the 0.6 m road margin
          const deep = map.crop ? 14 + R() * 10 : core > 0.6 ? 11 + R() * 7 : 8 + R() * 8;
          let placed = null;
          for (const depth of [deep, deep * 0.7, 6, 4.2]) {
            const off = road.hw + setback + depth / 2;
            const b = mkBox(cx0 + nx * side * off, cz0 + nz * side * off, ang, width / 2, depth / 2);
            if (obs.boxFits(b, 0.6)) { placed = b; break; }
          }
          if (placed) {
            const shop = (core > 0.55 && R() < 0.85) || (major && R() < 0.55);
            let floors = core > 0.6
              ? 2 + Math.floor(R() * 3) + (R() < 0.12 ? 1 : 0)
              : (R() < 0.6 ? 1 : 2) + (R() < 0.12 ? 1 : 0) + (major && R() < 0.3 ? 1 : 0);
            // small Golai map (drone photo 07): dense 3-6 storey blocks, taller on the big roads
            if (map.crop) floors = 2 + Math.floor(R() * 4) + (major ? 1 + Math.floor(R() * 2) : 0);
            placed.h = floors * 3.1 + 0.5;
            placed.floors = floors;
            placed.color = PALETTE[Math.floor(R() * PALETTE.length)];
            placed.shop = shop;
            placed.awning = shop ? PALETTE[Math.floor(R() * PALETTE.length)] : 0;
            placed.tank = R() < 0.45;
            placed.tankU = (R() - 0.5) * 0.6; placed.tankV = (R() - 0.5) * 0.6;
            placed.front = -side; // local v direction (+1/-1) that faces the road
            placed.road = ri;
            obs.addBox(placed);
            lots.push(placed);
          }
          s += width + (map.crop ? 0.06 : core > 0.6 ? 0.15 : 0.8 + R() * 4); // attached, sharing walls
        }
      }
    }
  }
  // ---- small map: fill the block interiors (photo 07 shows almost no gaps)
  if (map.crop && golai) {
    const RI = rng(SEED + 31);
    for (let z = gz - 640; z <= gz + 640; z += 7) for (let x = gx - 640; x <= gx + 640; x += 7) {
      const d = Math.hypot(x - gx, z - gz); if (d > 640 || d < 50) continue;
      const jx = x + (RI() - 0.5) * 4, jz = z + (RI() - 0.5) * 4;
      const nr = map.roadGrid.nearest(jx, jz, 70);
      if (!nr) continue;
      const rg = map.roadGrid, ang = Math.atan2(rg.bz[nr.id] - rg.az[nr.id], rg.bx[nr.id] - rg.ax[nr.id]);
      const hu = 3 + RI() * 5, hv = 3 + RI() * 5;
      let placed = null;
      for (const k of [1, 0.8, 0.6, 0.45]) { const b = mkBox(jx, jz, ang, hu * k, hv * k); if (obs.boxFits(b, 0.6)) { placed = b; break; } }
      if (!placed) continue;
      const floors = 2 + Math.floor(RI() * 4);
      Object.assign(placed, { h: floors * 3.1 + 0.5, floors, color: PALETTE[Math.floor(RI() * PALETTE.length)], shop: false, awning: 0,
        tank: RI() < 0.55, tankU: (RI() - 0.5) * 0.6, tankV: (RI() - 0.5) * 0.6, front: 1, road: nr.ref, infill: true });
      obs.addBox(placed); lots.push(placed);
    }
  }
  // ---- second infill pass with small plots to plug the remaining gaps inside blocks
  if (map.crop && golai) {
    const RJ = rng(SEED + 47);
    for (let z = gz - 600; z <= gz + 600; z += 4.5) for (let x = gx - 600; x <= gx + 600; x += 4.5) {
      const d = Math.hypot(x - gx, z - gz); if (d > 600 || d < 50) continue;
      const nr = map.roadGrid.nearest(x, z, 60); if (!nr) continue;
      const rg = map.roadGrid, ang = Math.atan2(rg.bz[nr.id] - rg.az[nr.id], rg.bx[nr.id] - rg.ax[nr.id]);
      const b = mkBox(x + (RJ() - 0.5) * 2, z + (RJ() - 0.5) * 2, ang, 2.2 + RJ() * 1.6, 2.2 + RJ() * 1.6);
      if (!obs.boxFits(b, 0.6)) continue;
      const floors = 1 + Math.floor(RJ() * 4);
      Object.assign(b, { h: floors * 3.1 + 0.5, floors, color: PALETTE[Math.floor(RJ() * PALETTE.length)], shop: false, awning: 0,
        tank: RJ() < 0.3, tankU: 0, tankV: 0, front: 1, road: nr.ref, infill: true });
      obs.addBox(b); lots.push(b);
    }
  }
  // ---- the approach street of reference photo 01 (Main Road Latur, east of the Golai):
  // older tin-clad shops on the viewer's left, a modern commercial block on the right
  if (golai) {
    const tnn = map.landmarks.find((q) => q.kind === 'shrine');
    const gb = tnn ? gateBearing(map, golai, tnn) : 0;
    const ux = Math.cos(gb), uz = Math.sin(gb), lx = -uz, lz = ux; // left of a viewer looking at the gateway
    let modern = 0;
    const street = lots.filter((l) => !l.infill && map.roads[l.road] && map.roads[l.road].name === 'Main Road Latur')
      .map((l) => { const dx = l.cx - gx, dz = l.cz - gz; return { l, along: dx * ux + dz * uz, side: dx * lx + dz * lz }; })
      .filter((q) => q.along > 45 && q.along < 135 && Math.abs(q.side) < 40)
      .sort((a, b) => a.along - b.along);
    for (const q of street) {
      const l = q.l;
      if (q.side > 0) { l.style = 2; l.floors = q.along < 120 ? 1 : 2; l.h = l.floors * 3.1 + 0.9; l.shop = true; l.tarp = true; }
    }
    // right-hand side: the frontage lots there belong to the parallel carriageway, so pick by position
    const right = lots.filter((l) => !l.infill && l.front)
      .map((l) => { const dx = l.cx - gx, dz = l.cz - gz; return { l, along: dx * ux + dz * uz, side: dx * lx + dz * lz }; })
      .filter((q) => q.side < -6 && q.side > -30 && q.along > 50 && q.along < 95)
      .filter((q) => Math.abs((-q.l.s) * lx + q.l.c * lz) > 0.7) // a long side parallel to the street
      .sort((a, b) => Math.abs(a.side) - Math.abs(b.side) || a.along - b.along);
    for (const q of right) {
      if (modern >= 2) break;
      const l = q.l;
      // the row here backs onto the photo-01 street (it fronts the parallel carriageway):
      // turn its shop front to face the street as in the photo
      if ((-l.s * l.front) * lx + (l.c * l.front) * lz < 0) l.front = -l.front;
      l.style = 3; l.floors = 4; l.h = 4 * 3.1 + 0.6; l.shop = true; l.modern = modern++;
    }
  }
  for (const b of lots) colliders.addBox(b.cx, b.cz, b.angle, b.hu, b.hv);

  // ---- trees: parks + a few fillers
  const trees = [];
  const treeR = rng(SEED + 7);
  const tryTree = (x, z, scale) => {
    const b = mkBox(x, z, 0, 1.6 * scale, 1.6 * scale);
    if (!obs.boxFits(b, 1.0)) return false;
    obs.addBox(mkBox(x, z, 0, 1.0 * scale, 1.0 * scale));
    trees.push({ x, z, s: scale, tone: treeR() });
    colliders.addCircle(x, z, 0.4 * scale);
    return true;
  };
  for (const park of map.parks) {
    if (!['park', 'garden', 'playground'].includes(park.kind)) continue;
    const area = Math.abs(polyArea(park.pts));
    const want = clamp(Math.round(area / 220), 3, 70);
    const bb = park.bb;
    // parks are obstacles themselves for lots; for trees test the polygon
    // contents against roads and buildings only.
    let got = 0;
    for (let tries = 0; tries < want * 6 && got < want; tries++) {
      const x = bb.x0 + treeR() * (bb.x1 - bb.x0), z = bb.z0 + treeR() * (bb.z1 - bb.z0);
      if (!pointInPoly(x, z, park.pts)) continue;
      const scale = 0.8 + treeR() * 0.6;
      if (treeFitsInPark(map, obs, x, z, scale)) {
        obs.addBox(mkBox(x, z, 0, 1.0 * scale, 1.0 * scale));
        trees.push({ x, z, s: scale, tone: treeR() });
        colliders.addCircle(x, z, 0.4 * scale);
        got++;
      }
    }
  }
  for (const [x, z] of fillerTrees) tryTree(x, z, 0.8 + treeR() * 0.7);

  // ---- OSM buildings, water edges are solid
  for (const b of map.buildings) if (!skipBuilding.has(b.i)) colliders.addPolygon(b.pts);

  // ---- world edge walls (a little outside the data bbox)
  const m = 15;
  colliders.addSeg(B.minX - m, B.minZ - m, B.maxX + m, B.minZ - m, 1);
  colliders.addSeg(B.maxX + m, B.minZ - m, B.maxX + m, B.maxZ + m, 1);
  colliders.addSeg(B.maxX + m, B.maxZ + m, B.minX - m, B.maxZ + m, 1);
  colliders.addSeg(B.minX - m, B.maxZ + m, B.minX - m, B.minZ - m, 1);

  // street clutter around the Golai (poles, wires, parked bikes/autos, carts...)
  const golaiL = landmarks.find((l) => l.kind === 'golai');
  const clutter = buildClutter(map, colliders, golai, golaiL ? golaiL.gateBearing ?? 0 : 0);
  const spawn = findSpawn(map, colliders, golai, sight);
  return { landmarks, lots, trees, colliders, spawn, buildingTint, sight, clutter, skipBuilding };
}

function treeFitsInPark(map, obs, x, z, scale) {
  const rg = map.roadGrid, r = 2 * scale;
  let ok = true;
  rg.forEachNear(x - r - 8, z - r - 8, x + r + 8, z + r + 8, (id) => {
    if (Math.sqrt(pointSegDist2(x, z, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id])) < rg.hw[id] + r) { ok = false; return false; }
  });
  if (!ok) return false;
  obs.boxGrid.query(x - r, z - r, x + r, z + r, obs.boxes.length, (id) => {
    if (boxesOverlap(mkBox(x, z, 0, r * 0.6, r * 0.6), obs.boxes[id], 0)) { ok = false; return false; }
  });
  if (!ok) return false;
  for (const b of map.buildings) {
    if (x < b.bb.x0 - r || x > b.bb.x1 + r || z < b.bb.z0 - r || z > b.bb.z1 + r) continue;
    if (pointInPoly(x, z, b.pts)) return false;
  }
  for (const w of map.water) if (pointInPoly(x, z, w.pts)) return false;
  return true;
}

// Sample points along every road that enters the Ganj Golai roundabout,
// walking outwards (following way continuations) up to maxLen metres.
// Each sample carries the travel direction TOWARDS the Golai along the road.
export function golaiSightLines(map, golai, maxLen = 220, step = 8) {
  const gx = golai.x, gz = golai.z;
  const near = (x, z) => Math.hypot(x - gx, z - gz);
  const used = new Set();
  const out = [];
  const endKey = new Map(); // "x,z" -> [road index...]
  const k = (x, z) => Math.round(x * 2) + ',' + Math.round(z * 2);
  for (const r of map.roads) {
    const p = r.pts, n = p.length;
    for (const [x, z] of [[p[0], p[1]], [p[n - 2], p[n - 1]]]) { const kk = k(x, z); (endKey.get(kk) || endKey.set(kk, []).get(kk)).push(r.i); }
  }
  for (const r of map.roads) {
    if (r.cls === 'path' || r.cls === 'track' || r.cls === 'service') continue;
    const p = r.pts, n = p.length / 2;
    let maxD = 0; for (let i = 0; i < n; i++) maxD = Math.max(maxD, near(p[2 * i], p[2 * i + 1]));
    if (maxD < 55) continue; // the roundabout itself
    let chain = null;
    if (near(p[0], p[1]) < 46) chain = toPts(p, false); else if (near(p[2 * n - 2], p[2 * n - 1]) < 46) chain = toPts(p, true);
    if (!chain || used.has(r.i)) continue;
    used.add(r.i);
    // follow continuations at the far end
    let len = chainLen(chain), cur = r.i;
    for (let hop = 0; hop < 4 && len < maxLen; hop++) {
      const [ex, ez] = chain[chain.length - 1], [px, pz] = chain[chain.length - 2];
      const cands = (endKey.get(k(ex, ez)) || []).filter((i) => i !== cur && !used.has(i));
      let best = null, bestDot = 0.5;
      for (const i of cands) {
        const q = map.roads[i].pts, m = q.length / 2;
        const fwd = Math.abs(q[0] - ex) < 0.6 && Math.abs(q[1] - ez) < 0.6;
        const qp = toPts(q, !fwd);
        const dx1 = ex - px, dz1 = ez - pz, dx2 = qp[1][0] - qp[0][0], dz2 = qp[1][1] - qp[0][1];
        const dot = (dx1 * dx2 + dz1 * dz2) / ((Math.hypot(dx1, dz1) * Math.hypot(dx2, dz2)) || 1);
        if (dot > bestDot) { bestDot = dot; best = { i, qp }; }
        void m;
      }
      if (!best) break;
      used.add(best.i); cur = best.i;
      chain = chain.concat(best.qp.slice(1)); len = chainLen(chain);
    }
    // sample from the Golai end outwards
    let acc = 0, next = 4;
    for (let i = 0; i + 1 < chain.length && acc < maxLen; i++) {
      const [ax, az] = chain[i], [bx, bz] = chain[i + 1];
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
      while (next <= acc + L && next <= maxLen) {
        const t = (next - acc) / L;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        if (near(x, z) > 42) out.push({ x, z, road: r.i, along: next, dirx: -(bx - ax) / L, dirz: -(bz - az) / L });
        next += step;
      }
      acc += L;
    }
  }
  return out;
}
function toPts(p, reverse) {
  const a = []; for (let i = 0; i < p.length; i += 2) a.push([p[i], p[i + 1]]);
  return reverse ? a.reverse() : a;
}
function chainLen(c) { let s = 0; for (let i = 1; i < c.length; i++) s += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); return s; }

// Bearing of the temple gateway. The dome stands on the temple node (data);
// the gateway faces the main approach road whose axis points at the temple
// (photo 01: the street looks straight at the gateway). We take the main
// road entering the roundabout with the bearing closest to the node's bearing.
export function gateBearing(map, golai, temple) {
  const tb = Math.atan2(temple.z - golai.z, temple.x - golai.x);
  let best = tb, bestD = 0.6; // only snap if a main road is within ~35 degrees
  for (const r of map.roads) {
    if (!MAJOR_CLASSES.has(r.cls)) continue;
    const p = r.pts, n = p.length / 2;
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const d0 = Math.hypot(p[2 * i] - golai.x, p[2 * i + 1] - golai.z);
      if (d0 > 46) continue;
      // walk ~40 m out along the road and take that point's bearing
      let k = i, acc = 0;
      while (k !== j - (j > i ? -1 : 1) && acc < 40 && k >= 0 && k < n) {
        const k2 = j > i ? k + 1 : k - 1; if (k2 < 0 || k2 >= n) break;
        acc += Math.hypot(p[2 * k2] - p[2 * k], p[2 * k2 + 1] - p[2 * k + 1]); k = k2;
      }
      const b = Math.atan2(p[2 * k + 1] - golai.z, p[2 * k] - golai.x);
      const d = Math.abs(Math.atan2(Math.sin(b - tb), Math.cos(b - tb)));
      if (Math.hypot(p[2 * k] - golai.x, p[2 * k + 1] - golai.z) > 55 && d < bestD) { bestD = d; best = b; }
    }
  }
  return best;
}

// Outer facade radius of the Golai ring: the inner edge of the roundabout road
// around it, minus a 1.5 m footpath.
export function golaiFacadeRadius(map, g) {
  const rg = map.roadGrid; let best = Infinity;
  rg.forEachNear(g.x - 70, g.z - 70, g.x + 70, g.z + 70, (id) => {
    const c = closestOnSeg(g.x, g.z, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]);
    const d = Math.hypot(c.x - g.x, c.z - g.z) - rg.hw[id];
    if (d > g.r + 3 && d < best) best = d;
  });
  return best < Infinity ? best - 1.5 : g.r;
}

// Is the straight ground line from (x, z) to the Golai free of solid objects?
export function golaiLineClear(colliders, golai, x, z) {
  const d = Math.hypot(golai.x - x, golai.z - z);
  for (let s = 2; s < d - golai.r - 3.2; s += 1.5) { // stop before the ring (and its 2 m gateway projection)
    const t = s / d;
    if (colliders.blocked(x + (golai.x - x) * t, z + (golai.z - z) * t, 0.3, 1.2)) return false; // thin poles / parked bikes do not hide it
  }
  return true;
}

// Spawn on an approach road to Ganj Golai with the Golai straight ahead.
export function findSpawn(map, colliders, golai, sight = []) {
  if (golai && sight.length) {
    let best = null;
    const anyMajor = sight.some((p) => MAJOR_CLASSES.has(map.roads[p.road].cls));
    for (const p of sight) {
      const road = map.roads[p.road];
      if (anyMajor && !MAJOR_CLASSES.has(road.cls)) continue;
      if (p.along < 40 || p.along > 110) continue;
      if (colliders.blocked(p.x, p.z, 1.8)) continue;
      // heading towards the Golai along the road; one-way roads only if legal
      if (road.oneway) continue;
      const tx = golai.x - p.x, tz = golai.z - p.z, tl = Math.hypot(tx, tz);
      const cosA = (p.dirx * tx + p.dirz * tz) / tl;
      if (cosA < 0.94 || !golaiLineClear(colliders, golai, p.x, p.z)) continue;
      // the first view should be the temple gateway: prefer the main road whose
      // bearing from the Golai is closest to the temple node's bearing
      const tn = map.landmarks.find((q) => q.kind === 'shrine');
      const tb = tn ? Math.atan2(tn.z - golai.z, tn.x - golai.x) : 0;
      const pb = Math.atan2(p.z - golai.z, p.x - golai.x);
      const db = Math.abs(Math.atan2(Math.sin(pb - tb), Math.cos(pb - tb)));
      const score = cosA * 10 + (MAJOR_CLASSES.has(road.cls) ? 4 : 0) - db * 8 - Math.abs(p.along - 60) * 0.02;
      if (!best || score > best.score) best = { ...p, score, cosA };
    }
    if (best) return { x: best.x, z: best.z, heading: Math.atan2(-best.dirx, -best.dirz), road: best.road, viewCos: best.cosA };
  }
  return findSpawnFallback(map, colliders, golai);
}
function findSpawnFallback(map, colliders, golai) {
  const gx = golai ? golai.x : 0, gz = golai ? golai.z : 0, gr = golai ? golai.r : 0;
  const rg = map.roadGrid;
  const cands = [];
  rg.forEachNear(gx - 120, gz - 120, gx + 120, gz + 120, (id) => {
    const road = map.roads[rg.ref[id]];
    const c = closestOnSeg(gx, gz, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]);
    const d = Math.hypot(c.x - gx, c.z - gz);
    if (d < gr + 6) return;
    const major = MAJOR_CLASSES.has(road.cls);
    // Prefer a straight two-way main road ~60 m out, so the Golai is in view ahead.
    cands.push({ id, x: c.x, z: c.z, score: Math.abs(d - 65) + (major ? 0 : 80) + (road.oneway ? 60 : 0) });
  });
  cands.sort((a, b) => a.score - b.score);
  for (const cd of cands) {
    if (colliders.blocked(cd.x, cd.z, 1.6)) continue;
    let dx = rg.bx[cd.id] - rg.ax[cd.id], dz = rg.bz[cd.id] - rg.az[cd.id];
    // face towards the Golai along the road (unless one-way forbids it)
    if (!map.roads[rg.ref[cd.id]].oneway && dx * (gx - cd.x) + dz * (gz - cd.z) < 0) { dx = -dx; dz = -dz; }
    // heading: vehicle forward is (-sin h, -cos h)
    const heading = Math.atan2(-dx, -dz);
    return { x: cd.x, z: cd.z, heading, road: rg.ref[cd.id] };
  }
  return { x: gx + gr + 20, z: gz, heading: 0, road: -1 };
}

// Nearest drivable road point for the R reset.
export function nearestRoadPoint(map, colliders, x, z, heading) {
  const rg = map.roadGrid;
  for (const R of [60, 200, 800, 3000]) {
    const cands = [];
    rg.forEachNear(x - R, z - R, x + R, z + R, (id) => {
      const c = closestOnSeg(x, z, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]);
      const d = Math.hypot(c.x - x, c.z - z);
      if (d <= R) cands.push({ id, x: c.x, z: c.z, d });
    });
    cands.sort((a, b) => a.d - b.d);
    for (const cd of cands.slice(0, 40)) {
      if (colliders.blocked(cd.x, cd.z, 1.5)) continue;
      const dx = rg.bx[cd.id] - rg.ax[cd.id], dz = rg.bz[cd.id] - rg.az[cd.id];
      let h = Math.atan2(-dx, -dz);
      const road = map.roads[rg.ref[cd.id]];
      // keep roughly the current direction unless the road is one-way
      const fdx = -Math.sin(heading), fdz = -Math.cos(heading);
      if (!road.oneway && fdx * dx + fdz * dz < 0) h += Math.PI;
      return { x: cd.x, z: cd.z, heading: h };
    }
  }
  return null;
}
