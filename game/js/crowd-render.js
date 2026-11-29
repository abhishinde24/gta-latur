// Instanced rendering of traffic and pedestrians (pooled, one draw call per
// vehicle type and per body part).
import * as THREE from 'three';
import { VEHICLE_GEOMETRY, policeBikeGeometry, jeepGeometry } from './models.js';
import { personGeometries, pedMaterial, addSlots, setSlots, slotsDirty, lookOf, lookLinear, BODY_KINDS, HIP, SH, ARM_L, LEG_X } from './people.js';
import { TYPE_NAMES } from './traffic-sim.js';
import { GETUP_T } from './peds-sim.js';
const FLAT_Y = 0.18; // a lying body is lifted this much so its back rests on the road, not through it
import { ORDER } from './world.js';

const CAR_TINTS = [0xf2f2f2, 0xc9ccd1, 0x9a1f24, 0x1f4e8c, 0x2a2a2a, 0xe8d8b0, 0x5e7d4a, 0xd96b2b];
const BIKE_TINTS = [0x1f4e8c, 0xc0262d, 0x2a2a2a, 0xe8e8e8, 0x3f7f5f, 0xf0a020];
const TRACTOR_TINTS = [0xc0262d, 0x2d5fa8, 0x2f7d3a];

export class CrowdRenderer {
  constructor(scene, maxVehicles, maxPeds) {
    this.meshes = {};
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    // two-wheelers and tractors carry a baked-in rider: their instance tint only
    // colours the pure-white (body panel) vertices, so the rider keeps his own
    // colours instead of turning all blue / red (same draw calls, one more program)
    const riderMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    riderMat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <color_vertex>', THREE.ShaderChunk.color_vertex.replace('vColor.rgb *= instanceColor.rgb;', 'if (min(color.r, min(color.g, color.b)) > 0.999) vColor.rgb *= instanceColor.rgb;'));
    };
    riderMat.customProgramCacheKey = () => 'veh-white-tint';
    for (const t of TYPE_NAMES) {
      const m = new THREE.InstancedMesh(VEHICLE_GEOMETRY[t](), t === 'bike' || t === 'bike2' || t === 'tractor' ? riderMat : mat, maxVehicles);
      m.count = 0; m.frustumCulled = false; m.renderOrder = ORDER.solid;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.name = 'traffic-' + t;
      scene.add(m); this.meshes[t] = m;
    }
    // pedestrians (people.js): 7 draw calls in all. Three body meshes (head,
    // hair and clothes merged; optional parts per look), arms and legs (two
    // instances per person), cloth bags and a blob shadow. Colours come from
    // per-instance slots in their own material (vehicles untouched).
    const G = personGeometries(), pm = pedMaterial();
    const pedMesh = (geo, k, mat = pm, n = maxPeds) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.count = 0; m.frustumCulled = false; m.renderOrder = ORDER.solid; m.name = 'ped-' + k;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m;
    };
    this.ped = {};
    for (const k of BODY_KINDS) this.ped[k] = pedMesh(addSlots(G.bodies[k].clone(), maxPeds), k);
    this.ped.arms = pedMesh(addSlots(G.arm.clone(), maxPeds * 2), 'arms', pm, maxPeds * 2); // left and right
    this.ped.legs = pedMesh(addSlots(G.leg.clone(), maxPeds * 2), 'legs', pm, maxPeds * 2);
    this.ped.bag = pedMesh(addSlots(G.bag.clone(), maxPeds), 'bag');
    this.ped.shadow = pedMesh(new THREE.CircleGeometry(0.3, 10).rotateX(-Math.PI / 2), 'shadow', new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false }));
    this.ped.shadow.renderOrder = 15; // like the rickshaw's blob
    this.looks = []; // per pool slot: { s, l, k (the sim values it came from), look, lin, bag }; derived only, never fed back to the sim
    // night: headlights, tail lights and a headlight cone on the road (night only)
    const lightQuad = new THREE.PlaneGeometry(0.22, 0.12);
    this.headL = new THREE.InstancedMesh(lightQuad, new THREE.MeshBasicMaterial({ color: 0xfff6d8 }), maxVehicles * 2);
    this.tailL = new THREE.InstancedMesh(lightQuad, new THREE.MeshBasicMaterial({ color: 0xff2a1a }), maxVehicles * 2);
    const coneG = new THREE.PlaneGeometry(4.5, 9); coneG.rotateX(-Math.PI / 2); coneG.translate(0, 0.11, -5.5);
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const cx = cv.getContext('2d'); const gr = cx.createRadialGradient(32, 50, 0, 32, 40, 40); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    this.coneMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8, map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.cones = new THREE.InstancedMesh(coneG, this.coneMat, maxVehicles);
    for (const m of [this.headL, this.tailL, this.cones]) { m.count = 0; m.frustumCulled = false; m.renderOrder = ORDER.solid + 6; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
    this.night = 0;
    // police units (pooled) + flashing light-bar lamps
    this.police = { pbike: new THREE.InstancedMesh(policeBikeGeometry(), mat, 9), jeep: new THREE.InstancedMesh(jeepGeometry(), mat, 2) };
    for (const m of Object.values(this.police)) { m.count = 0; m.frustumCulled = false; m.renderOrder = ORDER.solid; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; scene.add(m); }
    this.flash = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.14, 0.2), new THREE.MeshBasicMaterial({ color: 0xffffff }), 22);
    this.flash.count = 0; this.flash.frustumCulled = false; this.flash.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.flash.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(this.flash);
    this.d = new THREE.Object3D(); this.c = new THREE.Color();
    this.limb = new THREE.Matrix4(); this.tmp = new THREE.Matrix4(); this.rz = new THREE.Matrix4();
  }
  update(traffic, peds, viewX, viewZ, viewR) {
    const d = this.d, c = this.c;
    const counts = {}; for (const t of TYPE_NAMES) counts[t] = 0;
    for (const a of traffic.agents) {
      if (!a.active || Math.hypot(a.x - viewX, a.z - viewZ) > viewR) continue;
      const m = this.meshes[a.type], i = counts[a.type]++;
      d.position.set(a.x, 0, a.z); d.rotation.set(0, a.yaw, 0);
      // small bob for two-wheelers
      if (a.type === 'bike' || a.type === 'bike2') d.rotation.z = Math.sin(a.phase + traffic.time * 3) * 0.03;
      d.scale.set(1, 1, 1); d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
      const pal = a.type === 'car' ? CAR_TINTS : (a.type === 'bike' || a.type === 'bike2') ? BIKE_TINTS : a.type === 'tractor' ? TRACTOR_TINTS : [0xffffff];
      m.setColorAt(i, c.setHex(pal[Math.floor(a.tint * pal.length) % pal.length]));
    }
    // vehicle lights at night
    let nh = 0, nt = 0, nq = 0;
    if (this.night > 0.3) for (const a of traffic.agents) {
      if (!a.active || Math.hypot(a.x - viewX, a.z - viewZ) > Math.min(viewR, 300)) continue;
      const T = a.T, fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw), rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
      const two = a.type === 'bike' || a.type === 'bike2' || a.type === 'auto' || a.type === 'autoTarp' ? [0] : [-T.half * 0.7, T.half * 0.7];
      const hy = a.type === 'bus' ? 0.9 : a.type.startsWith('auto') ? 0.98 : 0.75;
      for (const o of two) {
        d.position.set(a.x + fx * (T.len / 2 + 0.03) + rx * o, hy, a.z + fz * (T.len / 2 + 0.03) + rz * o); d.rotation.set(0, a.yaw + Math.PI, 0); d.scale.set(1, 1, 1); d.updateMatrix(); this.headL.setMatrixAt(nh++, d.matrix);
        d.position.set(a.x - fx * (T.len / 2 + 0.03) + rx * o, hy - 0.1, a.z - fz * (T.len / 2 + 0.03) + rz * o); d.rotation.set(0, a.yaw, 0); d.updateMatrix(); this.tailL.setMatrixAt(nt++, d.matrix);
      }
      d.position.set(a.x + fx * (T.len / 2), 0, a.z + fz * (T.len / 2)); d.rotation.set(0, a.yaw, 0); d.updateMatrix(); this.cones.setMatrixAt(nq++, d.matrix);
    }
    this.headL.count = nh; this.tailL.count = nt; this.cones.count = nq;
    for (const m of [this.headL, this.tailL, this.cones]) m.instanceMatrix.needsUpdate = true;
    this.coneMat.opacity = 0.45 * this.night; this.cones.visible = this.headL.visible = this.tailL.visible = this.night > 0.3;
    for (const t of TYPE_NAMES) {
      const m = this.meshes[t]; m.count = counts[t];
      m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    // pedestrians
    const P = this.ped, cnt = {}; for (const k in P) cnt[k] = 0;
    for (const p of peds.peds) {
      if (!p.active || Math.hypot(p.x - viewX, p.z - viewZ) > Math.min(viewR, 240)) continue;
      const L = this._look(p), lk = L.look;
      const lift = p.hop > 0 ? Math.sin((p.hop / 0.45) * Math.PI) * 0.45 : 0;
      const fleeing = p.kind === 'flee';
      const hopY = lift + ((p.kind === 'walk' || p.kind === 'cross' || fleeing) ? Math.abs(Math.sin(p.phase)) * (fleeing ? 0.08 : 0.045) : 0); // walk bob
      const walking = p.kind === 'walk' || p.kind === 'cross' || p.dodgeT > 0 || fleeing;
      let swing = walking ? Math.sin(p.phase) * (fleeing ? 0.8 : 0.6) : Math.sin(p.phase) * 0.04;
      let yaw = (p.kind === 'stand' && (p.startleT > 0 || p.faceT > 0)) ? p.look : p.yaw;
      const sc = p.tall * lk.scale;
      // punched (slapstick): topples backwards over the heels ('down': the fall takes 0.3 s, then a
      // small bounce), lies flat, then 'getup' tips back upright in GETUP_T. fall: 0 upright .. 1 flat
      let fall = 0;
      if (p.kind === 'down') { const t = p.downT / 0.3; fall = t < 1 ? t * t : 1 - 0.06 * Math.max(0, Math.sin(Math.min(1, (p.downT - 0.3) / 0.25) * Math.PI)); }
      else if (p.kind === 'getup') { const t = Math.min(1, p.getT / GETUP_T); fall = 1 - t * t * (3 - 2 * t); }
      if (fall > 0) { yaw = p.fallYaw; swing = 0; } // local +z (his back) towards fallYaw: falls that way
      // blob shadow stays on the ground while the body hops; stretched along a lying body
      const sl = 1 + fall * 2.6, so = fall * 0.8 * p.tall * lk.scale;
      d.position.set(p.x + Math.sin(yaw) * so, 0.03, p.z + Math.cos(yaw) * so); d.rotation.set(0, yaw, 0); d.scale.set(sc * (1 - lift * 0.6), 1, sc * 0.85 * (1 - lift * 0.6) * sl); d.updateMatrix();
      P.shadow.setMatrixAt(cnt.shadow++, d.matrix);
      // pitched about the heels (local +z is behind him); lifted a little so the back rests on the ground
      const runDrop = fleeing ? HIP * (1 - Math.cos(swing)) * 0.85 : 0; // long running strides: the body dips so the feet stay near the road
      d.position.set(p.x, hopY - runDrop + Math.sin(fall * Math.PI / 2) * FLAT_Y, p.z); d.rotation.set(fall * Math.PI / 2 * 0.97, yaw, 0, 'YXZ'); d.scale.setScalar(sc); d.updateMatrix(); d.rotation.order = 'XYZ';
      const base = d.matrix, bm = P[lk.body], bi = cnt[lk.body]++;
      bm.setMatrixAt(bi, base); setSlots(bm.geometry, bi, L.lin, lk.mask);
      const limb = (k, x, y, ang) => {
        this.limb.makeRotationX(ang); this.limb.setPosition(x, y, 0);
        this.tmp.multiplyMatrices(base, this.limb); const m = P[k], i = cnt[k]++; m.setMatrixAt(i, this.tmp); setSlots(m.geometry, i, L.lin);
      };
      if (lk.legs) { const lie = -0.17 * fall; limb('legs', -LEG_X, HIP, swing + lie); limb('legs', LEG_X, HIP, -swing + lie); } // lying: heels rest on the road
      const armUp = fall > 0 ? -2.7 * fall : p.startleT > 0 ? -2.6 : 0; // arms up when startled by the horn; flung over the head when knocked down
      L.noBag ||= p.kind === 'chaser'; // a driver jogging after the player never carries a bag (reset when the slot gets a new person)
      const bag = L.noBag || fall > 0.3 ? 0 : lk.bag; // (dropped out of sight while he is on the ground)
      const aL = armUp || -swing * 0.8 * (bag < 0 ? 0.3 : 1), aR = armUp || swing * 0.8 * (bag > 0 ? 0.3 : 1); // the bag arm swings less
      // fares: someone waving the auto down raises one arm (the arm-up pose, the hand without the bag), tilted out and waving
      const ws = p.hail && p.kind === 'stand' && fall === 0 && !(p.startleT > 0) ? (bag > 0 ? -1 : 1) : 0;
      for (const side of [-1, 1]) {
        if (side !== ws) { limb('arms', side * lk.sx, SH, side < 0 ? aL : aR); continue; }
        this.limb.makeRotationX(-2.6); this.rz.makeRotationZ(-side * 0.3 + Math.sin(peds.time * 9 + p.i) * 0.35); this.limb.premultiply(this.rz); this.limb.setPosition(side * lk.sx, SH, 0);
        this.tmp.multiplyMatrices(base, this.limb); const m = P.arms, i = cnt.arms++; m.setMatrixAt(i, this.tmp); setSlots(m.geometry, i, L.lin);
      }
      if (bag) { // hangs upright from the hand, whatever the arm does
        const a = bag < 0 ? aL : aR;
        this.limb.makeTranslation(bag * (lk.sx + 0.035), SH - ARM_L * Math.cos(a), -ARM_L * Math.sin(a));
        this.tmp.multiplyMatrices(base, this.limb); P.bag.setMatrixAt(cnt.bag, this.tmp); setSlots(P.bag.geometry, cnt.bag, L.bag); cnt.bag++;
      }
    }
    for (const k in P) { const m = P[k]; m.count = cnt[k]; m.instanceMatrix.needsUpdate = true; if (m.geometry.attributes.cA && m.count) slotsDirty(m.geometry); }
  }
  // look of a pooled ped, re-derived when the slot is reused by a new person
  _look(p) {
    let L = this.looks[p.i];
    if (!L || L.s !== p.shirt || L.l !== p.legs || L.k !== p.skin) {
      const look = lookOf(p.shirt, p.legs, p.skin);
      L = this.looks[p.i] = { s: p.shirt, l: p.legs, k: p.skin, look, ...lookLinear(look) };
    }
    return L;
  }
}

// police units: called every frame with the PoliceSim
CrowdRenderer.prototype.updatePolice = function (police) {
  const d = this.d, c = this.c, counts = { pbike: 0, jeep: 0 };
  let nf = 0;
  for (const u of police.units) {
    if (!u.active) continue;
    const m = this.police[u.type]; if (counts[u.type] >= m.instanceMatrix.count) continue;
    d.position.set(u.x, 0, u.z); d.rotation.set(0, u.yaw, u.type === 'pbike' ? Math.sin(u.flash * 2) * 0.03 : 0); d.scale.set(1, 1, 1); d.updateMatrix();
    m.setMatrixAt(counts[u.type]++, d.matrix);
    // flashing red / blue lamps (rear of the bike, light bar of the jeep); patrols ride with them off
    if (u.mode === 'patrol' || nf + 2 > this.flash.instanceMatrix.count) continue;
    const on = Math.floor(u.flash * 4) % 2;
    const fx = -Math.sin(u.yaw), fz = -Math.cos(u.yaw), rx = Math.cos(u.yaw), rz = -Math.sin(u.yaw);
    const y = u.type === 'jeep' ? 2.03 : 1.0, back = u.type === 'jeep' ? -0.2 : 0.9;
    for (const s of [-1, 1]) {
      d.position.set(u.x - fx * back + rx * s * (u.type === 'jeep' ? 0.32 : 0.12), y, u.z - fz * back + rz * s * (u.type === 'jeep' ? 0.32 : 0.12)); d.rotation.set(0, u.yaw, 0); d.updateMatrix();
      this.flash.setMatrixAt(nf, d.matrix); this.flash.setColorAt(nf, c.setHex((s > 0) === !!on ? 0xff2020 : 0x2050ff)); nf++;
    }
  }
  for (const k in this.police) { this.police[k].count = counts[k]; this.police[k].instanceMatrix.needsUpdate = true; }
  this.flash.count = nf; this.flash.instanceMatrix.needsUpdate = true; if (this.flash.instanceColor) this.flash.instanceColor.needsUpdate = true;
};
