// Node-side checks of the pure world layout (no browser needed).
// Usage (from tools/): node check-world.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeMap } from '../game/js/mapdata.js';
import { buildLayout } from '../game/js/layout.js';
import { boxSegDist } from '../game/js/geom.js';

const here = dirname(fileURLToPath(import.meta.url));
let fails = 0;
let tag = '';
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  [${tag}] ${msg}`); if (!ok) fails++; };

// Run every layout check on the default small map and on the full city.
for (const file of ['golai.json', 'map.json']) {
tag = file;
console.log(`--- ${file}`);
const raw = JSON.parse(readFileSync(join(here, '..', 'game', 'data', file), 'utf8'));

const t0 = performance.now();
const map = decodeMap(raw);
const lay = buildLayout(map);
const t1 = performance.now();
console.log(`layout in ${(t1 - t0).toFixed(0)} ms: ${lay.lots.length} procedural buildings, ${lay.trees.length} trees, ${lay.colliders.count} colliders`);

// 1. No procedural building overlaps any road ribbon.
let bad = 0;
const rg = map.roadGrid;
for (const b of lay.lots) {
  const R = Math.hypot(b.hu, b.hv) + 10;
  rg.forEachNear(b.cx - R, b.cz - R, b.cx + R, b.cz + R, (id) => {
    if (boxSegDist(b, rg.ax[id], rg.az[id], rg.bx[id], rg.bz[id]) < rg.hw[id]) bad++;
  });
}
check(bad === 0, `procedural buildings overlapping roads: ${bad}`);

// 2. Deterministic: a second run gives an identical hash.
const hash = (l) => { let h = 0; for (const b of l.lots) h = (Math.imul(h, 31) + Math.round(b.cx * 10) * 7 + Math.round(b.cz * 10) * 13 + Math.round(b.h * 10)) | 0; return h; };
const lay2 = buildLayout(decodeMap(raw));
check(hash(lay) === hash(lay2) && lay.lots.length === lay2.lots.length, `deterministic layout hash ${hash(lay)} == ${hash(lay2)}`);

// 3. Spawn is on a road, outside colliders, next to Ganj Golai.
const s = lay.spawn; const g = map.landmarks.find((l) => l.kind === 'golai');
const dG = Math.hypot(s.x - g.x, s.z - g.z);
check(!lay.colliders.blocked(s.x, s.z, 1.5), `spawn (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) not inside a collider`);
check(dG < 130, `spawn is ${dG.toFixed(1)} m from Ganj Golai centre, on "${map.roads[s.road]?.name}" (${map.roads[s.road]?.cls})`);
{
  const { golaiLineClear } = await import('../game/js/layout.js');
  const gl = lay.landmarks.find((l) => l.kind === 'golai');
  check(dG < 130 && (s.viewCos ?? 0) > 0.94 && golaiLineClear(lay.colliders, gl, s.x, s.z), `spawn faces the Golai (cos ${(s.viewCos ?? 0).toFixed(3)}) with a clear line of sight`);
  // main approach roads (lanes are straight radials: their own frontage can never block them)
  const { MAJOR_CLASSES } = await import('../game/js/mapdata.js');
  const main = lay.sight.filter((p) => MAJOR_CLASSES.has(map.roads[p.road].cls) && p.along <= 160);
  const clear = main.filter((p) => golaiLineClear(lay.colliders, gl, p.x, p.z)).length;
  check(main.length > 0 && clear === main.length, `Golai visible from every main approach road: ${clear}/${main.length} sample points on ${new Set(main.map((p) => p.road)).size} roads have a clear line`);
  const lanes = lay.sight.filter((p) => !MAJOR_CLASSES.has(map.roads[p.road].cls) && p.along <= 60);
  const laneClear = lanes.filter((p) => golaiLineClear(lay.colliders, gl, p.x, p.z)).length;
  check(laneClear >= lanes.length * 0.9, `Golai visible down the radial lanes (first 60 m): ${laneClear}/${lanes.length} sample points clear`);
}

// 4. Wall slide on a synthetic straight wall at several approach angles.
{
  const { CollisionWorld } = await import('../game/js/colliders.js');
  const { VehiclePhysics } = await import('../game/js/physics.js');
  const cw = new CollisionWorld({ minX: -200, maxX: 200, minZ: -200, maxZ: 200 }, 16);
  cw.addSeg(-5, -150, -5, 150);
  const res = [];
  for (const deg of [20, 35, 50, 70]) {
    const P = new VehiclePhysics(cw, () => true);
    P.place(0, 50, deg * Math.PI / 180);
    let hitZ = null;
    for (let i = 0; i < 720; i++) { P.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }); if (hitZ === null && P.x < -3.4) hitZ = P.z; }
    res.push({ deg, slid: hitZ === null ? 0 : hitZ - P.z, x: P.x });
  }
  check(res.every((r) => r.slid > 15 && r.x > -5), `wall slide (straight wall): ${res.map((r) => `${r.deg}deg -> ${r.slid.toFixed(0)} m`).join(', ')}`);
}

// 5. City life (small map only): traffic keeps left and stays on roads, spawns are
// legal, and the auto never overlaps a pedestrian, even driven into a crowd.
if (file === 'golai.json') {
  const { buildRoadGraph } = await import('../game/js/roadgraph.js');
  const { TrafficSim } = await import('../game/js/traffic-sim.js');
  const { PedSim, buildHotspots, PED_R } = await import('../game/js/peds-sim.js');
  const { VehiclePhysics } = await import('../game/js/physics.js');
  const { roadAt } = await import('../game/js/mapdata.js');
  const g = buildRoadGraph(map);
  const tr = new TrafficSim(g, lay.colliders, { max: 40, target: 40, despawnR: 500 });
  const ps = new PedSim(g, lay.colliders, map, buildHotspots(lay), { max: 70, target: 70 });
  const P = new VehiclePhysics(lay.colliders, (x, z) => { const r = roadAt(map, x, z, 30); return !!(r && r.onRoad); });
  P.place(s.x, s.z, s.heading);
  let off = 0, right = 0, samples = 0, preOverlap = 0;
  const step = (dt, inp) => {
    const circ = P.circles([]);
    const info = { x: P.x, z: P.z, h: P.h, speed: P.forwardSpeed, driving: true, circles: circ };
    tr.update(dt, info, ps.peds); ps.update(dt, info);
    P.dynamic = tr.obstaclesNear(P.x, P.z, 14, []).concat(ps.obstaclesNear(P.x, P.z, 6, []));
    for (let k = 0; k < 2; k++) P.step(dt / 2, inp);
    for (const c of P.circles([])) for (const p of ps.peds) if (p.active && Math.hypot(p.x - c.x, p.z - c.z) < PED_R + c.r - 0.02) preOverlap++;
    ps.separate(P.circles([]).concat(tr.obstaclesNear(P.x, P.z, 300, [])));
  };
  for (let i = 0; i < 60 * 40; i++) {
    step(1 / 60, { throttle: i % 600 < 400 ? 1 : 0, brake: 0, steer: i % 600 > 300 && i % 600 < 340 ? 1 : 0, handbrake: false });
    if (i % 20 === 0) for (const a of tr.agents) {
      if (!a.active) continue; samples++;
      const r = roadAt(map, a.x, a.z, 30); if (!r || r.edgeDist > 0.05) off++;
      const e = g.edges[a.edge]; if (!e.oneway && a.lat < 0.3) right++;
    }
  }
  check(samples > 500 && off === 0, `traffic stays on the roads: ${off} of ${samples} position samples off a road`);
  check(right === 0, `traffic keeps left on two-way roads: ${right} of ${samples} samples on the right of the centre line`);
  const bad = tr.spawnLog.filter((e) => e.blocked || e.dPlayer < 25).length;
  check(tr.spawnLog.length > 30 && bad === 0, `traffic spawns: ${tr.spawnLog.length}, none inside a collider or within 25 m of the player (${bad} bad)`);
  const pbad = ps.spawnLog.filter((e) => e.blocked).length;
  check(ps.spawnLog.length > 50 && pbad === 0, `pedestrian spawns: ${ps.spawnLog.length}, none inside a collider (${pbad} bad)`);
  // drive straight into a crowd of 12 people standing in the road
  P.place(s.x, s.z, s.heading); P.vx = P.vz = 0;
  const fx = -Math.sin(P.h), fz = -Math.cos(P.h), rx = Math.cos(P.h), rz = -Math.sin(P.h);
  let k = 0;
  for (const p of ps.peds) { if (k >= 12) break; Object.assign(p, { active: true, kind: 'stand', x: s.x + fx * (10 + (k % 3)) + rx * (Math.floor(k / 3) - 1.5), z: s.z + fz * (10 + (k % 3)) + rz * (Math.floor(k / 3) - 1.5), dodgeT: 0, hop: 0, resumeT: 0, edge: -1 }); k++; }
  ps.minClearance = Infinity; preOverlap = 0;
  for (let i = 0; i < 60 * 6; i++) step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  check(ps.minClearance >= -0.001 && preOverlap === 0, `driving into a crowd: nobody ever overlapped by the auto (min clearance ${ps.minClearance.toFixed(3)} m; overlaps before separation ${preOverlap})`);
  // a person standing right against the front of a stopped auto: gas from a standstill must not
  // deadlock (he steps aside when nudged; it used to need > 0.6 m/s, which the auto never reached)
  {
    for (const p of ps.peds) p.active = false;
    for (const a of tr.agents) a.active = false;
    P.place(s.x, s.z, s.heading); P.vx = P.vz = 0;
    const { REACT0 } = await import('../game/js/peds-sim.js');
    Object.assign(ps.peds[0], { active: true, kind: 'stand', x: s.x + fx * 1.7, z: s.z + fz * 1.7, yaw: 0, speed: 0, hop: 0, dodgeT: 0, startleT: 0, phase: 0, look: 0, shirt: 0.3, legs: 0.3, skin: 0.3, tall: 1, edge: -1, resumeT: 0 }, REACT0);
    ps.target = 0; ps.minClearance = Infinity;
    for (let i = 0; i < 60 * 4; i++) step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const moved = Math.hypot(P.x - s.x, P.z - s.z);
    check(moved > 10 && ps.minClearance >= -0.001, `gas from a standstill with a person right in front: he steps aside, the auto gets going (${moved.toFixed(1)} m in 4 s, min clearance ${ps.minClearance.toFixed(3)} m)`);
  }
}

// 6. Take any vehicle / police (small map, pure sims)
if (file === 'golai.json') {
  const { VehiclePhysics, HANDLING } = await import('../game/js/physics.js');
  const { CollisionWorld } = await import('../game/js/colliders.js');
  const { buildRoadGraph } = await import('../game/js/roadgraph.js');
  const { PoliceSim } = await import('../game/js/police.js');
  const { PedSim, buildHotspots, PED_R } = await import('../game/js/peds-sim.js');
  // handling: top speed differs per vehicle type (open ground, no walls)
  const open = new CollisionWorld({ minX: -3000, maxX: 3000, minZ: -3000, maxZ: 3000 }, 32);
  const tops = {};
  for (const t of ['bike', 'auto', 'car', 'tractor', 'bus']) {
    const P = new VehiclePhysics(open, () => true, t); P.place(0, 0, 0); let vmax = 0;
    for (let i = 0; i < 120 * 25; i++) { P.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }); vmax = Math.max(vmax, P.forwardSpeed); }
    tops[t] = +(vmax * 3.6).toFixed(0);
  }
  // bumps: driving into a stopped vehicle is one bump; holding the throttle against it afterwards
  // is not a new bump every physics step (that used to max the heat in ~1 s and freeze the other
  // driver for good: verify's ring check stuck at its start with 77+ bumps)
  {
    const lean = (gap) => {
      const P = new VehiclePhysics(open, () => true, 'auto'); P.place(0, 0, 0);
      const agent = { waitT: 0, v: 0 }; P.dynamic = [{ x: 0, z: -(0.62 + 0.72 + 0.95 + gap), r: 0.95, agent }];
      let waitMax = 0; const tStill = [];
      for (let i = 0; i < 120 * 6; i++) { P.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }); agent.waitT = Math.max(0, agent.waitT - 1 / 120); waitMax = Math.max(waitMax, agent.waitT); if (i > 120 * 4) tStill.push(agent.waitT); }
      return { hits: P.hits || 0, freed: tStill.every((w) => w === 0) };
    };
    const a = lean(4), b = lean(0.01);
    check(a.hits >= 1 && a.hits <= 3 && b.hits === 0 && a.freed && b.freed, `bumps: into a stopped car from 4 m = ${a.hits} bump(s); throttle held against it for 6 s adds none (${b.hits} from rest), and the other driver is free to go on`);
  }
  check(tops.car > tops.bike && tops.bike > tops.auto && tops.auto > tops.bus && tops.bus > tops.tractor, `handling differs per vehicle (top speed km/h): ${JSON.stringify(tops)}`);
  void HANDLING;
  // police: heat -> units spawn on roads, chase a stopped player and write a challan; heat resets
  const g = buildRoadGraph(map);
  const pol = new PoliceSim(g, lay.colliders, { patrols: 0 });
  const ps = new PedSim(g, lay.colliders, map, buildHotspots(lay), { max: 40, target: 40 });
  const pl = { x: s.x, z: s.z, h: s.heading, speed: 0, circles: [{ x: s.x, z: s.z, r: 0.75 }] };
  let fine = 0; pol.onCaught = (f) => { fine = f; };
  pol.addHeat(1.2, 'test');
  let minClear = Infinity;
  for (let i = 0; i < 30 * 90 && !fine; i++) {
    ps.update(1 / 30, { ...pl, driving: true });
    pol.update(1 / 30, pl, ps.peds);
    ps.separate(pol.obstacles([]).concat(pl.circles));
    for (const c of pol.obstacles([])) for (const p of ps.peds) if (p.active) minClear = Math.min(minClear, Math.hypot(p.x - c.x, p.z - c.z) - PED_R - c.r);
  }
  for (let i = 0; i < 30 * 6; i++) pol.update(1 / 30, pl, ps.peds); // the challan scene, then they leave
  const onRoad = pol.spawnLog.every((e) => { const r = map.roadGrid.nearest(e.x, e.z, 30); return r && r.dist <= r.hw; });
  check(pol.spawnLog.length > 0 && onRoad && pol.spawnLog.every((e) => e.dPlayer >= 50), `police spawn on roads, 50+ m away: ${pol.spawnLog.length} units`);
  check(fine > 0 && pol.heat === 0 && pol.challans === 1, `police catch a stopped player: challan ₹${fine}, heat back to ${pol.heat}`);
  check(minClear >= -0.001, `police never overlap pedestrians (min clearance ${minClear.toFixed(2)} m)`);
  // escape: heat, then out of sight far away for long enough
  const pol2 = new PoliceSim(g, lay.colliders, { patrols: 0 }); pol2.addHeat(1.0, 'test');
  for (let i = 0; i < 30 * 4; i++) pol2.update(1 / 30, pl, []); // they come
  const far = { x: s.x + 520, z: s.z + 300, h: 0, speed: 10, circles: [] };
  let esc = false; pol2.onEscape = () => { esc = true; };
  for (let i = 0; i < 30 * 30 && !esc; i++) pol2.update(1 / 30, far, []);
  check(esc && pol2.heat === 0, `escaping out of sight resets the heat (${esc ? 'escaped' : 'not escaped'}, heat ${pol2.heat.toFixed(2)})`);
  // heat rises on offences, decays when calm
  const h = new PoliceSim(g, lay.colliders, { patrols: 0 }); h.addHeat(0.25, 'bumped a vehicle'); const h1 = h.heat;
  for (let i = 0; i < 60; i++) h.addHeat(0.15 / 30, 'driving on the wrong side');
  const h2 = h.heat;
  h.spawnT = 1e9; // nobody comes: calm driving out of sight
  for (let i = 0; i < 30 * 20; i++) h.update(1 / 30, { ...far, speed: 8 }, []);
  check(h1 > 0 && h2 > h1 && h.heat < h2, `heat rises on a bump (${h1.toFixed(2)}) and wrong-side driving (${h2.toFixed(2)}), decays when calm (${h.heat.toFixed(2)})`);
  // witnesses: an offence only counts when a havaldar sees it
  const offend = (P, x, z, secs = 3) => { const me = { x, z, h: 0, speed: 8, circles: [] }; for (let i = 0; i < 30 * secs; i++) { P.report('driving on the wrong side', 0.15 / 30, x, z); P.update(1 / 30, me, []); } };
  const faceTo = (ux, uz, x, z) => Math.atan2(-(x - ux), -(z - uz)); // yaw of a unit at (ux, uz) looking at (x, z)
  { const P = new PoliceSim(g, lay.colliders, { patrols: 0 }); offend(P, s.x, s.z);
    check(P.heat === 0 && P.sus === 0, `wrong-side driving with no havaldar around: no heat (${P.heat}), no suspicion`); }
  const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading), ux = s.x + fx * 15, uz = s.z + fz * 15; // 15 m up the clear spawn street
  { const P = new PoliceSim(g, lay.colliders, { patrols: 0 }); const u = P.placeUnit(ux, uz, faceTo(ux, uz, s.x, s.z));
    const seen = P.sees(u, s.x, s.z); offend(P, s.x, s.z);
    check(seen && P.heat > 0 && u.mode === 'chase', `a havaldar 15 m away looking at you sees it: suspicion, then heat ${P.heat.toFixed(2)} and he gives chase`); }
  { const P = new PoliceSim(g, lay.colliders, { patrols: 0 }); const u = P.placeUnit(ux, uz, faceTo(ux, uz, s.x, s.z) + Math.PI); offend(P, s.x, s.z);
    check(P.heat === 0 && u.mode === 'patrol', `the same havaldar facing away sees nothing (heat ${P.heat})`); }
  { // a wall in between blocks the view
    let pair = null;
    for (let k = 0; k < 4000 && !pair; k++) {
      const a = (k * 2.39996) % (Math.PI * 2), r = 20 + (k % 40) * 5;
      const bx = s.x + Math.cos(a) * r, bz = s.z + Math.sin(a) * r, cx = bx + Math.cos(a + 1) * 22, cz = bz + Math.sin(a + 1) * 22;
      if (lay.colliders.blocked(bx, bz, 0.6) || lay.colliders.blocked(cx, cz, 0.6)) continue;
      const P = new PoliceSim(g, lay.colliders, { patrols: 0 });
      if (!P.los(cx, cz, bx, bz)) pair = { bx, bz, cx, cz };
    }
    const P = new PoliceSim(g, lay.colliders, { patrols: 0 }); const u = pair && P.placeUnit(pair.cx, pair.cz, faceTo(pair.cx, pair.cz, pair.bx, pair.bz));
    if (pair) offend(P, pair.bx, pair.bz);
    check(pair && P.heat === 0 && u.mode === 'patrol', `a building between you and the havaldar blocks his view (heat ${pair ? P.heat : 'n/a'})`); }
  { // patrols are always around, on the roads, before any offence
    const P = new PoliceSim(g, lay.colliders, { patrols: 4 }); const me = { x: s.x, z: s.z, h: 0, speed: 0, circles: [] };
    for (let i = 0; i < 30 * 12; i++) P.update(1 / 30, me, []);
    const pats = P.units.filter((u) => u.active && u.mode === 'patrol');
    const onRoads = pats.every((u) => { const r = map.roadGrid.nearest(u.x, u.z, 30); return r && r.dist <= r.hw + 1.5; });
    check(pats.length === 4 && onRoads && P.heat === 0, `patrol havaldars ride around (${pats.length} of 4, on roads: ${onRoads}) with no heat`); }
}

// 6b. Punch (slapstick, pure sims): a person in front of the player on foot is knocked back
// without entering a collider or a vehicle, lies down, gets up, runs away from the player and
// then stands again; nobody is ever overlapped by a vehicle; two runs with one seed agree.
if (file === 'golai.json') {
  const { buildRoadGraph } = await import('../game/js/roadgraph.js');
  const { TrafficSim } = await import('../game/js/traffic-sim.js');
  const { PedSim, buildHotspots, PED_R, REACT0 } = await import('../game/js/peds-sim.js');
  const g = buildRoadGraph(map);
  const run = (wallTest, carBehind = false) => {
    const tr = new TrafficSim(g, lay.colliders, { max: 40, target: 40, despawnR: 500 });
    const ps = new PedSim(g, lay.colliders, map, buildHotspots(lay), { max: 70, target: 70 });
    // the player on foot on the spawn street, facing along it; a parked car right beside the victim
    const h = s.heading, fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    let wx = s.x, wz = s.z;
    if (wallTest) { // a spot 0.9 m in front of a wall: the knock-back must stop at it
      for (let k = 0; k < 200 && !wallTest.found; k++) {
        const a = k * 2.399, d = 6 + k * 0.6, px = s.x + Math.cos(a) * d, pz = s.z + Math.sin(a) * d;
        for (let j = 0; j < 16; j++) { const b = j * Math.PI / 8, ux = Math.cos(b), uz = Math.sin(b);
          if (!lay.colliders.blocked(px, pz, 0.6) && !lay.colliders.blocked(px - ux * 1.2, pz - uz * 1.2, 0.5) && lay.colliders.blocked(px + ux * 1.3, pz + uz * 1.3, 0.05)) { wallTest.found = { px, pz, ux, uz }; break; } }
      }
      const f = wallTest.found; wx = f.px - f.ux * 1.0; wz = f.pz - f.uz * 1.0;
    }
    const player = { x: wx, z: wz, h: wallTest ? Math.atan2(-wallTest.found.ux, -wallTest.found.uz) : h, speed: 0, driving: false };
    player.circles = [{ x: wx, z: wz, r: 0.4 }];
    const victim = ps.peds[69];
    const vx = wallTest ? wallTest.found.px : wx + fx * 1.0, vz = wallTest ? wallTest.found.pz : wz + fz * 1.0;
    Object.assign(victim, { active: true, kind: 'stand', x: vx, z: vz, yaw: 0, speed: 0, hop: 0, dodgeT: 0, startleT: 0, phase: 0, look: 0, shirt: 0.3, legs: 0.4, skin: 0.5, tall: 1, edge: -1, resumeT: 0 }, REACT0);
    const car = wallTest ? null : carBehind ? { x: vx + fx * 1.9, z: vz + fz * 1.9, r: 0.9 } : { x: vx + rx * 1.6 + fx * 0.6, z: vz + rz * 1.6 + fz * 0.6, r: 0.9 };
    const circles = () => [...(car ? [car] : []), ...tr.obstaclesNear(player.x, player.z, 300, [])];
    const tl = []; let minClear = Infinity, inCollider = 0, maxKb = 0, torsoIn = 0;
    const sim = (sec) => { for (let i = 0; i < sec * 60; i++) {
      tr.update(1 / 60, player, ps.peds); ps.update(1 / 60, player); ps.separate(circles());
      for (const c of circles()) for (const p of ps.peds) if (p.active) minClear = Math.min(minClear, Math.hypot(p.x - c.x, p.z - c.z) - PED_R - c.r);
      if (lay.colliders.blocked(victim.x, victim.z, PED_R)) inCollider++;
      if ((victim.kind === 'down' && victim.downT > 0.3) && lay.colliders.blocked(victim.x + Math.sin(victim.fallYaw) * 0.9, victim.z + Math.cos(victim.fallYaw) * 0.9, 0.2)) torsoIn++;
      tl.push({ k: victim.kind, d: Math.hypot(victim.x - player.x, victim.z - player.z), x: victim.x, z: victim.z });
    } };
    sim(1); // settle; then punch (ps.separate has run, so the knock-back knows the car)
    victim.x = vx; victim.z = vz; victim.kind = 'stand';
    const t = ps.punchTarget(player.x, player.z, player.h, 1.4);
    const d0 = Math.hypot(victim.x - player.x, victim.z - player.z);
    ps.hit(t, player.x, player.z);
    tl.length = 0; sim(12);
    maxKb = Math.max(...tl.filter((q) => q.k === 'down').map((q) => q.d)) - d0;
    const firstOf = (k) => tl.findIndex((q) => q.k === k);
    const order = ['down', 'getup', 'flee', 'stand'].map(firstOf);
    const fleeD = tl.filter((q) => q.k === 'flee'), dFlee = fleeD.length ? fleeD[fleeD.length - 1].d : 0;
    return { torsoIn, fallYaw: victim.fallYaw, target: t === victim, order, maxKb, dFlee, minClear, inCollider, end: victim.kind, hash: tl.reduce((a, q) => (Math.imul(a, 31) + Math.round(q.x * 1000) + Math.round(q.z * 1000) * 7) | 0, 0), samples: tl.length };
  };
  const a = run(null), b = run(null);
  check(a.target && a.order[0] === 0 && a.order[0] < a.order[1] && a.order[1] < a.order[2] && a.order[2] < a.order[3] && a.end === 'stand',
    `punch: the person in front is hit -> down (${(a.order[1] / 60).toFixed(2)} s) -> gets up -> flees (${((a.order[3] - a.order[2]) / 60).toFixed(1)} s) -> stands again`);
  check(a.maxKb > 0.6 && a.maxKb < 1.3 && a.dFlee > 15, `punch: knocked back ${a.maxKb.toFixed(2)} m, ran ${a.dFlee.toFixed(1)} m away from the player`);
  check(a.minClear >= -0.001 && a.inCollider === 0, `punch: never inside a collider (${a.inCollider} samples) or overlapped by a vehicle (min clearance ${a.minClear.toFixed(3)} m, a parked car beside him)`);
  const c = run(null, true);
  check(c.minClear >= -0.001 && c.maxKb < 0.7 && c.order[0] === 0, `punch towards a parked car 0.7 m behind him: the knock-back stops short of it (${c.maxKb.toFixed(2)} m, min clearance ${c.minClear.toFixed(3)} m)`);
  const w = run({}), w2 = run({});
  check(w.inCollider === 0 && w.torsoIn === 0 && a.torsoIn === 0 && w.maxKb < 0.9 && w.order[0] === 0, `punch towards a wall 0.9 m behind him: the knock-back stops at it (${w.maxKb.toFixed(2)} m, ${w.inCollider} samples inside) and he falls to a free side, not into the wall (lying torso in a wall: ${w.torsoIn} samples)`);
  check(a.hash === b.hash && a.samples === b.samples && w.hash === w2.hash, `punch: two runs with the same seed are identical (${a.hash} == ${b.hash})`);
}

// 8. Fares (pure fares.js), on both maps: destinations, fare formula, state machine, wallet.
{
  const F = await import('../game/js/fares.js');
  const { buildRoadGraph } = await import('../game/js/roadgraph.js');
  const { roadAt } = await import('../game/js/mapdata.js');
  const { rng } = await import('../game/js/geom.js');
  const gr = buildRoadGraph(map), blocked = (x, z, r) => lay.colliders.blocked(x, z, r);
  let t = performance.now();
  const dests = F.buildDestinations(map, lay.landmarks, gr, blocked);
  const tBuild = performance.now() - t;
  const lmNames = new Set(lay.landmarks.map((l) => l.name)), roadNames = new Set(map.roads.map((r) => r.name).filter(Boolean));
  const badDrop = dests.filter((d) => blocked(d.x, d.z, 1.5) || !(roadAt(map, d.x, d.z, 10) || {}).onRoad);
  check(dests.length >= 10 && dests.every((d) => lmNames.has(d.name) || roadNames.has(d.name)) && badDrop.length === 0,
    `fares: ${dests.length} destinations (${dests.filter((d) => d.kind === 'place').length} places, built in ${tBuild.toFixed(0)} ms), every name from the map, every drop point on a road and clear of colliders (${badDrop.length} bad)`);
  // pickups at 40 spread-out points on the drivable graph
  const R0 = rng(99), picks = [];
  let tRoute = 0, nRoute = 0, badPick = 0, far = 0, none = 0;
  for (let k = 0; k < 40; k++) {
    const e = gr.edges[Math.floor(R0() * gr.edges.length)], p = e.pts, j = 2 * Math.floor(R0() * (p.length / 2));
    const x = p[j], z = p[j + 1];
    if (Math.hypot(x - s.x, z - s.z) > 900) { k--; continue; } // around town, where people are
    t = performance.now(); const route = F.routeFrom(gr, x, z, 4000); tRoute += performance.now() - t; nRoute++;
    const d = F.chooseDestination(dests, x, z, route, R0);
    if (!d) { none++; continue; }
    const src = dests.find((q) => q.name === d.name);
    if (d.dist < F.TRIP.minDist || Math.hypot(d.x - x, d.z - z) < F.TRIP.hereR || blocked(d.x, d.z, 1.5) || !(lmNames.has(d.name) || roadNames.has(d.name)) || !src) badPick++;
    if (d.dist > F.TRIP.maxDist) far++;
    picks.push(d.name);
  }
  check(badPick === 0 && none <= 2, `fares: 40 pickups -> destination always a real map name, >= ${F.TRIP.minDist} m by road, not where you are, drop point clear (${badPick} bad, ${none} with none, ${far} beyond ${F.TRIP.maxDist} m; ${new Set(picks).size} different places; routing ${(tRoute / nRoute).toFixed(1)} ms per pickup)`);
  // routing respects one-way streets: there and back can differ, never shorter than straight
  {
    const a = gr.edges[3], b = gr.edges[Math.floor(gr.edges.length / 2)];
    const ab = F.routeFrom(gr, a.pts[0], a.pts[1]).at(b.pts[0], b.pts[1]), ba = F.routeTo(gr, a.pts[0], a.pts[1]).at(b.pts[0], b.pts[1]);
    const straight = Math.hypot(a.pts[0] - b.pts[0], a.pts[1] - b.pts[1]);
    check(ab >= straight - 1 && ba >= straight - 1 && Number.isFinite(ab), `fares: road distance ${ab.toFixed(0)} m there / ${ba.toFixed(0)} m back >= straight line ${straight.toFixed(0)} m`);
  }
  if (file === 'golai.json') {
    // fare formula: base + per 100 m, tip at par / half way / 2x par, bump penalty floored at the base
    const d = 420, par = F.parTime(d), ride = 20 + 12 * 4.2;
    const a = F.fareFor(d, par), b = F.fareFor(d, par * 1.5), c = F.fareFor(d, par * 2), e = F.fareFor(d, par * 3, 2), z = F.fareFor(d, par * 2, 100);
    check(Math.abs(par - (420 / 7 + 15)) < 1e-9 && a.total === Math.round(ride * 1.3) && b.total === Math.round(ride * 1.15) && c.total === Math.round(ride) && e.total === Math.round(ride - 10) && z.total === 20 && F.fareFor(0, 0).total === 26,
      `fares: 420 m -> ₹${c.total} ride, ₹${a.total} at par (${par.toFixed(0)} s, +30%), ₹${b.total} at 1.5x par, ₹${c.total} at 2x par; 2 bumps -₹10 (₹${e.total}); 100 bumps floored at the ₹20 base (₹${z.total})`);
    // the state machine, scripted: hail -> pickup -> drop (paid), hail -> pickup -> lost, not eligible -> no hailers
    const script = (seed) => {
      const G = new F.FareGame({ dests, graph: gr, rng: rng(seed) }), log = [];
      const people = [{ id: 1, x: s.x + 30, z: s.z }, { id: 2, x: s.x + 31, z: s.z + 2 }, { id: 3, x: s.x - 60, z: s.z }, { id: 4, x: s.x + 8, z: s.z }, { id: 5, x: s.x, z: s.z + 70 }, { id: 6, x: s.x + 400, z: s.z }];
      const run = (sec, w) => { const out = []; for (let i = 0; i < sec * 10; i++) out.push(...G.update(0.1, w)); return out; };
      const onFoot = run(2, { eligible: false, x: s.x, z: s.z, speed: 0, candidates: people });
      log.push(['foot', onFoot.length, G.state, G.hailers.length]);
      const h = run(1, { eligible: true, x: s.x, z: s.z, speed: 5, candidates: people });
      log.push(['hail', G.state, G.hailers.map((q) => q.id).join(',')]);
      const p = G.hailers[0], fast = run(0.5, { eligible: true, x: p.x + 1, z: p.z, speed: 3, candidates: people });
      log.push(['rolling past', G.state]);
      const pk = run(0.2, { eligible: true, x: p.x + 2, z: p.z, speed: 0.5, candidates: people });
      const T = G.trip; log.push(['pickup', G.state, pk.filter((e) => e.type === 'pickup').length, T && T.dest.name, T && Math.round(T.dist)]);
      run(30, { eligible: true, x: T.dest.x + 40, z: T.dest.z, speed: 5, candidates: [] }); G.bump(1);
      const dr = run(0.2, { eligible: true, x: T.dest.x + 6, z: T.dest.z, speed: 0.3, candidates: [] });
      const drop = dr.find((e) => e.type === 'drop'); log.push(['drop', G.state, drop && drop.fare.total, drop && F.fareFor(T.dist, drop.trip.t, 1).total]);
      const cool = run(2, { eligible: true, x: s.x, z: s.z, speed: 0, candidates: people }); log.push(['cooldown', G.state, cool.length]);
      run(3, { eligible: true, x: s.x, z: s.z, speed: 0, candidates: people });
      const q = G.hailers[0]; run(0.2, { eligible: true, x: q.x, z: q.z + 1, speed: 0, candidates: people });
      const lost = G.lose('door'); log.push(['lost', !!lost, G.state, G.trip === null, G.lose('again') === null]);
      // a hailer who stops being a candidate (knocked down, walked off) stops hailing; far away too
      run(5, { eligible: true, x: s.x, z: s.z, speed: 5, candidates: people });
      const before = G.hailers.length, ev = run(0.6, { eligible: true, x: s.x, z: s.z, speed: 5, candidates: people.filter((c) => c.id !== G.hailers[0].id) });
      const farEv = run(0.6, { eligible: true, x: s.x + 2000, z: s.z, speed: 5, candidates: people });
      log.push(['drop out', before, ev.some((e) => e.type === 'unhail'), farEv.filter((e) => e.type === 'unhail').length, G.hailers.length]);
      return { log, h };
    };
    const A = script(7), B = script(7), L = Object.fromEntries(A.log.map((r) => [r[0], r.slice(1)]));
    console.log('   fares script:', JSON.stringify(A.log));
    check(L.foot[0] === 0 && L.foot[2] === 0, 'fares: no hailers while not eligible (on foot / bike / car / caught)');
    check(L.hail[0] === 'hailing' && L.hail[1].split(',').length === 3 && !L.hail[1].split(',').includes('4') && !L.hail[1].split(',').includes('6') && !(L.hail[1].includes('1') && L.hail[1].includes('2')),
      `fares: hailers = the 3 nearest people 15-150 m away, 10+ m apart (${L.hail[1]}; not #4 at 8 m, #6 at 400 m, nor #1 and #2 together)`);
    check(L['rolling past'][0] === 'hailing' && L.pickup[0] === 'carrying' && L.pickup[1] === 1 && dests.some((d) => d.name === L.pickup[2]) && L.pickup[3] >= 150,
      `fares: rolling past at 3 m/s picks nobody; nearly stopped beside a hailer -> carrying, to "${L.pickup[2]}" (${L.pickup[3]} m)`);
    check(L.drop[0] === 'dropped' && L.drop[1] > 0 && L.drop[1] === L.drop[2], `fares: nearly stopped at the drop point -> paid ₹${L.drop[1]} (= fareFor(distance, time, 1 bump))`);
    check(L.cooldown[0] === 'dropped' && L.cooldown[1] === 0, 'fares: nobody hails for a few seconds after a drop');
    check(L.lost[0] && L.lost[1] === 'dropped' && L.lost[2] && L.lost[3], 'fares: getting out with a passenger loses the fare (no payment), only once');
    check(L['drop out'][1] && L['drop out'][2] >= 1 && L['drop out'][3] === 0, `fares: a hailer who is no longer a candidate stops; driving far away clears them all`);
    check(JSON.stringify(A.log) === JSON.stringify(B.log), 'fares: the same seed and inputs give the same trips (deterministic)');
    // wallet: missing / corrupt / wrong-version storage, earning past targets, challans floored at ₹0
    const mem = (v) => { const m = new Map(v === undefined ? [] : [[F.WALLET_KEY, v]]); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, x) => m.set(k, x), m }; };
    const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    const w0 = new F.Wallet(mem()), w1 = new F.Wallet(mem('{oops')), w2 = new F.Wallet(mem(JSON.stringify({ v: 9, rupees: 50 }))), w3 = new F.Wallet(thrower), w4 = new F.Wallet(null);
    const w5 = new F.Wallet(mem(JSON.stringify({ v: 1, rupees: -5, trips: 'x', target: 3 })));
    check([w0, w1, w2, w3, w4, w5].every((w) => w.rupees === 0 && w.trips === 0 && w.target === 500), 'fares: wallet starts at ₹0, target ₹500 with missing, corrupt, other-version, blocked or bad storage');
    const st = mem(), w = new F.Wallet(st);
    const r1 = w.earn(480), r2 = w.earn(48), paid = w.fine(200), paid2 = new F.Wallet(st).fine(1000);
    const back = new F.Wallet(st);
    check(r1.length === 0 && r2.join() === '500' && w.target === 1000 && paid === 200 && paid2 === 328 && back.rupees === 0 && back.trips === 2 && back.target === 1000 && JSON.parse(st.m.get(F.WALLET_KEY)).v === 1,
      `fares: wallet ₹480 + ₹48 crosses the ₹500 target (next ₹${w.target}); challans paid from it, floored at ₹0 (₹${paid}, then ₹${paid2} of ₹1000); persisted under ${F.WALLET_KEY}`);
    check(F.nextTarget(500) === 1000 && F.nextTarget(1000) === 2000, 'fares: targets ₹500 -> ₹1000 -> ₹2000');
    // the passenger who gets out (peds-sim.spawnPassenger): no random draws, every slot field reset, clear of walls, walks off
    {
      const { PedSim, buildHotspots, REACT0 } = await import('../game/js/peds-sim.js');
      const mk = () => new PedSim(gr, lay.colliders, map, buildHotspots(lay), { max: 30, target: 30 });
      const A1 = mk(), B1 = mk(), pl = { x: s.x, z: s.z, h: 0, speed: 0, driving: true, circles: [] };
      for (let i = 0; i < 30; i++) { A1.update(0.1, pl); B1.update(0.1, pl); }
      const slot = A1.peds.find((q) => q.active); Object.assign(slot, { kind: 'down', downT: 0.5, punches: 2, hail: true, chaseT: 3 }); slot.active = false; // a used slot
      const look = { shirt: 0.71, legs: 0.2, skin: 0.4, tall: 1.03 };
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading), lx = -Math.cos(s.heading), lz = Math.sin(s.heading);
      const P = A1.spawnPassenger(s.x + lx * 1.55 - fx, s.z + lz * 1.55 - fz, 0, look);
      const sameRng = A1.R() === B1.R() && A1.R() === B1.R();
      const fresh = P && Object.keys(REACT0).every((k) => k === 'nohail' || k === 'walkOn' || P[k] === REACT0[k]) && P.nohail && P.chaseT === 0 && P.shirt === 0.71 && P.legs === 0.2 && P.skin === 0.4 && P.tall === 1.03;
      let walked = false, inWall = 0;
      for (let i = 0; i < 200; i++) { A1.update(0.05, pl); if (P.kind === 'walk') walked = true; if (lay.colliders.blocked(P.x, P.z, 0.3)) inWall++; }
      check(P && sameRng && fresh && walked && inWall === 0, `fares: the passenger steps out with his look (no random draws: ${sameRng}, slot reset: ${!!fresh}), walks to the road edge and on (${walked}), never inside a wall (${inWall})`);
    }
  }
}

// 7. Density near the centre vs outskirts.
const near = lay.lots.filter((b) => Math.hypot(b.cx - g.x, b.cz - g.z) < 500).length;
const far = lay.lots.filter((b) => Math.hypot(b.cx - g.x, b.cz - g.z) > 2500).length;
console.log(`lots within 500 m of Golai: ${near}; beyond 2.5 km: ${far}`);
for (const l of lay.landmarks) console.log(`  landmark ${l.name.padEnd(30)} ${l.kind.padEnd(11)} ${l.box ? 'placeholder box ' + (l.box.hu * 2).toFixed(0) + 'x' + (l.box.hv * 2).toFixed(0) : l.building !== undefined ? 'OSM building #' + l.building : l.marker ? 'marker only' : ''}`);
}
process.exit(fails ? 1 : 0);
