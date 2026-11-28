// Pedestrian bodies (fictional, generic faces): part geometries, the look
// table (outfits from the reference photos) and per-instance colour slots.
// Every vertex carries a selector `sel` = slot + 8 * part. slot 0 keeps its
// fixed vertex colour, 1..6 multiply it by one of six per-instance colours
// (cA..cF below), so one instanced draw can show skin next to cloth next to
// hair. part > 0 marks an optional piece (kurta skirt, topi, bun, hood ...):
// it is drawn only when bit (part - 1) of the per-instance mask `pv` is set,
// otherwise its vertices collapse to a point (zero-area triangles). That lets
// three body meshes cover all eight looks, so pedestrians cost 7 draw calls
// (was 8). Looks are derived
// deterministically from the sim's p.shirt / p.legs / p.skin (no new random
// draws in peds-sim.js), and are visual only.
import * as THREE from 'three';

// colour slots (per instance)       sari / salwar / burqa use them as noted
export const TOP = 1, SKIN = 2, BOT = 3, ACC = 4, HAIR = 5, FORE = 6;
// TOP: shirt / kurta / blouse / kameez    BOT: trousers / pyjama / sari / salwar
// ACC: collar+placket / gamcha / sari border / dupatta    FORE: forearm (skin for half sleeves)
const SLOTS = ['cA', 'cB', 'cC', 'cD', 'cE', 'cF'];

// body frame at scale 1 (metres): leg pivot (hip), arm pivot (shoulder), head centre
export const HIP = 0.86, SH = 1.3, HC = 1.585, ARM_L = 0.59, LEG_X = 0.085;

// ---- material: Lambert + per-instance slot colours (pedestrians only) ----
let MAT = null;
export function pedMaterial() {
  if (MAT) return MAT;
  MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
  MAT.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sel, pv;\nattribute vec3 cA, cB, cC, cD, cE, cF;')
      .replace('#include <color_vertex>', `#include <color_vertex>
  float pPart = floor(sel / 8.0 + 0.01), pSlot = sel - 8.0 * pPart;
  vColor.rgb *= pSlot < 0.5 ? vec3(1.0) : pSlot < 1.5 ? cA : pSlot < 2.5 ? cB : pSlot < 3.5 ? cC : pSlot < 4.5 ? cD : pSlot < 5.5 ? cE : cF;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  if (pPart > 0.5 && mod(floor(pv / exp2(pPart - 1.0) + 0.01), 2.0) < 0.5) transformed = vec3(0.0); // optional part not worn`);
  };
  MAT.customProgramCacheKey = () => 'ped-slots-2';
  return MAT;
}
// six per-instance colour attributes + the part mask on a geometry (filled by the renderer)
export function addSlots(geo, max) {
  for (const k of SLOTS) geo.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('pv', new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage));
  return geo;
}
// write one instance's 6 colours (lin: Float32Array(18), linear RGB) and part mask
export function setSlots(geo, i, lin, mask = 0) {
  for (let k = 0; k < 6; k++) geo.attributes[SLOTS[k]].array.set(lin.subarray(k * 3, k * 3 + 3), i * 3);
  geo.attributes.pv.array[i] = mask;
}
export function slotsDirty(geo) { for (const k of SLOTS) geo.attributes[k].needsUpdate = true; geo.attributes.pv.needsUpdate = true; }

// ---- geometry builder (position, normal, colour, selector) ----
const V = new THREE.Vector3(), S = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler();
class Build {
  constructor() { this.list = []; this.part = 0; } // set .part before adding optional pieces
  // sel: slot number, or fn(localY) -> slot; hex: fixed colour (sel 0) or a shade multiplier for slots
  add(geo, sel, hex = 0xffffff, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    const n = g.attributes.position.count, col = new Float32Array(n * 3), se = new Float32Array(n), c = new THREE.Color(hex);
    for (let i = 0; i < n; i++) {
      const s = typeof sel === 'function' ? sel(g.attributes.position.getY(i)) : sel;
      se[i] = s + 8 * this.part; const cc = s ? c : (typeof sel === 'function' ? DARK : c);
      col[3 * i] = cc.r; col[3 * i + 1] = cc.g; col[3 * i + 2] = cc.b;
    }
    g.applyMatrix4(new THREE.Matrix4().compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz)));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('sel', new THREE.BufferAttribute(se, 1));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'sel'].includes(k)) g.deleteAttribute(k);
    this.list.push(g); return this;
  }
  build() {
    let n = 0; for (const g of this.list) n += g.attributes.position.count;
    const out = new THREE.BufferGeometry(), A = { position: 3, normal: 3, color: 3, sel: 1 };
    for (const [k, w] of Object.entries(A)) {
      const a = new Float32Array(n * w); let o = 0;
      for (const g of this.list) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
      out.setAttribute(k, new THREE.BufferAttribute(a, w));
    }
    out.computeBoundingSphere();
    return out;
  }
}
const DARK = new THREE.Color(0x2e2219); // chappal soles

// tapered tube, elliptical: z radius = r * (zb at the bottom .. zt at the top)
function tube(rt, rb, h, seg = 8, zt = 0.6, zb = zt, open = true, t0 = 0, tl = Math.PI * 2) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open, t0, tl), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const t = (p.getY(i) + h / 2) / h; p.setZ(i, p.getZ(i) * (zb + (zt - zb) * t)); }
  g.computeVertexNormals(); return g;
}
// egg-shaped head: narrower jaw, slightly tall
function headGeo(ws = 8, hs = 5) {
  const g = new THREE.SphereGeometry(0.1, ws, hs), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = y < 0 ? 1 + y * 1.4 : 1; p.setXYZ(i, p.getX(i) * 0.9 * k, y * 1.05, p.getZ(i) * 0.98 * (y < 0 ? 1 + y * 0.8 : 1)); }
  g.computeVertexNormals(); return g;
}
// A cap hugging the skull (hair, skullcap, hood). Its edge sits at polar angle
// front / side / back (x PI) from the crown, so hair comes low at the nape and
// leaves the face clear. Same meridians as headGeo, so the head never pokes
// through. t0 > 0 keeps only the band next to the edge (a border).
function capGeo(r, front, side, back, hs = 3, t0 = 0, ws = 8) {
  const pos = [], idx = [];
  for (let j = 0; j <= hs; j++) for (let i = 0; i <= ws; i++) {
    const phi = (i / ws) * Math.PI * 2, dx = -Math.cos(phi), dz = Math.sin(phi);
    const th = Math.PI * (dz < 0 ? side + (front - side) * -dz : side + (back - side) * dz) * (t0 + ((1 - t0) * j) / hs);
    const y = Math.cos(th), k = y < 0 ? 1 + 0.14 * y : 1;
    pos.push(dx * Math.sin(th) * r * 0.9 * k, y * r * 1.05, dz * Math.sin(th) * r * 0.98 * (y < 0 ? 1 + 0.08 * y : 1));
  }
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) {
    const a = j * (ws + 1) + i + 1, b = j * (ws + 1) + i, c = b + ws + 1, d = a + ws + 1;
    if (j || t0) idx.push(a, b, d); idx.push(b, c, d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Gandhi topi: boat-shaped, pointed front and back, ridge on top (6 flat faces)
function topiGeo() {
  const w = 0.098, zb = 0.108, zr = 0.13, h = 0.075;
  const lf = [-w, 0, -zb], rf = [w, 0, -zb], lb = [-w, 0, zb], rb = [w, 0, zb], tf = [0, h, -zr], tb = [0, h, zr];
  const tri = [lf, tf, tb, lf, tb, lb, rf, rb, tb, rf, tb, tf, lf, rf, tf, lb, tb, rb].flat();
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tri), 3)); g.computeVertexNormals(); return g;
}
const box = (w, h, d, ws = 1, hs = 1) => new THREE.BoxGeometry(w, h, d, ws, hs, 1);
// foot: a wedge (lower toes), sole rows dark (chappal), pointing -z
function footGeo(hs = 2) {
  const g = box(0.085, 0.05, 0.22, 1, hs), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.01) p.setY(i, p.getY(i) - 0.022 * Math.max(0, -p.getZ(i) / 0.11));
  g.computeVertexNormals(); return g;
}
const footSel = (y) => (y < -0.02 ? 0 : SKIN);

// ---- face (fictional, generic): small flat pieces projected onto the faceted
// head mesh and pushed 4-5 mm proud of the skin, so they follow its ridges and
// never z-fight; they face -z (forward). Hair, caps and the pallu sit ~1 cm out
// and cover anything above about HC + 0.025.
const RAY = new THREE.Raycaster(), RO = new THREE.Vector3(), RD = new THREE.Vector3();
let HEAD_MESH = null;
const headMesh = () => HEAD_MESH || (HEAD_MESH = new THREE.Mesh(headGeo(), new THREE.MeshBasicMaterial()));
// point on the skin seen from the front at (x, y), head-local, pushed `off` towards the viewer
function front(x, y, off) { RAY.set(RO.set(x, y, -1), RD.set(0, 0, 1)); const h = RAY.intersectObject(headMesh(), false)[0]; return [x, y, (h ? h.point.z : 0) - off]; }
// point on the skin at horizontal angle a (0 = front, + = towards +x) and height y, pushed out by off
function round(a, y, off) {
  RD.set(-Math.sin(a), 0, Math.cos(a)); RAY.set(RO.set(Math.sin(a), y, -Math.cos(a)), RD);
  const h = RAY.intersectObject(headMesh(), false)[0], p = h ? h.point : new THREE.Vector3(0, y, 0);
  return [p.x + Math.sin(a) * off, p.y, p.z - Math.cos(a) * off];
}
// triangles from points (flat list of [x,y,z]); each is wound to face away from the head centre
function piece(pts, tris) {
  const pos = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < tris.length; t += 3) {
    a.fromArray(pts[tris[t]]); b.fromArray(pts[tris[t + 1]]); c.fromArray(pts[tris[t + 2]]);
    n.subVectors(b, a).cross(c.clone().sub(a)); const m = a.clone().add(b).add(c).multiplyScalar(1 / 3); m.z -= 0.03; // centre a little behind the face
    if (n.dot(m) < 0) pos.push(...a.toArray(), ...c.toArray(), ...b.toArray()); else pos.push(...a.toArray(), ...b.toArray(), ...c.toArray());
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
const EYE = 0x17110e, LIPS = 0x9a6a66, BINDI = 0xb3121e;
let FACE = null;
function faceGeos() {
  if (FACE) return FACE;
  const eyes = [], brows = [];
  for (const s of [-1, 1]) {
    eyes.push(front(s * 0.044, 0.003, 0.004), front(s * 0.032, 0.0085, 0.004), front(s * 0.019, 0.004, 0.004), front(s * 0.032, -0.002, 0.004));
    brows.push(front(s * 0.05, 0.02, 0.0045), front(s * 0.047, 0.0255, 0.0045), front(s * 0.017, 0.0235, 0.0045), front(s * 0.018, 0.0185, 0.0045));
  }
  const Q2 = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]; // two quads
  // nose: a small wedge on the front ridge, tip forward and down
  const nose = piece([front(0, -0.004, -0.001), front(-0.012, -0.036, -0.001), front(0.012, -0.036, -0.001), front(0, -0.032, 0.016)], [0, 1, 3, 0, 3, 2, 1, 2, 3]);
  // mouth: a thin lens across the ridge (vertex on the ridge so the middle is not buried)
  const mouth = piece([front(-0.018, -0.063, 0.004), front(0, -0.0605, 0.004), front(0.018, -0.063, 0.004), front(0, -0.0665, 0.004)], [0, 3, 1, 1, 3, 2]);
  // ears (men; women's hair / pallu covers them)
  const ears = [], et = [];
  for (const s of [-1, 1]) {
    const o = ears.length; ears.push(round(s * 1.45, -0.036, 0.001), round(s * 1.45, 0.01, 0.001), round(s * 1.78, 0.012, 0.014), round(s * 1.78, -0.03, 0.011));
    et.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  // moustache: drooping a little at the ends, over the upper lip
  const mo = piece([front(-0.023, -0.045, 0.005), front(0, -0.041, 0.005), front(0.023, -0.045, 0.005), front(-0.03, -0.061, 0.005), front(0, -0.0535, 0.005), front(0.03, -0.061, 0.005)], [0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2]);
  // short beard round the jaw and chin: 5 columns, top row on the cheeks (low at the front,
  // under the mouth), middle row on the jaw, bottom row hanging a little below it
  const A = [-1.3, -0.65, 0, 0.65, 1.3], bp = [], bt = [];
  A.forEach((a) => { const top = round(a, -0.072 + 0.05 * Math.abs(a) / 1.3, 0.004), mid = round(a, -0.086, 0.006);
    bp.push(top, mid, [mid[0] + Math.sin(a) * 0.006, mid[1] - 0.022, mid[2] - Math.cos(a) * 0.008]); });
  for (let i = 0; i < 4; i++) for (let r = 0; r < 2; r++) { const p = i * 3 + r, q = p + 3; bt.push(p, p + 1, q + 1, p, q + 1, q); }
  const bindi = piece([front(0, 0.0255, 0.004), front(-0.0045, 0.021, 0.004), front(0, 0.0165, 0.004), front(0.0045, 0.021, 0.004)], [0, 1, 2, 0, 2, 3]);
  FACE = { eyes: piece(eyes, Q2), brows: piece(brows, Q2), nose, mouth, ears: piece(ears, et), mo, beard: piece(bp, bt), bindi };
  return FACE;
}
// add a face to a head at (0, HC, -0.005). parts: { ears, mouth, nose, mo: part#, beard: part#, bindi: part# }
function face(B, o = {}) {
  const F = faceGeos(), P = B.part, at = (g, sel, hex, part = P) => { B.part = part; B.add(g, sel, hex, 0, HC, -0.005); };
  at(F.eyes, 0, EYE); at(F.brows, HAIR, 0xe0e0e0);
  if (o.nose !== undefined) at(F.nose, SKIN, 0xf4f0ee, o.nose);
  if (o.mouth !== undefined) at(F.mouth, SKIN, LIPS, o.mouth);
  if (o.ears) at(F.ears, SKIN, 0xe8e4e0);
  if (o.mo) at(F.mo, HAIR, 0xffffff, o.mo);
  if (o.beard) at(F.beard, HAIR, 0xffffff, o.beard);
  if (o.bindi) at(F.bindi, 0, BINDI, o.bindi);
  B.part = P;
}

// ---- shared pieces ----
function head(B, hair = 'm', neck = SKIN) {
  B.add(headGeo(), SKIN, 0xffffff, 0, HC, -0.005);
  B.add(tube(0.046, 0.052, 0.11, 6, 1, 1), neck, 0xffffff, 0, 1.455, 0.005);       // neck
  if (hair === 'm') B.add(capGeo(0.11, 0.4, 0.48, 0.68), HAIR, 0xffffff, 0, HC, -0.005);  // short men's hair
  if (hair === 'b') B.add(capGeo(0.111, 0.43, 0.55, 0.72), HAIR, 0xffffff, 0, HC, -0.005); // women's hair, pulled back
  if (hair === 'b') B.add(tube(0.03, 0.016, 0.5, 5, 0.8), HAIR, 0xffffff, 0, 1.28, 0.115, -0.08); // long braid down the back
}
// men: torso 0.34 m wide at the shoulder; women narrower (arm pivot x)
export const MAN = { r: 0.172, z: 0.6, sx: 0.2 }, WOMAN = { r: 0.155, z: 0.64, sx: 0.183 };
function shoulders(B, T, sel = TOP) { B.add(tube(0.044, T.r, 0.07, 8, 0.8, T.z), sel, 0xffffff, 0, 1.395, 0); }
function feet(B) { for (const s of [-1, 1]) B.add(footGeo(1), footSel, 0xffffff, s * 0.075, 0.025, -0.14, 0, s * 0.12); } // static feet (toes) under long garments

// Three bodies. Optional parts (bit numbers) and the looks that wear them:
//   man:    1 kurta skirt (kurtaTopi, kurtaCap), 2 Gandhi topi, 3 gamcha, 4 skullcap, 5 trouser seat (shirt, tee), 6 collar + placket (all but tee),
//           7 moustache (~55% of men), 8 short beard (most kurta + skullcap men)
//   wrap:   1 hair + bun (sari), 2 pallu down the back (sari), 3 pallu over the head (sariHead, burqa), 4 bindi (most sari women),
//           5 nose + mouth (not under the burqa: only her eyes show)
//   salwar: none
export const PART = { kurta: 1, topi: 2, gamcha: 4, skullcap: 8, seat: 16, collar: 32, moustache: 64, beard: 128, hairBun: 1, palluBack: 2, hood: 4, bindi: 8, face: 16 };
function manBody() {
  const B = new Build(); head(B, 'm'); face(B, { nose: 0, mouth: 0, ears: true, mo: 7, beard: 8 }); shoulders(B, MAN);
  B.add(tube(MAN.r, 0.158, 0.52, 8, MAN.z, 0.62), TOP, 0xffffff, 0, 1.1, 0);          // untucked shirt / kurta top
  B.part = 6; B.add(tube(0.058, 0.07, 0.035, 8, 1, 1), ACC, 0xffffff, 0, 1.44, 0);  // collar (not on T-shirts)
  B.add(box(0.022, 0.44, 0.01), ACC, 0xffffff, 0, 1.13, -0.1);                      // button placket
  B.part = 5; B.add(tube(0.152, 0.146, 0.1, 8, 0.64), BOT, 0xffffff, 0, 0.83, 0);    // trouser seat (hidden under a kurta)
  B.add(new THREE.CircleGeometry(0.146, 8), BOT, 0xffffff, 0, 0.78, 0, Math.PI / 2, 0, 0, 1, 0.62, 1);
  // long kurta to the knee (flares; deeper at the hem so swinging thighs stay inside)
  B.part = 1; B.add(tube(0.163, 0.205, 0.44, 8, 0.63, 0.82), TOP, 0xffffff, 0, 0.68, 0);
  B.part = 2; B.add(topiGeo(), 0, 0xf6f6f2, 0, HC + 0.048, 0, 0.06);                 // white Gandhi topi
  B.part = 3; B.add(tube(0.066, 0.106, 0.05, 6, 0.9, 0.66), ACC, 0xffffff, 0, 1.425, 0); // gamcha round the neck
  for (const s of [-1, 1]) B.add(box(0.065, 0.3, 0.02), ACC, 0xffffff, s * 0.07, 1.26, -0.104, 0, 0, s * 0.06); // and its two ends
  B.part = 4; B.add(capGeo(0.114, 0.27, 0.27, 0.3, 2), 0, 0xf4f4f0, 0, HC, -0.005);   // small round skullcap
  return B.build();
}
// sari: blouse (TOP), bare midriff (FORE = skin), skirt + pallu (BOT), border (ACC).
// The burqa is this body all in black with the head covered.
function wrapBody() {
  const B = new Build(), T = WOMAN; head(B, 'n', FORE); face(B, { nose: 5, mouth: 5, bindi: 4 }); shoulders(B, T); // neck in FORE: skin, or black under a burqa
  B.add(tube(T.r, 0.14, 0.3, 8, T.z, 0.62), TOP, 0xffffff, 0, 1.21, 0);               // blouse
  B.add(tube(0.14, 0.136, 0.09, 8, 0.62), FORE, 0xffffff, 0, 1.02, 0);               // midriff
  B.add(tube(0.138, 0.27, 0.96, 8, 0.64, 0.78), BOT, 0xffffff, 0, 0.5, 0);            // draped skirt
  B.add(tube(0.264, 0.276, 0.07, 8, 0.78), ACC, 0xffffff, 0, 0.06, 0);               // border at the hem
  // pallu: a band across the chest from the right hip up over the left shoulder (and round the back)
  const tilt = 0.78, k = 1 / Math.cos(tilt);
  B.add(tube(0.163, 0.163, 0.15, 8, 0.68), BOT, 0xffffff, 0, 1.2, 0.005, 0, 0, tilt, k, 1, 1);
  B.add(tube(0.167, 0.167, 0.03, 8, 0.68), ACC, 0xffffff, 0, 1.2, 0.005, 0, 0, tilt, k, 1, 1); // its border
  feet(B);
  B.part = 1; B.add(capGeo(0.111, 0.43, 0.55, 0.72), HAIR, 0xffffff, 0, HC, -0.005);  // hair, pulled back
  B.add(new THREE.SphereGeometry(0.05, 6, 3), HAIR, 0xffffff, 0, HC - 0.035, 0.105, 0, 0, 0, 1, 0.85, 0.75); // bun
  B.part = 2; B.add(box(0.16, 0.5, 0.02), BOT, 0xffffff, -0.08, 1.06, 0.108, 0, 0, -0.08); // pallu hanging down the back
  B.part = 3; B.add(capGeo(0.118, 0.42, 0.6, 0.85), BOT, 0xffffff, 0, HC, -0.002);    // pallu drawn over the head
  B.add(capGeo(0.121, 0.42, 0.6, 0.85, 1, 0.86), ACC, 0xffffff, 0, HC, -0.002);       // its border round the face
  B.add(box(0.2, 0.5, 0.02), BOT, 0xffffff, 0, 1.3, 0.13, -0.12);                     // falling down the back
  return B.build();
}
function salwarBody() {
  const B = new Build(), T = WOMAN; head(B, 'b'); face(B, { nose: 0, mouth: 0 }); shoulders(B, T);
  B.add(tube(T.r, T.r + 0.035, 0.81, 8, T.z, 0.82), TOP, 0xffffff, 0, 0.955, 0);       // kameez to the knee
  for (const s of [-1, 1]) B.add(box(0.075, 0.32, 0.02), ACC, 0xffffff, s * 0.075, 1.25, -0.106, -0.1, 0, -s * 0.55); // dupatta: a V across the chest
  for (const s of [-1, 1]) B.add(box(0.08, 0.55, 0.02), ACC, 0xffffff, s * 0.1, 1.1, 0.125, 0.06, 0, -s * 0.05); // its ends over the shoulders, behind
  return B.build();
}
export const BODY_KINDS = ['man', 'wrap', 'salwar'];

// limbs: pivot at the shoulder / hip, hanging down -y, feet point forward (-z)
function armGeo() {
  const B = new Build();
  B.add(new THREE.ConeGeometry(0.046, 0.016, 6, 1, true), TOP, 0xffffff, 0, 0.008, 0);  // shoulder cap (closes the sleeve top)
  B.add(tube(0.046, 0.04, 0.23, 6, 1), TOP, 0xffffff, 0, -0.115, 0);                   // upper arm (sleeve)
  B.add(tube(0.039, 0.032, 0.3, 6, 1), FORE, 0xffffff, 0, -0.38, 0);                   // forearm: skin or sleeve
  B.add(new THREE.SphereGeometry(0.04, 5, 3), SKIN, 0xffffff, 0, -0.57, -0.005, 0, 0, 0, 0.7, 1.35, 1); // mitten hand
  return B.build();
}
function legGeo() {
  const B = new Build();
  B.add(tube(0.07, 0.047, 0.76, 6, 1), BOT, 0xffffff, 0, -0.38, 0);                   // trouser leg
  B.add(tube(0.04, 0.036, 0.05, 6, 1), SKIN, 0xffffff, 0, -0.785, 0);                  // ankle
  B.add(footGeo(), footSel, 0xffffff, 0, -0.835, -0.06);                               // foot in a chappal
  return B.build();
}
// The player's jointed limbs (player.js): the same tubes, mitten hand and chappal
// foot cut at the knee, elbow and ankle. Each piece hangs down -y from its joint
// (foot: forward -z, sole at y = -PLAYER_LIMB.ankle). Pedestrians keep armGeo / legGeo.
export const PLAYER_LIMB = { thigh: 0.41, shin: 0.38, ankle: 0.07, upper: 0.26, fore: 0.29 }; // fore: elbow -> centre of the hand
export function playerLimbGeometries() {
  const B = () => new Build(), J = PLAYER_LIMB;
  return {
    thigh: B().add(tube(0.07, 0.056, J.thigh, 6, 1), BOT, 0xffffff, 0, -J.thigh / 2, 0)
      .add(new THREE.SphereGeometry(0.056, 6, 3), BOT, 0xffffff, 0, -J.thigh, 0).build(),            // + knee
    shin: B().add(tube(0.054, 0.046, J.shin - 0.03, 6, 1), BOT, 0xffffff, 0, -(J.shin - 0.03) / 2, 0)
      .add(tube(0.04, 0.036, 0.05, 6, 1), SKIN, 0xffffff, 0, -J.shin + 0.005, 0).build(),            // trouser leg + ankle
    foot: B().add(footGeo(), footSel, 0xffffff, 0, 0.025 - J.ankle, -0.06).build(),                  // chappal, toes forward
    upper: B().add(new THREE.ConeGeometry(0.046, 0.016, 6, 1, true), TOP, 0xffffff, 0, 0.008, 0)       // shoulder cap
      .add(tube(0.046, 0.041, J.upper, 6, 1), TOP, 0xffffff, 0, -J.upper / 2, 0)                     // sleeve
      .add(new THREE.SphereGeometry(0.039, 6, 3), FORE, 0xffffff, 0, -J.upper, 0).build(),            // elbow
    fore: B().add(tube(0.039, 0.032, J.fore - 0.04, 6, 1), FORE, 0xffffff, 0, -(J.fore - 0.04) / 2, 0)
      .add(new THREE.SphereGeometry(0.04, 5, 3), SKIN, 0xffffff, 0, -J.fore, -0.005, 0, 0, 0, 0.7, 1.35, 1).build(), // forearm + mitten hand
  };
}
// cloth shopping bag; origin at the grip (hangs below the hand)
function bagGeo() {
  const g = box(0.08, 0.32, 0.25), p = g.attributes.position; // top edge gathered towards the grip
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setZ(i, p.getZ(i) * 0.35);
  g.computeVertexNormals(); return new Build().add(g, TOP, 0xffffff, 0, -0.17, 0).build();
}
function capGeoPlayer() { // the player's white cap with a short brim
  return new Build().add(capGeo(0.116, 0.42, 0.44, 0.46), 0, 0xf4f4f0, 0, HC + 0.004, -0.005).add(box(0.15, 0.012, 0.09), 0, 0xf4f4f0, 0, HC + 0.035, -0.13, 0.15).build();
}

// ---- riders (baked into the vehicle geometries, models.js) ----
// Seated person in vehicle coordinates, facing -z: hip at (0, y, z), torso
// leaning forward by `lean`, hands on grips at (+-hw, hy, hz), feet at
// (+-fx, fy, fz). `side`: a woman riding side-saddle (legs to the left, hands
// on her lap / the rider's back). Colours are baked in; none is pure white, so
// the vehicle's instance tint (white parts only) never reaches the rider.
const tmpV = new THREE.Vector3(), UPV = new THREE.Vector3(0, 1, 0);
function seg(B, sel, a, b, ra, rb, n = 5, zk = 1) { // tube from point a (radius ra) to b (rb)
  const d = tmpV.subVectors(b, a), L = d.length(), g = tube(rb, ra, L, n, zk, zk);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, d.normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  B.add(g, sel);
}
// two-bone limb from s to t (lengths l1, l2), the joint bent towards `hint`; returns the joint
function joint(s, t, l1, l2, hint) {
  const d = t.clone().sub(s), D = Math.min(d.length(), (l1 + l2) * 0.999); d.normalize();
  const x = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = hint.clone().sub(d.clone().multiplyScalar(hint.dot(d))).normalize();
  return s.clone().add(d.multiplyScalar(x)).add(p.multiplyScalar(h));
}
export function riderGeometry(o) {
  const B = new Build(), v = (x, y, z) => new THREE.Vector3(x, y, z);
  const lean = o.lean ?? 0.2, u = v(0, Math.cos(lean), -Math.sin(lean)), H = v(0, o.y, o.z), at = (k) => H.clone().add(u.clone().multiplyScalar(k));
  const T = o.female ? WOMAN : MAN;
  seg(B, TOP, at(-0.05), at(0.47), T.r - 0.02, T.r, 6, 0.62);              // torso
  seg(B, TOP, at(0.47), at(0.53), T.r, 0.05, 6, 0.75);                     // shoulders
  const hc = at(0.53).add(v(0, 0.14, 0.01));                                // head centre (upright)
  seg(B, SKIN, at(0.49), hc.clone().add(v(0, -0.06, 0.01)), 0.05, 0.045, 5);  // neck
  B.add(headGeo(6, 4), SKIN, 0xffffff, hc.x, hc.y, hc.z);
  if (o.cap) { B.add(capGeo(0.116, 0.42, 0.44, 0.46, 2, 0, 6), 0, o.cap, hc.x, hc.y + 0.004, hc.z); B.add(box(0.15, 0.012, 0.09), 0, o.cap, hc.x, hc.y + 0.035, hc.z - 0.13, 0.15); }
  else if (o.female) { B.add(capGeo(0.111, 0.43, 0.55, 0.72, 2, 0, 6), HAIR, 0xffffff, hc.x, hc.y, hc.z); B.add(new THREE.SphereGeometry(0.05, 4, 2), HAIR, 0xffffff, hc.x, hc.y - 0.03, hc.z + 0.105, 0, Math.PI / 4); }
  else B.add(capGeo(0.11, 0.4, 0.48, 0.68, 2, 0, 6), HAIR, 0xffffff, hc.x, hc.y, hc.z);
  for (const s of [-1, 1]) {
    // arm: shoulder -> elbow (bent out and down) -> wrist, mitten hand on the grip
    const S = at(0.43).add(v(s * (T.sx - 0.01), 0, 0));
    const Hd = o.side ? (s < 0 ? v(-0.16, o.y + 0.1, o.z - 0.12) : v(0.06, o.y + 0.32, o.z - 0.33)) : v(s * o.hands[0], o.hands[1], o.hands[2]);
    const E = joint(S, Hd, 0.29, 0.31, v(s, -0.6, 0.2)), W = Hd.clone().sub(Hd.clone().sub(E).normalize().multiplyScalar(0.035));
    seg(B, TOP, S, E, 0.045, 0.04, 4); seg(B, FORE, E, W, 0.038, 0.032, 4);
    B.add(new THREE.SphereGeometry(0.038, 4, 2), SKIN, 0xffffff, Hd.x, Hd.y, Hd.z);
    // leg: hip -> knee (forward / up) -> ankle, foot pointing forward (sideways when side-saddle)
    const Hp = H.clone().add(v(s * 0.085, 0, 0));
    const F = o.side ? v(-0.36, o.feet[1], o.z + s * 0.07) : v(s * o.feet[0], o.feet[1], o.feet[2]);
    const K = joint(Hp, F, 0.43, 0.43, o.side ? v(-1, 0.4, 0) : v(s * 0.25, 0.5, -1));
    seg(B, BOT, Hp, K, 0.07, 0.055, 5); seg(B, BOT, K, F.clone().add(v(0, 0.04, 0)), 0.05, 0.04, 5);
    B.add(box(0.085, 0.05, 0.2), footSel, 0xffffff, F.x + (o.side ? -0.05 : 0), F.y, F.z - (o.side ? 0 : 0.05), 0, o.side ? Math.PI / 2 : 0);
  }
  const shirt = o.shirt === 0xffffff ? 0xf4f4f0 : o.shirt;
  return bake(B.build(), [shirt, o.skin, o.trousers ?? (o.female ? shirt : 0x2d3142), shirt, 0x15100d, o.sleeves ? shirt : o.skin]);
}

let GEOS = null;
export function personGeometries() {
  if (GEOS) return GEOS;
  GEOS = { bodies: { man: manBody(), wrap: wrapBody(), salwar: salwarBody() },
    arm: armGeo(), leg: legGeo(), bag: bagGeo(), cap: capGeoPlayer() };
  return GEOS;
}
// a copy with the slot colours baked into the vertex colours and only the
// optional parts in `mask` kept (for plain meshes: the player)
export function bake(geo, hex, mask = 0) {
  const sel = geo.attributes.sel, keep = [], c = new THREE.Color();
  for (let t = 0; t < sel.count; t += 3) { const part = Math.floor(sel.getX(t) / 8 + 0.01); if (!part || (mask >> (part - 1)) & 1) keep.push(t, t + 1, t + 2); }
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) { const a = geo.attributes[k], o = new Float32Array(keep.length * 3); keep.forEach((v, j) => o.set(a.array.subarray(v * 3, v * 3 + 3), j * 3)); g.setAttribute(k, new THREE.BufferAttribute(o, 3)); }
  const col = g.attributes.color;
  keep.forEach((v, j) => { const s = sel.getX(v) % 8; if (!s) return; c.setHex(hex[s - 1]); col.setXYZ(j, col.getX(j) * c.r, col.getY(j) * c.g, col.getZ(j) * c.b); });
  g.computeBoundingSphere(); return g;
}
// triangles actually drawn for a body with a part mask (collapsed parts excluded)
export function drawnTris(geo, mask = 0) {
  const sel = geo.attributes.sel; let n = 0;
  for (let t = 0; t < sel.count; t += 3) { const part = Math.floor(sel.getX(t) / 8 + 0.01); if (!part || (mask >> (part - 1)) & 1) n++; }
  return n;
}

// ---- looks (from the reference photos) ----
const SKINS = [0x8d5a3b, 0xa0694a, 0x6e4430, 0xb57d5a, 0x7a4b30, 0x94603f];
const BLACK_HAIR = [0x141010, 0x1c1612, 0x201812], GREY_HAIR = [0x9a9690, 0xc8c4bc, 0x7d7a76];
const SHIRTS = [0xf4f4ef, 0xf6f5f0, 0xf2f0e8, 0xebe4d0, 0xe6dcc0, 0xc9dbec, 0xa9c6e3, 0x9fc0dc, 0xdfe6ec, 0x3f8f8a, 0x8a8f96, 0x6f7680, 0xd98a4a, 0xe2d9a8, 0xbfd3b0, 0x7a2e35];
const TROUSERS = [0x1d1e22, 0x2b2d33, 0x3a3c42, 0x232c45, 0x1b2238, 0x5e6066, 0x4e3b2c, 0x6b5a45];
const TEES = [0xb8323a, 0x24345e, 0x26272b, 0xe0b030, 0x3c7a4a, 0xededed, 0x4a90c8, 0x80848a, 0x7b2d4f, 0xe06a2c];
const JEANS = [0x3b4f73, 0x2f3d5c, 0x4c628a, 0x2a2f3a, 0x5a6b85];
const KURTAS = [0xf4f2ea, 0xefeadb, 0xf6f6f2, 0xe8e0c8], PYJAMAS = [0xf0eee6, 0xe9e5d8, 0xf5f5f0];
const GAMCHAS = [0xc24a3a, 0xd8a03a, 0x3a7a5a, 0xb5383f, 0x2f5f9f, 0xe8e2d0];
const SARIS = [0xc2185b, 0xe65100, 0x6a1b9a, 0x00897b, 0xf9a825, 0xd81b60, 0x1565c0, 0x2e7d32, 0x8e1b2a, 0xef7f9a, 0x5d9b4a, 0x009fb0];
const BORDERS = [0xe0b030, 0xb71c1c, 0x1b5e20, 0x6d1020, 0xf57c00, 0x1a237e, 0xf2e6c0];
const BLOUSES = [0xb71c1c, 0x1b5e20, 0xe0b030, 0x6a1b9a, 0x0d47a1, 0xad1457, 0xef6c00, 0x263238];
const KAMEEZ = [0xe58fb0, 0x6cc0bc, 0xf2c14e, 0x9575cd, 0xef6c00, 0x4fc3a1, 0xf4f4ef, 0xc62828, 0x1e88e5, 0xa5d6a7];
const SALWARS = [0xf4f4ef, 0xeee6d2, 0x26272b];
const DUPATTAS = [0xf4f4ef, 0xf06292, 0xffd54f, 0x26a69a, 0x7e57c2, 0xff7043];
const BURQAS = [0x16161a, 0x1c1b20, 0x202028];
const BAGS = [0xe8e4d8, 0xe8c84a, 0x9fc78a, 0xb83a3a, 0x5a7fb8, 0xb59a6a, 0xf0f0ea];

// extra pseudo-random numbers from the sim's three values (deterministic)
export function hash3(a, b, c, k) { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7 + k * 19.19) * 43758.5453; return s - Math.floor(s); }
const pick = (L, u) => L[Math.floor(u * L.length) % L.length];
// pick, skipping colours too close to `not` (so borders, blouses and dupattas contrast)
const pickNot = (L, u, not) => {
  const a = new THREE.Color(not), b = new THREE.Color(), i0 = Math.floor(u * L.length) % L.length;
  for (let j = 0; j < L.length; j++) { const h = L[(i0 + j) % L.length]; b.setHex(h); if (Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) > 0.45) return h; }
  return L[i0];
};
const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k).getHex();

// Look table. legs < 0.33 -> a woman (so spawnDriver's legs >= 0.6 is always a man):
//   sari 17%, elder sari over the head 5%, salwar-kameez 8%, burqa 3%
// men (by hash): shirt + trousers 40%, T-shirt + jeans 10%, elder kurta + topi 12%, long kurta + skullcap 5%
export const LOOKS = ['shirt', 'tee', 'kurtaTopi', 'kurtaCap', 'sari', 'sariHead', 'salwar', 'burqa'];
export function lookOf(shirt, legs, skin) {
  const h = (k) => hash3(shirt, legs, skin, k);
  const sk = pick(SKINS, skin), black = pick(BLACK_HAIR, h(5)), grey = pick(GREY_HAIR, h(5));
  let name;
  if (legs < 0.33) { const u = legs / 0.33; name = u < 0.515 ? 'sari' : u < 0.667 ? 'sariHead' : u < 0.909 ? 'salwar' : 'burqa'; }
  else { const u = h(1); name = u < 0.597 ? 'shirt' : u < 0.746 ? 'tee' : u < 0.925 ? 'kurtaTopi' : 'kurtaCap'; }
  const body = legs < 0.33 ? (name === 'salwar' ? 'salwar' : 'wrap') : 'man';
  const mask = { shirt: PART.seat | PART.collar, tee: PART.seat, kurtaTopi: PART.kurta | PART.topi | PART.collar, kurtaCap: PART.kurta | PART.skullcap | PART.collar, sari: PART.hairBun | PART.palluBack, sariHead: PART.hood, burqa: PART.hood }[name] || 0;
  const L = { name, body, mask, female: legs < 0.33, legs: !['sari', 'sariHead', 'burqa'].includes(name), sx: legs < 0.33 ? WOMAN.sx : MAN.sx, scale: 1, bag: 0, bagHex: pick(BAGS, h(11)) };
  let A, C, D, E = black, F = sk;
  if (name === 'shirt') { A = pick(SHIRTS, shirt); C = pick(TROUSERS, h(3)); D = shade(A, 0.86); if (h(2) >= 0.5) F = A; if (h(9) < 0.1) E = grey; }
  else if (name === 'tee') { A = pick(TEES, shirt); C = pick(JEANS, h(3)); D = A; }
  else if (name === 'kurtaTopi') { A = pick(KURTAS, shirt); C = pick(PYJAMAS, h(3)); D = A; E = grey; F = A; if (h(4) < 0.5) { L.mask |= PART.gamcha; D = pick(GAMCHAS, h(10)); } }
  else if (name === 'kurtaCap') { A = pick(KURTAS, shirt); C = pick(PYJAMAS, h(3)); D = A; F = A; if (h(9) < 0.4) E = grey; }
  else if (name === 'sari' || name === 'sariHead') { C = pick(SARIS, shirt); D = pickNot(BORDERS, h(4), C); A = h(8) < 0.3 ? C : pickNot(BLOUSES, h(8), C); if (name === 'sariHead' || h(9) < 0.1) E = grey; } // F (midriff, forearms) = skin
  else if (name === 'salwar') { A = pick(KAMEEZ, shirt); C = h(3) < 0.35 ? shade(A, 0.8) : pick(SALWARS, h(3)); D = pickNot(DUPATTAS, h(4), A); F = A; }
  else { A = C = D = F = pick(BURQAS, shirt); E = A; }
  L.hex = [A, sk, C, D, E, F];
  if (!L.female && h(12) < 0.55) L.mask |= PART.moustache;
  if (name === 'kurtaCap' && h(13) < 0.8) L.mask |= PART.beard;
  if (name === 'sari' || name === 'sariHead') L.mask |= PART.face | (h(12) < 0.8 ? PART.bindi : 0);
  if (name !== 'burqa' && h(6) < 0.2) L.bag = h(7) < 0.5 ? -1 : 1; // ~20% carry a cloth bag in one hand
  return L;
}
// linear-RGB slot colours for a look (Float32Array(18)) and its bag colour (18, slot A used)
export function lookLinear(L) {
  const lin = new Float32Array(18), bag = new Float32Array(18).fill(1), c = new THREE.Color();
  L.hex.forEach((h, k) => { c.setHex(h); lin[k * 3] = c.r; lin[k * 3 + 1] = c.g; lin[k * 3 + 2] = c.b; });
  c.setHex(L.bagHex); bag[0] = c.r; bag[1] = c.g; bag[2] = c.b;
  return { lin, bag };
}
// the player on foot (fictional): light-blue half-sleeve shirt, dark trousers, white cap
export const PLAYER_HEX = [0x7fb3e0, 0x9a6440, 0x2d3142, 0x6f9fcc, 0x15100d, 0x9a6440];
