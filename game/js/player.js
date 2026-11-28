// The player's character (fictional): light-blue half-sleeve shirt, dark trousers,
// white cap, moustache; built from the pedestrian shapes (people.js) with the colours
// baked in. ONE rigid-skinned mesh (every vertex follows one bone), so the jointed
// body costs a single draw call (+1 in the shadow pass) and a blob shadow.
// Bones: hips, spine, head; thigh / shin / foot and upper arm / forearm(+hand) per side.
// Poses are worked out as root-frame bone orientations and then blended:
//   on foot: a gait driven by walker.phase (stance foot planted: heel strike, flat,
//            toe-off, all rolling about a fixed ground point; legs by two-bone IK),
//            blended with an idle (breathing, weight shift) and stepping on the spot;
//   seated:  per vehicle (hands on the bar / wheel, which follows the steering, feet
//            on the floor or foot-rest, one foot down on a stopped bike), leaning
//            into turns, rocking with acceleration, head turning into the turn;
//   getting in / out: ~0.45 s blend between the standing and seated poses.
// It only READS the render poses (walker / vehicle); it never writes to them.
import * as THREE from 'three';
import { personGeometries, playerLimbGeometries, bake, PLAYER_HEX, PART, PLAYER_LIMB as J, LEG_X, MAN } from './people.js';
import { WALK, cycleLength } from './walker.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
const HIP_Y = 0.86, SPINE_Y = 0.9, NECK_Y = 1.415, SH_Y = 1.3, SX = MAN.sx;
// bone order and parents; bind (standing) joint positions in the model frame
const PARENT = [-1, 0, 1, 0, 0, 3, 4, 5, 6, 1, 1, 9, 10];
const HIPS = 0, SPINE = 1, HEAD = 2, THIGH = [3, 4], SHIN = [5, 6], FOOT = [7, 8], UPPER = [9, 10], FORE = [11, 12];
const BIND = [[0, HIP_Y, 0], [0, SPINE_Y, 0], [0, NECK_Y, 0], [-LEG_X, HIP_Y, 0], [LEG_X, HIP_Y, 0],
  [-LEG_X, HIP_Y - J.thigh, 0], [LEG_X, HIP_Y - J.thigh, 0], [-LEG_X, J.ankle, 0], [LEG_X, J.ankle, 0],
  [-SX, SH_Y, 0], [SX, SH_Y, 0], [-SX, SH_Y - J.upper, 0], [SX, SH_Y - J.upper, 0]];
const NB = PARENT.length;
const RES = [0, 0, 0, 0, 0, 0]; // IK reach shortfall: seated hands L/R, seated feet L/R, standing feet L/R (debug)

// triangles of a people.js geometry (it carries `sel`) kept by keep(centroid y, part)
function subset(geo, keep) {
  const p = geo.attributes.position, sel = geo.attributes.sel, idx = [];
  for (let t = 0; t < p.count; t += 3) if (keep((p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3, Math.floor(sel.getX(t) / 8 + 0.01))) idx.push(t, t + 1, t + 2);
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color', 'sel']) {
    const a = geo.attributes[k], w = a.itemSize, o = new Float32Array(idx.length * w);
    idx.forEach((v, j) => o.set(a.array.subarray(v * w, v * w + w), j * w)); g.setAttribute(k, new THREE.BufferAttribute(o, w));
  }
  return g;
}
// one geometry from [baked piece, bone, offset] with rigid skin weights
function skinnedGeometry(pieces) {
  let n = 0; for (const [g] of pieces) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  let o = 0;
  for (const [g, bone, off] of pieces) {
    const c = g.attributes.position.count, p = g.attributes.position.array;
    for (let i = 0; i < c; i++) { pos[(o + i) * 3] = p[i * 3] + off[0]; pos[(o + i) * 3 + 1] = p[i * 3 + 1] + off[1]; pos[(o + i) * 3 + 2] = p[i * 3 + 2] + off[2]; si[(o + i) * 4] = bone; sw[(o + i) * 4] = 1; }
    nrm.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3)); out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  out.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); out.computeBoundingSphere();
  return out;
}

// ---- seats, in the vehicle frame (faces -z; y up from the ground). hip: hip-joint
// height at (x, z); feet: ankle [half spread, y, z]; bar: grips turn with the steering
// about a vertical axis through c; wheel: steering wheel (centre, radius, tilt back, turns per steer rad)
const SEATS = {
  own: { x: 0, z: -0.13, hip: 1.18, lean: 0.14, bar: { c: [0, 1.3, -0.48], hw: 0.3 }, feet: [0.15, 0.56, -0.5] },
  auto: { x: 0, z: -0.2, hip: 1.0, lean: 0.16, bar: { c: [0, 1.22, -0.66], hw: 0.25 }, feet: [0.16, 0.56, -0.7] },
  bike: { x: 0, z: 0.0, hip: 0.92, lean: 0.52, bar: { c: [0, 1.05, -0.62], hw: 0.27 }, feet: [0.19, 0.35, -0.16], bike: true },
  car: { x: 0.38, z: 0.3, hip: 0.62, lean: -0.1, wheel: { c: [0.38, 0.98, -0.12], r: 0.17, tilt: 0.45, k: 3 }, feet: [0.13, 0.4, -0.42] },
  bus: { x: 0.78, z: -4.2, hip: 1.35, lean: -0.04, wheel: { c: [0.78, 1.72, -4.66], r: 0.24, tilt: 0.9, k: 2.5 }, feet: [0.14, 0.95, -4.85] },
  tractor: { x: 0, z: 0.8, hip: 1.57, lean: 0.33, bar: { c: [0, 1.6, 0.3], hw: 0.2 }, feet: [0.22, 1.05, 0.33] },
};
SEATS.bike2 = SEATS.bike; SEATS.autoTarp = SEATS.auto;
export const seatOf = (veh) => SEATS[veh.own ? 'own' : veh.type] || SEATS.auto;

// ---- small maths ----
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const frac = (x) => x - Math.floor(x);
const JAB = { T: 0.35, cool: 0.5 }; // jab length and cooldown (s)
export const JAB_T = JAB.T;
const TURN_STEP = 0.9; // rad of turning per stepping cycle (two little steps) when turning on the spot
const YUP = new V3(0, 1, 0), DOWN = new V3(0, -1, 0), EU = new THREE.Euler(), tq = new Q(), tv = new V3(), tw = new V3(), tu = new V3(), ts = new V3();
const qE = (q, x, y, z, order = 'YXZ') => q.setFromEuler(EU.set(x, y, z, order));
// knee / elbow of a two-bone limb from s to t, bent towards `hint` (target clamped to reach)
function joint(s, t, l1, l2, hint, out) {
  const d = tv.subVectors(t, s), D = clamp(d.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.9995); d.normalize();
  const x = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = tw.copy(hint).addScaledVector(d, -hint.dot(d)).normalize();
  return out.copy(s).addScaledVector(d, x).addScaledVector(p, h);
}
function newPose() { return { hp: new V3(0, HIP_Y, 0), q: Array.from({ length: NB }, () => new Q()) }; }
function blendPose(a, b, t, out) { out.hp.lerpVectors(a.hp, b.hp, t); for (let i = 0; i < NB; i++) out.q[i].slerpQuaternions(a.q[i], b.q[i], t); return out; }
// root-frame position of a point fixed to bone i (from its joint) in pose P
const hipJoint = (P, s, out) => out.set(s * LEG_X, 0, 0).applyQuaternion(P.q[HIPS]).add(P.hp);
const shoulder = (P, s, out) => { out.set(0, SPINE_Y - HIP_Y, 0).applyQuaternion(P.q[HIPS]).add(P.hp); return out.add(ts.set(s * SX, SH_Y - SPINE_Y, 0).applyQuaternion(P.q[SPINE])); };
// leg by IK: ankle target A, foot orientation fq (root frame)
const K = new V3(), HJ = new V3(), LH = new V3();
function legIK(P, side, A, fq, hint) {
  const s = side ? 1 : -1; hipJoint(P, s, HJ); joint(HJ, A, J.thigh, J.shin, hint, K);
  P.q[THIGH[side]].setFromUnitVectors(DOWN, tv.subVectors(K, HJ).normalize());
  P.q[SHIN[side]].setFromUnitVectors(DOWN, tv.subVectors(A, K).normalize());
  P.q[FOOT[side]].copy(fq);
  return Math.max(0, HJ.distanceTo(A) - (J.thigh + J.shin) * 0.9995); // reach shortfall (m)
}
function armIK(P, side, H, hint) {
  const s = side ? 1 : -1; shoulder(P, s, HJ); joint(HJ, H, J.upper, J.fore, hint, K);
  P.q[UPPER[side]].setFromUnitVectors(DOWN, tv.subVectors(K, HJ).normalize());
  P.q[FORE[side]].setFromUnitVectors(DOWN, tv.subVectors(H, K).normalize());
  return Math.max(0, HJ.distanceTo(H) - (J.upper + J.fore) * 0.9995);
}
function armSwing(P, side, swing, abd, elbow) {
  const s = side ? 1 : -1;
  P.q[UPPER[side]].copy(P.q[SPINE]).multiply(qE(tq, swing, 0, s * abd, 'XYZ'));
  P.q[FORE[side]].copy(P.q[UPPER[side]]).multiply(qE(tq, elbow, 0, -s * 0.15, 'XYZ')); // hands turn in a little
}

// ---- gait: stance foot rolls heel -> flat -> ball about points fixed on the ground ----
const A0 = new V3(), A1 = new V3();
// pitch > 0: toes up. ankle in the root frame for a planted foot whose flat ankle is at z = Z.
// heel rocker about the heel (0.05 behind the ankle), toe-off about the toe tip (TOE ahead)
const TOE = 0.165;
function stanceAnkle(t, x, Z, G, out) {
  if (t < G.t1) { const p = G.pS * (1 - t / G.t1) ** 2, c = Math.cos(p), sn = Math.sin(p); out.set(x, J.ankle * c + 0.05 * sn, Z + 0.05 + J.ankle * sn - 0.05 * c); return p; }
  if (t > G.t2) { const e = (t - G.t2) / (1 - G.t2), p = -G.pO * e * e * (3 - 2 * e), c = Math.cos(p), sn = Math.sin(p); out.set(x, J.ankle * c - TOE * sn, Z - TOE + J.ankle * sn + TOE * c); return p; }
  out.set(x, J.ankle, Z); return 0;
}
// gait parameters, walk (k = 0) to run (k = 1)
function gaitParams(k, s) {
  const C = cycleLength(s), beta = mix(0.6, 0.32, k);
  return { C, beta, travel: beta * C, zOff: mix(0.03, 0.12, k), t1: 0.14, t2: mix(0.58, 0.45, k), pS: mix(0.25, 0.06, k), pO: mix(0.6, 0.85, k),
    lift: mix(0.075, 0.36, k), fx: mix(0.1, 0.075, k), h0: mix(0.852, 0.8, k), bounce: mix(0, 0.035, k), sway: mix(0.022, 0.008, k),
    pyaw: mix(0.06, 0.1, k), twist: mix(0.07, 0.16, k), lean: mix(0.05, 0.2, k), arm: mix(0.32, 0.75, k), abd: mix(0.07, 0.14, k), elbow: mix(0.35, 1.4, k) };
}
// foot target of one leg at gait fraction u (0 = heel strike) -> out, returns pitch
function gaitFoot(u, side, G, out) {
  const x = (side ? 1 : -1) * G.fx, Z0 = -G.travel / 2 + G.zOff;
  if (u < G.beta) { const Z = Z0 + (u / G.beta) * G.travel; out.st = true; out.fz = Z; return stanceAnkle(u / G.beta, x, Z, G, out); } // st: on the ground, fz: its flat-ankle z
  out.st = false;
  const tau = (u - G.beta) / (1 - G.beta);
  const pOff = stanceAnkle(1, x, Z0 + G.travel, G, A0), pOn = stanceAnkle(0, x, Z0, G, A1);
  const m = (1 - G.beta) * G.C, t2 = tau * tau, t3 = t2 * tau; // Hermite: the foot is still on the ground at lift-off and touch-down
  const z = (2 * t3 - 3 * t2 + 1) * A0.z + (t3 - 2 * t2 + tau) * m + (-2 * t3 + 3 * t2) * A1.z + (t3 - t2) * m;
  out.set(x, mix(A0.y, A1.y, tau) + G.lift * Math.sin(Math.PI * tau ** 0.75), z);
  return mix(pOff, pOn, smooth(0, 0.75, tau)) - (0.25 * G.lift) * Math.sin(Math.PI * tau); // toes hang a little mid-swing
}

export function buildPlayer() {
  const root = new THREE.Group(); root.name = 'player';
  const G = personGeometries(), Lg = playerLimbGeometries(), H = PLAYER_HEX, mask = PART.seat | PART.collar | PART.moustache;
  const man = G.bodies.man, isHead = (y, part) => y > NECK_Y - 0.005 && part !== 6;
  const pieces = [
    [bake(subset(man, (y, p) => y < SPINE_Y - 0.005 && !isHead(y, p)), H, mask), HIPS, [0, 0, 0]], // trouser seat
    [bake(subset(man, (y, p) => y >= SPINE_Y - 0.005 && !isHead(y, p)), H, mask), SPINE, [0, 0, 0]], // shirt, collar, shoulders
    [bake(subset(man, isHead), H, mask), HEAD, [0, 0, 0]], [bake(G.cap, H), HEAD, [0, 0, 0]],       // neck, head, face, cap
  ];
  const limb = { thigh: THIGH, shin: SHIN, foot: FOOT, upper: UPPER, fore: FORE };
  for (const [k, ids] of Object.entries(limb)) { const g = bake(Lg[k], H); for (const i of ids) pieces.push([g, i, BIND[i]]); }
  const geo = skinnedGeometry(pieces);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = true; mesh.renderOrder = 20; mesh.frustumCulled = false; // 20 = after the flat ground layers (drawn without depth test)
  const bones = BIND.map((b, i) => { const o = new THREE.Bone(); const p = PARENT[i]; o.position.set(b[0] - (p < 0 ? 0 : BIND[p][0]), b[1] - (p < 0 ? 0 : BIND[p][1]), b[2] - (p < 0 ? 0 : BIND[p][2])); return o; });
  bones.forEach((b, i) => { if (PARENT[i] >= 0) bones[PARENT[i]].add(b); });
  mesh.add(bones[0]); mesh.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones));
  root.add(mesh);
  const shMat = new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false });
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.45, 12).rotateX(-Math.PI / 2), shMat);
  blob.position.y = 0.03; blob.renderOrder = 15; root.add(blob);

  const IQ = new Q();
  function apply(P) {
    bones[0].position.copy(P.hp); bones[0].quaternion.copy(P.q[0]);
    for (let i = 1; i < NB; i++) bones[i].quaternion.copy(IQ.copy(P.q[PARENT[i]]).invert()).multiply(P.q[i]);
  }

  // ---- state (all clocks run on the frame dt: deterministic under __latur.tick) ----
  let jabT = 9, t = 0, lastH = null, turnPh = 0, yawRate = 0, b = 0, lastVeh = null, acc = 0, lastFs = 0, roll = 0, stopT = 0;
  const PS = newPose(), PV = newPose(), PB = newPose(), FA = [new V3(), new V3()], FI = new V3(), FF = new V3(), FL = new V3(), fq = new Q();
  // Foot locks: a foot on the ground keeps its flat-ankle point fixed on the road (world x, z), so it
  // never slides when the gait changes under it (walk -> run, stopping). Letting go eases the
  // leftover offset out over a short step; standing still, a foot far from its idle spot steps there.
  const LOCK = [0, 1].map(() => ({ on: false, x: 0, z: 0, off: new V3(), corr: new V3(), t: 0, dur: 1, h: 0, hold: false }));
  function lockFoot(side, A, F, contact, idle, w, dt) {
    const Lk = LOCK[side], c = Math.cos(w.h), sn = Math.sin(w.h);
    if (contact && !Lk.on && (Lk.t <= 0 || (!idle && !Lk.hold))) { // (a walking foot landing mid-step is planted where it is)
      let ox = 0, oz = 0; if (Lk.t > 0) { const k = 1 - Lk.t / Lk.dur, m = 1 - k * k * (3 - 2 * k); ox = Lk.off.x * m; oz = Lk.off.z * m; Lk.t = 0; }
      const fx = F.x + ox, fz = F.z + oz; Lk.on = true; Lk.x = w.x + fx * c + fz * sn; Lk.z = w.z - fx * sn + fz * c; Lk.corr.set(ox, 0, oz);
    }
    if (Lk.on) {
      const dx = Lk.x - w.x, dz = Lk.z - w.z; FL.set(dx * c - dz * sn, F.y, dx * sn + dz * c); // locked point in the root frame
      const d = Math.hypot(FL.x - F.x, FL.z - F.z), wait = idle && LOCK[1 - side].t > 0 && d < 0.3; // one settling step at a time
      const far = !idle && Math.hypot(FL.x - (side ? LEG_X : -LEG_X), FL.z) > 0.5; // left behind out of reach (stopping): step
      if (!contact || far || (d > (idle ? 0.09 : 0.6) && !wait)) {
        Lk.on = false;
        // lifting off: carry over last frame's correction (this frame's target already has the toe roll in it)
        if (d < 1) { if (contact) Lk.off.set(FL.x - F.x, 0, FL.z - F.z); else Lk.off.copy(Lk.corr); Lk.dur = Lk.t = contact ? 0.3 : 0.18; Lk.h = contact ? 0.06 : 0; Lk.hold = contact; } // (a teleport: no step)
      } else { Lk.corr.set(FL.x - F.x, 0, FL.z - F.z); A.add(Lk.corr); }
    }
    if (!Lk.on && Lk.t > 0) { Lk.t = Math.max(0, Lk.t - dt); if (!Lk.t) Lk.hold = false; const k = 1 - Lk.t / Lk.dur; A.addScaledVector(Lk.off, 1 - k * k * (3 - 2 * k)); A.y += Lk.h * Math.sin(Math.PI * k); }
  }

  // standing / walking pose from the walker render pose w
  function standing(P, w, dt) {
    const s = w.speed, back = w.forwardSpeed < -0.05, mv = smooth(0.05, 0.7, s), k = back ? 0 : smooth(1.9, 4.2, s);
    const G = gaitParams(k, s), g = (back ? -1 : 1) * w.phase / (2 * Math.PI);
    if (lastH !== null && dt > 0) { const dh = Math.atan2(Math.sin(w.h - lastH), Math.cos(w.h - lastH)); yawRate += (dh / dt - yawRate) * Math.min(1, dt * 10); turnPh += Math.abs(dh) * 2 * Math.PI / TURN_STEP; }
    lastH = w.h;
    const tw8 = smooth(0.3, 1.2, Math.abs(yawRate)) * (1 - mv); // stepping on the spot while turning
    const br = Math.sin(t * 1.7), shift = Math.sin(t * 0.45); // breathing, slow weight shift
    // pelvis (root frame: origin on the ground under the hips, facing -z)
    const cg = Math.cos(2 * Math.PI * g);
    const swayG = -G.sway * Math.cos(2 * Math.PI * (g - G.beta / 2)), swayI = 0.018 * shift;
    P.hp.set(mix(swayI, swayG, mv), 0, 0);
    qE(P.q[HIPS], 0, mv * -G.pyaw * cg + (1 - mv) * 0.04 * shift, 0);
    // feet: gait targets blended with the idle stance
    let pyMin = Infinity;
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1, A = FA[side];
      const pg = gaitFoot(frac(g + side * 0.5), side, G, A);
      // idle: feet a little apart, the left one slightly ahead; turning: little steps
      const tu8 = frac(turnPh / (2 * Math.PI) + side * 0.5), lift = tu8 > 0.5 ? 0.07 * Math.sin(2 * Math.PI * (tu8 - 0.5)) * tw8 : 0;
      const ta = tw8 * Math.sign(yawRate) * TURN_STEP * (tu8 < 0.5 ? 0.25 - tu8 : tu8 - 0.75); // planted: turns back as the body turns
      FI.set(sg * 0.11, J.ankle + lift, side ? 0.04 : -0.04).applyAxisAngle(YUP, ta); FI.yaw = ta;
      FF.set(mix(FI.x, A.x, mv), mix(FI.y, A.st ? J.ankle : A.y, mv), mix(FI.z, A.st ? A.fz : A.z, mv)); // without the heel / toe roll
      const contact = mv >= 0.5 ? A.st : lift === 0;
      A.lerpVectors(FI, A, mv); const pitch = mix(lift * 2, pg, mv); A.yaw = FI.yaw * (1 - mv);
      lockFoot(side, A, FF, contact, mv < 0.5, w, dt);
      // highest pelvis the leg still reaches
      hipJoint(P, sg, HJ); const dx = A.x - HJ.x, dz = A.z - HJ.z, L = (J.thigh + J.shin) * 0.998;
      pyMin = Math.min(pyMin, A.y + Math.sqrt(Math.max(0, L * L - dx * dx - dz * dz)));
      A.pitch = pitch;
    }
    const y0 = mix(0.853 + 0.003 * br, G.h0 - G.bounce * Math.cos(4 * Math.PI * (g - G.beta / 2)), mv);
    P.hp.y = Math.max(y0 - 0.09, Math.min(y0, pyMin)); // never sinks into a lunge for a foot out of reach
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1;
      qE(fq, FA[side].pitch, -sg * 0.07 + FA[side].yaw, 0); RES[4 + side] = legIK(P, side, FA[side], fq, tu.set(sg * 0.08, 0, -1));
    }
    // upper body: lean, counter-twist, breathing; head stays level and looks ahead
    const lean = back ? -0.02 * mv : mix(0.01 + 0.01 * br, G.lean, mv);
    qE(P.q[SPINE], -lean, mv * G.twist * cg * (back ? -1 : 1) - (1 - mv) * 0.03 * shift, 0);
    const look = (1 - mv) * (0.18 * Math.sin(t * 0.23) * Math.sin(t * 0.11)) + clamp(yawRate * 0.08, -0.15, 0.15);
    qE(P.q[HEAD], mv * G.lean * 0.6, look, 0);
    const arm = (back ? 0.4 : 1) * G.arm * mv;
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1, sw = sg * arm * cg * (back ? -1 : 1) + (1 - mv) * 0.03 * Math.sin(t * 0.8 + side);
      armSwing(P, side, sw, mix(0.09, G.abd, mv), mix(0.22 + 0.02 * br, G.elbow, mv) + Math.max(0, sw) * 0.4);
    }
    if (jabT < JAB.T) jab(P);
    return P;
  }

  // ---- the jab (additive on the standing / walking pose): wind-up, strike with the right fist
  // straight ahead at chest height, recover; the torso lunges and twists into it, the left hand
  // comes up as a guard. The walker does not move.
  const PJ = newPose(), JH = new V3(), JG = new V3();
  function jab(P) {
    const t = jabT, w = smooth(0, 0.06, t) * (1 - smooth(0.2, JAB.T, t)); // envelope
    const k = smooth(0.07, 0.14, t);                                        // wind-up -> strike
    if (w <= 0) return;
    PJ.hp.copy(P.hp); for (let i = 0; i < NB; i++) PJ.q[i].copy(P.q[i]);
    qE(PJ.q[SPINE], -(0.06 + 0.16 * k), mix(-0.12, 0.32, k), 0);           // lunge forward, right shoulder comes round
    qE(PJ.q[HEAD], 0.05 * k, 0, 0);                                         // (root frame) eyes stay on the target
    PJ.q[HIPS].multiply(qE(tq, 0, 0.12 * k, 0));
    // right fist: from beside the chin (wind-up) to arm's length ahead at chest height
    JH.set(mix(0.17, 0.02, k), mix(1.33, 1.34, k), mix(-0.13, -0.6, k));
    armIK(PJ, 1, JH, JG.set(1, -0.9, 0.35));                                // elbow out and down
    JH.set(-0.1, 1.33, -0.2); armIK(PJ, 0, JH, JG.set(-1, -1, 0.2));         // left guard
    for (const i of [HIPS, SPINE, HEAD, UPPER[0], FORE[0], UPPER[1], FORE[1]]) P.q[i].slerp(PJ.q[i], w);
  }

  // seated pose for vehicle `veh` (vehicle render pose v), in the seat's root frame
  function seated(P, veh, v, frame, dt) {
    const S = seatOf(veh), fs = v.forwardSpeed;
    if (dt > 0) { acc += (clamp((fs - lastFs) / dt, -12, 12) - acc) * Math.min(1, dt * 5); lastFs = fs; }
    stopT = Math.abs(fs) < 0.4 ? stopT + dt : 0;
    // lean into turns: on a bike a little more than the bike; in an auto / car against the body roll
    const want = S.bike ? 0.4 * frame.rotation.z : clamp(v.yawRate * fs * 0.018, -0.14, 0.14);
    roll += (want - roll) * Math.min(1, dt * 6);
    const fd = S.bike ? 1 - smooth(0.4, 1.6, Math.abs(fs)) : 0; // bike stopped: left foot down
    const br = Math.sin(t * 1.7);
    P.hp.set(-0.03 * fd, S.hip, 0); P.q[HIPS].identity();
    const lean = S.lean + clamp(-acc * 0.012, -0.09, 0.1) + 0.008 * br + 0.12 * Math.abs(v.steer); // reaches for the far grip at full lock
    qE(P.q[SPINE], -lean, 0, roll + 0.05 * fd);
    const idle = smooth(1, 3, stopT); // stopped a while: looks around a little
    qE(P.q[HEAD], lean * 0.55, clamp(0.5 * v.steer + 0.12 * v.yawRate, -0.5, 0.5) + idle * 0.25 * Math.sin(t * 0.35), -roll * 0.5);
    // hands: on the grips (bar turns about a vertical axis) or on the wheel rim
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1, Hd = FI;
      if (S.bar) { const c = Math.cos(v.steer), sn = Math.sin(v.steer), hx = sg * S.bar.hw; Hd.set(S.bar.c[0] + hx * c, S.bar.c[1], S.bar.c[2] - hx * sn); }
      else { const W = S.wheel, a = clamp(v.steer * W.k, -1.4, 1.4), ct = Math.cos(W.tilt), st = Math.sin(W.tilt);
        Hd.set(W.c[0] + sg * W.r * Math.cos(a), W.c[1] + sg * W.r * Math.sin(a) * ct, W.c[2] + sg * W.r * Math.sin(a) * st); }
      Hd.x -= S.x; Hd.z -= S.z; // vehicle frame -> seat root frame
      RES[side] = armIK(P, side, Hd, tu.set(sg, -0.7, 0.35));
    }
    // feet on the floor / foot-rests; on a stopped bike the left foot reaches down to the road (on tiptoe)
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1, A = FA[side];
      A.set(sg * S.feet[0], S.feet[1], S.feet[2] - S.z); let pitch = 0.1;
      if (fd > 0 && !side) { const r = frame.rotation.z; A.lerp(tw.set(-0.3, 0.3 * Math.tan(r) + 0.176, -0.02 - S.z), fd); pitch = mix(0.1, -0.9, fd); }
      qE(fq, pitch, -sg * 0.1, 0); RES[2 + side] = legIK(P, side, A, fq, tu.set(sg * (S.bike ? 0.15 : 0.3), 0.6, -1));
    }
    return P;
  }

  const MS = new THREE.Matrix4(), MT = new THREE.Matrix4(), sp = new V3(), sq = new Q(), ss = new V3(), wp = new V3(), wq = new Q(), YA = new V3(0, 1, 0);
  const api = {
    root, mesh, bones,
    get seatedWeight() { return b; }, residuals: RES,
    // st: { seated (mode is drive), w: walker render pose, v: vehicle render pose, veh: { type, own, model } }
    // start a jab (on foot only); false while the last one is cooling down
    punch() { if (jabT < JAB.cool || b > 0) return false; jabT = 0; return true; },
    get jabbing() { return jabT < JAB.T; },
    update(dt, st) {
      t += dt; jabT += dt;
      const frame = st.veh && (st.veh.model.frame || st.veh.model.root);
      if (b > 0) for (const Lk of LOCK) { Lk.on = false; Lk.t = 0; } // seated / climbing: feet free
      if (st.veh !== lastVeh) { if (lastVeh && st.seated) b = 0; lastVeh = st.veh; } // a different vehicle: climb in from where he stands
      b = clamp(b + (st.seated ? dt : -dt) / 0.45, 0, 1);
      const e = b * b * (3 - 2 * b);
      // where the standing and the seated figure are
      wp.set(st.w.x, 0, st.w.z); wq.setFromAxisAngle(YA, st.w.h);
      if (e > 0 && frame) {
        st.veh.model.root.updateMatrixWorld(true);
        const S = seatOf(st.veh); MS.multiplyMatrices(frame.matrixWorld, MT.makeTranslation(S.x, 0, S.z)).decompose(sp, sq, ss);
        if (e < 1 && sp.distanceTo(wp) > 3.5) { b = st.seated ? 1 : 0; return api.update(0, st); } // teleported: no slide across the map
      }
      let P;
      if (e <= 0) { P = standing(PS, st.w, dt); lastFs = st.v ? st.v.forwardSpeed : 0; }
      else if (e >= 1) { P = seated(PV, st.veh, st.v, frame, dt); lastH = null; }
      else P = blendPose(standing(PS, st.w, dt), seated(PV, st.veh, st.v, frame, dt), e, PB);
      apply(P);
      if (e <= 0) { root.position.copy(wp); root.quaternion.copy(wq); }
      else if (e >= 1) { root.position.copy(sp); root.quaternion.copy(sq); }
      else { root.position.lerpVectors(wp, sp, e); root.position.y += Math.sin(Math.PI * e) * 0.12; root.quaternion.slerpQuaternions(wq, sq, e); } // a little step up / down
      shMat.opacity = 0.3 * (1 - e); blob.visible = e < 1;
    },
  };
  return api;
}
