// Street clutter around Ganj Golai: electric poles and sagging wires, LED
// street lights, rows of parked motorbikes, parked autos and cars, handcarts,
// chai stalls, a few neem trees and the paved apron around the ring.
// Pure JS and deterministic (seeded); adds colliders. Rendered by streetlife.js.
import { rng, clamp, closestOnSeg } from './geom.js';
import { MAJOR_CLASSES } from './mapdata.js';

const R_CLUTTER = 380; // only dress the streets this close to the Golai

function hashStr(i) { let h = (i * 2654435761) >>> 0; h ^= h >>> 15; return h; }

export function buildClutter(map, colliders, golai, gateBearing) {
  const out = { poles: [], wires: [], bikes: [], autos: [], cars: [], carts: [], tapris: [], trees: [], apron: null };
  if (!golai) return out;
  const R = rng(9090);
  const gx = golai.x, gz = golai.z, gr = golai.r;
  const near = (x, z) => Math.hypot(x - gx, z - gz);
  const rg = map.roadGrid;
  const onCarriageway = (x, z, pad = 0) => {
    let on = false;
    rg.forEachNear(x - 15, z - 15, x + 15, z + 15, (id) => {
      const c = closestOnSeg(x, z, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]);
      if (Math.hypot(c.x - x, c.z - z) < rg.hw[id] + pad) { on = true; return false; }
    });
    return on;
  };
  const free = (x, z, r) => !colliders.blocked(x, z, r);

  // roundabout: inner edge of the ring road (the paved apron runs from the wall to it)
  let apronOuter = gr + 12;
  {
    let best = Infinity;
    rg.forEachNear(gx - 60, gz - 60, gx + 60, gz + 60, (id) => {
      const c = closestOnSeg(gx, gz, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]);
      const d = Math.hypot(c.x - gx, c.z - gz) - rg.hw[id];
      if (d > gr - 0.5 && d < best) best = d;
    });
    if (best < Infinity) apronOuter = best;
  }
  out.apron = { x: gx, z: gz, r0: gr, r1: apronOuter };
  // road mouths into the roundabout stay clear (and the gateway front)
  const mouths = [];
  for (const r of map.roads) {
    const p = r.pts, n = p.length / 2;
    let maxD = 0; for (let i = 0; i < n; i++) maxD = Math.max(maxD, near(p[2 * i], p[2 * i + 1]));
    if (maxD < 55) continue; // the roundabout itself
    for (const i of [0, n - 1]) {
      const d = near(p[2 * i], p[2 * i + 1]);
      if (d > 34 && d < 46) mouths.push(Math.atan2(p[2 * i + 1] - gz, p[2 * i] - gx));
    }
  }
  const inMouth = (a, w = 0.05) => mouths.some((m) => Math.abs(Math.atan2(Math.sin(a - m), Math.cos(a - m))) < w);
  const inGate = (a) => Math.abs(Math.atan2(Math.sin(a - gateBearing), Math.cos(a - gateBearing))) < 0.42;
  // keep a few straight approaches to the wall free (collision test, walking in)
  const aisle = (a) => [Math.PI, Math.PI * 0.5, -Math.PI * 0.5].some((m) => Math.abs(Math.atan2(Math.sin(a - m), Math.cos(a - m))) < 0.12);

  // ---- apron: parked autos, bikes in rows, handcarts, a chai stall
  const ringR = (apronOuter + gr) / 2;
  let tapriLeft = 2;
  // (with the facade at the roundabout edge there is only a footpath: no apron parking)
  for (let k = 0; k < (apronOuter - gr > 5 ? 110 : 0); k++) {
    const a = (k / 110) * Math.PI * 2 + 0.05;
    if (inMouth(a) || inGate(a) || aisle(a)) continue;
    let roll = R();
    if (tapriLeft > 0 && k % 37 === 20) roll = 0.74;
    const rr = gr + 3 + R() * (apronOuter - gr - 6);
    const x = gx + Math.cos(a) * rr, z = gz + Math.sin(a) * rr;
    const yaw = Math.PI / 2 - a + (R() - 0.5) * 0.5; // roughly facing the wall
    if (roll < 0.25) {
      if (free(x, z, 1.4)) { out.autos.push({ x, z, yaw: yaw + Math.PI, tint: R(), cid: colliders.addCircle(x, z, 0.95) }); }
    } else if (roll < 0.55) {
      // a row of motorbikes parked at an angle
      const n = 3 + Math.floor(R() * 4);
      const tx = -Math.sin(a), tz = Math.cos(a);
      for (let b = 0; b < n; b++) {
        const bx = x + tx * (b - n / 2) * 0.85, bz = z + tz * (b - n / 2) * 0.85;
        if (!free(bx, bz, 0.5)) continue;
        out.bikes.push({ x: bx, z: bz, yaw: Math.PI / 2 - a + 0.5, tint: R(), cid: colliders.addCircle(bx, bz, 0.4) });
      }
    } else if (roll < 0.72) {
      if (free(x, z, 1.2)) { out.carts.push({ x, z, yaw, kind: Math.floor(R() * 3) }); colliders.addCircle(x, z, 0.9); }
    } else if (roll < 0.76) {
      if (free(x, z, 2.2)) { out.tapris.push({ x, z, yaw }); colliders.addCircle(x, z, 1.15); tapriLeft--; }
    } else if (roll < 0.84) {
      if (free(x, z, 2.4)) { out.cars.push({ x, z, yaw: yaw + Math.PI / 2, tint: R() }); colliders.addCircle(x + Math.sin(yaw + Math.PI / 2) * 1.2, z + Math.cos(yaw + Math.PI / 2) * 1.2, 0.95); colliders.addCircle(x - Math.sin(yaw + Math.PI / 2) * 1.2, z - Math.cos(yaw + Math.PI / 2) * 1.2, 0.95); }
    }
  }

  // ---- poles along the streets within R_CLUTTER: alternate sides every ~27 m
  const roadPoles = [];
  for (const r of map.roads) {
    if (r.cls === 'path' || r.cls === 'track' || r.cls === 'service') continue;
    const p = r.pts; let acc = 0, next = 6 + (hashStr(r.i) % 10);
    const side = hashStr(r.i + 7) % 2 ? 1 : -1;
    const poles = [];
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3], L = Math.hypot(bx - ax, bz - az);
      if (L < 0.01) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
      while (next <= acc + L) {
        const t = next - acc, x0 = ax + ux * t, z0 = az + uz * t;
        const off = r.hw + 0.45;
        const x = x0 + nx * side * off, z = z0 + nz * side * off;
        if (near(x, z) < R_CLUTTER && near(x, z) > gr + 4 && free(x, z, 0.3) && !onCarriageway(x, z, 0.2)) {
          const lamp = MAJOR_CLASSES.has(r.cls) ? poles.length % 2 === 0 : poles.length % 3 === 1;
          const pole = { x, z, yaw: Math.atan2(-nx * side, -nz * side), lamp, armX: x - nx * side * 1.6, armZ: z - nz * side * 1.6 };
          poles.push(pole); out.poles.push(pole); colliders.addCircle(x, z, 0.18);
        }
        next += MAJOR_CLASSES.has(r.cls) ? 26 : 30;
      }
      acc += L;
    }
    roadPoles.push(poles);
  }
  // wires between consecutive poles (3 conductors with sag) + service drops
  const top = 7.6;
  for (const poles of roadPoles) {
    for (let i = 1; i < poles.length; i++) {
      const a = poles[i - 1], b = poles[i], d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d > 45) continue;
      for (const [dy, o] of [[0, -0.6], [0, 0.6], [-0.7, 0]]) {
        const ox = Math.cos(a.yaw) * o, oz = -Math.sin(a.yaw) * o;
        out.wires.push([a.x + ox, top + dy, a.z + oz, b.x + ox, top + dy, b.z + oz, 0.5 + d * 0.02]);
      }
    }
    for (const p of poles) { // drops to the houses and across the road
      const n = 1 + (hashStr(Math.round(p.x * 10) ^ Math.round(p.z * 10)) % 3);
      for (let k = 0; k < n; k++) {
        const a = p.yaw + (R() - 0.5) * 2.4 + (k % 2 ? Math.PI : 0), L = 7 + R() * 9;
        out.wires.push([p.x, top - 0.7 - R() * 0.5, p.z, p.x - Math.sin(a) * L, 4.5 + R() * 2.5, p.z - Math.cos(a) * L, 0.4 + R() * 0.6]);
      }
    }
  }
  // poles around the roundabout's outer edge, with wires over the plaza to the ring roof
  const ringPoles = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2 + 0.11;
    if (inMouth(a, 0.12)) continue;
    let rr = apronOuter + 14;
    for (let t = 0; t < 10 && (onCarriageway(gx + Math.cos(a) * rr, gz + Math.sin(a) * rr, 0.3) || !free(gx + Math.cos(a) * rr, gz + Math.sin(a) * rr, 0.3)); t++) rr += 1;
    const x = gx + Math.cos(a) * rr, z = gz + Math.sin(a) * rr;
    if (!free(x, z, 0.3) || onCarriageway(x, z, 0.2)) continue;
    const pole = { x, z, yaw: Math.PI / 2 - a, lamp: k % 2 === 0, armX: gx + Math.cos(a) * (rr - 1.6), armZ: gz + Math.sin(a) * (rr - 1.6) };
    ringPoles.push(pole); out.poles.push(pole); colliders.addCircle(x, z, 0.18);
    for (let w = 0; w < 3; w++) {
      const b = a + (R() - 0.5) * 0.35;
      out.wires.push([x, top - w * 0.4, z, gx + Math.cos(b) * (gr - 0.3), 9.4, gz + Math.sin(b) * (gr - 0.3), 1.2 + R()]);
    }
  }
  for (let i = 0; i < ringPoles.length; i++) {
    const a = ringPoles[i], b = ringPoles[(i + 1) % ringPoles.length];
    if (Math.hypot(a.x - b.x, a.z - b.z) < 30) out.wires.push([a.x, top, a.z, b.x, top, b.z, 0.8]);
  }

  // ---- parked bikes in front of shops along the main streets near the Golai
  for (const r of map.roads) {
    if (!MAJOR_CLASSES.has(r.cls)) continue;
    const p = r.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3], L = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
      for (let s = 4; s < L - 4; s += 9 + R() * 14) {
        const x0 = ax + ux * s, z0 = az + uz * s;
        if (near(x0, z0) > 260 || near(x0, z0) < apronOuter + 8 || R() < 0.35) continue;
        const side = R() < 0.5 ? 1 : -1, n = 2 + Math.floor(R() * 6);
        for (let b = 0; b < n; b++) {
          const off = r.hw - 0.55;
          const x = x0 + ux * b * 0.8 + nx * side * off, z = z0 + uz * b * 0.8 + nz * side * off;
          if (!free(x, z, 0.45)) continue;
          out.bikes.push({ x, z, yaw: Math.atan2(-(nx * side), -(nz * side)) + 0.6, tint: R(), cid: colliders.addCircle(x, z, 0.38) });
        }
      }
    }
  }
  // ---- parked autos and cars at the kerb of the main streets near the Golai
  for (const r of map.roads) {
    if (!MAJOR_CLASSES.has(r.cls)) continue;
    const p = r.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3], L = Math.hypot(bx - ax, bz - az);
      if (L < 8) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
      for (let s = 5; s < L - 5; s += 14 + R() * 20) {
        const x0 = ax + ux * s, z0 = az + uz * s;
        if (near(x0, z0) > 220 || near(x0, z0) < apronOuter + 14) continue;
        const side = R() < 0.5 ? 1 : -1, roll = R(), car = roll < 0.35, cart = roll > 0.62, off = r.hw - (car ? 1.05 : 0.85);
        const x = x0 + nx * side * off, z = z0 + nz * side * off;
        const yaw = Math.atan2(-ux, -uz) + (R() < 0.5 ? Math.PI : 0);
        if (!free(x, z, car ? 2.2 : 1.5)) continue;
        if (cart && out.tapris.length < 3 && roll > 0.93) {
          // chai stall on the shoulder just off the kerb
          const tx2 = x0 + nx * side * (r.hw + 1.6), tz2 = z0 + nz * side * (r.hw + 1.6);
          if (free(tx2, tz2, 1.5)) { out.tapris.push({ x: tx2, z: tz2, yaw: Math.atan2(-(nx * side), -(nz * side)) + Math.PI }); colliders.addCircle(tx2, tz2, 1.15); }
        } else if (cart) { out.carts.push({ x, z, yaw, kind: 0 }); colliders.addCircle(x, z, 0.9); }
        else if (car) { out.cars.push({ x, z, yaw, tint: R() }); colliders.addCircle(x + ux * 1.2, z + uz * 1.2, 0.95); colliders.addCircle(x - ux * 1.2, z - uz * 1.2, 0.95); }
        else { out.autos.push({ x, z, yaw, tint: R(), cid: colliders.addCircle(x, z, 0.9) }); }
      }
    }
  }
  // ---- the photo-01 street (Main Road Latur east of the gateway): dense parked bikes and
  // kerbside handcarts encroaching on both carriageway edges, so the street reads narrow
  {
    const ux = Math.cos(gateBearing), uz = Math.sin(gateBearing);
    for (const r of map.roads) {
      if (r.name !== 'Main Road Latur') continue;
      const p = r.pts;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3], L = Math.hypot(bx - ax, bz - az);
        if (L < 4) continue;
        const sx = (bx - ax) / L, sz = (bz - az) / L, nx = -sz, nz = sx;
        for (let s = 2; s < L - 2; s += 2.4) {
          const x0 = ax + sx * s, z0 = az + sz * s, along = (x0 - gx) * ux + (z0 - gz) * uz;
          if (along < 50 || along > 140 || Math.abs((x0 - gx) * -uz + (z0 - gz) * ux) > 25) continue;
          for (const side of [1, -1]) {
            const roll = R();
            if (roll < 0.55) { // bike at an angle against the kerb
              const off = r.hw - 0.5, x = x0 + nx * side * off, z = z0 + nz * side * off;
              if (free(x, z, 0.45)) { out.bikes.push({ x, z, yaw: Math.atan2(-(nx * side), -(nz * side)) + 0.6, tint: R(), cid: colliders.addCircle(x, z, 0.38) }); }
            } else if (roll < 0.62) { // handcart encroaching on the carriageway
              const off = r.hw - 1.3, x = x0 + nx * side * off, z = z0 + nz * side * off;
              if (free(x, z, 1.1)) { out.carts.push({ x, z, yaw: Math.atan2(-sx, -sz), kind: 0 }); colliders.addCircle(x, z, 0.9); }
            }
          }
        }
      }
    }
  }
  // ---- auto stand: a queue of parked autos at the kerb just before the roundabout (photo 01)
  {
    const ux = Math.cos(gateBearing), uz = Math.sin(gateBearing);
    const r = map.roads.filter((q) => q.name === 'Main Road Latur');
    let best = null;
    for (const q of r) { const p = q.pts; for (let k = 0; k + 3 < p.length; k += 2) {
      const mx = (p[k] + p[k + 2]) / 2, mz = (p[k + 1] + p[k + 3]) / 2, along = (mx - gx) * ux + (mz - gz) * uz;
      if (along > 50 && along < 75 && Math.abs((mx - gx) * -uz + (mz - gz) * ux) < 12) { best = { q, k }; break; } } if (best) break; }
    if (best) {
      const p = best.q.pts, k = best.k, L = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
      const sx = (p[k + 2] - p[k]) / L, sz = (p[k + 3] - p[k + 1]) / L, nx = -sz, nz = sx;
      const side = ((p[k] - gx) * -uz + (p[k + 1] - gz) * ux) > 0 ? -1 : 1; // the right-hand kerb as seen from the spawn
      for (let i = 0; i < 6; i++) {
        const s = Math.min(L - 1, 1 + i * 3.1), off = best.q.hw - 0.9;
        const x = p[k] + sx * s + nx * side * off, z = p[k + 1] + sz * s + nz * side * off;
        if (!free(x, z, 1.0)) continue;
        out.autos.push({ x, z, yaw: Math.atan2(-sx, -sz), tint: R(), stand: true, cid: colliders.addCircle(x, z, 0.85) });
      }
    }
  }
  // ---- neem trees on wider shoulders
  for (let k = 0; k < 400 && out.trees.length < 28; k++) {
    const id = Math.floor(R() * rg.count);
    const x0 = (rg.ax[id] + rg.bx[id]) / 2, z0 = (rg.az[id] + rg.bz[id]) / 2;
    if (near(x0, z0) > R_CLUTTER || near(x0, z0) < apronOuter + 10) continue;
    const dx = rg.bx[id] - rg.ax[id], dz = rg.bz[id] - rg.az[id], l = Math.hypot(dx, dz) || 1;
    const side = R() < 0.5 ? 1 : -1, off = rg.hw[id] + 1.4;
    const x = x0 - (dz / l) * side * off, z = z0 + (dx / l) * side * off;
    if (!free(x, z, 1.6) || onCarriageway(x, z, 0.6)) continue;
    out.trees.push({ x, z, s: 0.9 + R() * 0.5, tone: R() });
    colliders.addCircle(x, z, 0.35);
  }
  // ---- sodium light pools along the lanes (decals only, no real lights)
  out.lanePools = [];
  for (const r of map.roads) {
    if (r.cls === 'path' || r.cls === 'track') continue;
    const p = r.pts; let acc = 0, next = 9 + (hashStr(r.i + 3) % 12);
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3], L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
      while (next <= acc + L) { const t = next - acc, x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L;
        if (near(x, z) < 380 && near(x, z) > gr + 3) out.lanePools.push({ x, z, major: MAJOR_CLASSES.has(r.cls) });
        next += MAJOR_CLASSES.has(r.cls) ? 22 : 30; }
      acc += L;
    }
  }
  out.counts = Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  void clamp;
  return out;
}
