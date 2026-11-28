// Low-poly models for traffic and people, each merged into ONE geometry with
// vertex colours so a whole fleet renders as a single InstancedMesh.
// Parts painted 0xffffff take the per-instance tint colour.
import * as THREE from 'three';
import { riderGeometry } from './people.js';

const WHITE = 0xffffff;

class Parts {
  constructor() { this.list = []; }
  add(geo, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    this.list.push(g);
    return this;
  }
  addBaked(g) { this.list.push(g); return this; } // a geometry that already carries its vertex colours (position, normal, color)
  box(w, h, d, hex, x, y, z, rx, ry, rz) { return this.add(new THREE.BoxGeometry(w, h, d), hex, x, y, z, rx, ry, rz); }
  wheel(r, w, x, y, z) { return this.add(new THREE.CylinderGeometry(r, r, w, 7, 1), 0x161616, x, y, z, 0, 0, Math.PI / 2); }
  build() {
    let n = 0; for (const g of this.list) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    for (const g of this.list) {
      pos.set(g.attributes.position.array, o * 3); nrm.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }
}

// a seated rider (people.js shapes, colours baked in, never pure white). y, z: the
// hip on the seat; o: { hands: [half width, y, z] of the grips, feet: [x, y, z], lean, female, side }
const BIKE_POSE = { hands: [0.27, 1.06, -0.6], feet: [0.2, 0.33, -0.2], lean: 0.32 };
function rider(P, y, z, shirt = 0xffffff, skin = 0x8d5a3b, cap = 0, o = BIKE_POSE) {
  P.addBaked(riderGeometry({ ...BIKE_POSE, ...o, y, z, shirt, skin, cap }));
}

export function bikeGeometry(withRider = true, pillion = false, bar = true) {
  const P = new Parts();
  P.wheel(0.3, 0.1, 0, 0.3, -0.7).wheel(0.3, 0.1, 0, 0.3, 0.68);
  P.box(0.3, 0.32, 1.0, WHITE, 0, 0.55, 0.05);           // body panel (tint)
  P.box(0.26, 0.5, 0.25, WHITE, 0, 0.75, -0.55, -0.35);  // front shield
  P.box(0.3, 0.1, 0.55, 0x1b1b1b, 0, 0.8, 0.25);         // seat
  if (bar) P.box(0.62, 0.04, 0.04, 0x888888, 0, 1.05, -0.62); // handlebar
  P.box(0.12, 0.08, 0.04, 0xfff2b0, 0, 0.92, -0.72);     // headlamp
  if (withRider) rider(P, 0.9, 0.2, 0xe0e0e0);
  if (withRider && pillion) rider(P, 0.93, 0.6, 0xc2185b, 0x7a4b30, 0, { female: true, side: true, feet: [0, 0.4, 0], lean: 0.05 }); // a woman in a sari, side-saddle
  else P.box(0.08, 0.5, 0.08, 0x333333, 0.18, 0.25, 0.3, 0, 0, 0.35); // side stand
  return P.build();
}

export function autoGeometry(withRider = true, canopy = 0xf7c600, bar = true) {
  const P = new Parts();
  P.box(1.3, 0.55, 1.15, 0x1d1d1f, 0, 0.7, 0.68);
  P.add(new THREE.CylinderGeometry(0.42, 0.6, 0.9, 4), 0x1d1d1f, 0, 0.85, -0.95, 0, Math.PI / 4);
  P.box(0.7, 0.35, 0.08, 0xf7c600, 0, 1.12, -1.22);
  { const roof = new THREE.CylinderGeometry(0.7, 0.7, 1.95, 10, 1, false, -Math.PI / 2, Math.PI); roof.rotateX(-Math.PI / 2); roof.scale(1, 0.42, 1); P.add(roof, canopy, 0, 1.78, 0.22); // rounded canopy (curve up, open side down)
    const inner = roof.clone(), ix = inner.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } const n = inner.attributes.normal.array; for (let i = 0; i < n.length; i++) n[i] = -n[i]; P.add(inner, new THREE.Color(canopy).multiplyScalar(0.6).getHex(), 0, 1.78, 0.22); } // inward-facing roof lining (flipped winding + normals) so the canopy is solid from inside/below
  P.box(1.38, 0.75, 0.06, canopy, 0, 1.45, 1.2);
  P.box(0.05, 0.95, 0.05, 0x1d1d1f, -0.62, 1.4, -0.6).box(0.05, 0.95, 0.05, 0x1d1d1f, 0.62, 1.4, -0.6);
  P.box(1.1, 0.55, 0.03, 0x6f9fb0, 0, 1.5, -0.62);
  P.box(1.15, 0.14, 0.5, 0x7a2622, 0, 1.12, 0.78);
  if (bar) P.box(0.56, 0.035, 0.035, 0x2a2a2a, 0, 1.22, -0.66); // handlebar
  if (withRider) rider(P, 0.98, -0.2, 0xd8c9a3, 0x8d5a3b, 0, { hands: [0.25, 1.22, -0.64], feet: [0.17, 0.5, -0.7], lean: 0.12 });
  P.wheel(0.27, 0.16, 0, 0.27, -1.05).wheel(0.27, 0.16, -0.62, 0.27, 0.78).wheel(0.27, 0.16, 0.62, 0.27, 0.78);
  P.box(0.14, 0.08, 0.03, 0xd23a2a, -0.5, 0.85, 1.27).box(0.14, 0.08, 0.03, 0xd23a2a, 0.5, 0.85, 1.27);
  return P.build();
}

export function carGeometry() {
  const P = new Parts();
  P.box(1.65, 0.62, 3.8, WHITE, 0, 0.6, 0);               // lower body (tint)
  P.box(1.48, 0.55, 2.0, 0x26323a, 0, 1.18, 0.25);        // glasshouse
  P.box(1.5, 0.08, 1.9, WHITE, 0, 1.48, 0.3);              // roof (tint)
  P.box(0.3, 0.12, 0.04, 0xfff6d0, -0.55, 0.72, -1.91).box(0.3, 0.12, 0.04, 0xfff6d0, 0.55, 0.72, -1.91);
  P.box(0.3, 0.12, 0.04, 0xc0392b, -0.6, 0.75, 1.91).box(0.3, 0.12, 0.04, 0xc0392b, 0.6, 0.75, 1.91);
  P.box(1.67, 0.12, 3.82, 0x2b2b2b, 0, 0.32, 0);          // bumpers / sill
  for (const [x, z] of [[-0.78, -1.2], [0.78, -1.2], [-0.78, 1.2], [0.78, 1.2]]) P.wheel(0.32, 0.22, x, 0.32, z);
  return P.build();
}

// Red-and-cream state-transport style bus. The destination board is blank.
export function busGeometry() {
  const P = new Parts();
  P.box(2.5, 2.25, 10.4, 0xc0262d, 0, 1.6, 0);
  P.box(2.53, 0.32, 10.43, 0xf1e2b8, 0, 1.25, 0);          // cream waist stripe
  P.box(2.54, 0.7, 8.6, 0x253038, 0, 2.15, 0.6);           // side windows
  P.box(2.2, 0.9, 0.05, 0x253038, 0, 2.05, -5.21);          // windscreen
  P.box(1.6, 0.3, 0.06, 0x111111, 0, 2.62, -5.22);          // blank destination board
  P.box(2.52, 0.12, 10.42, 0xe9d9a8, 0, 2.76, 0);           // roof edge
  P.box(0.3, 0.15, 0.05, 0xfff6d0, -0.85, 0.85, -5.22).box(0.3, 0.15, 0.05, 0xfff6d0, 0.85, 0.85, -5.22);
  for (const z of [-3.6, 3.3]) { P.wheel(0.5, 0.3, -1.12, 0.5, z); P.wheel(0.5, 0.3, 1.12, 0.5, z); }
  return P.build();
}

export function tractorGeometry(withRider = true, bar = true) {
  const P = new Parts();
  P.box(0.9, 0.7, 2.0, WHITE, 0, 1.0, -0.6);               // bonnet (tint)
  P.box(1.2, 0.25, 1.4, 0x333333, 0, 0.85, 0.7);            // chassis
  P.box(0.5, 0.12, 0.5, 0x1b1b1b, 0, 1.45, 0.9);            // seat
  P.box(0.08, 0.9, 0.08, 0x444444, 0.3, 1.7, -1.1);         // exhaust
  if (bar) P.box(0.5, 0.05, 0.05, 0x666666, 0, 1.6, 0.3);   // steering bar
  if (withRider) rider(P, 1.52, 0.78, 0xf2f2f2, 0x8d5a3b, 0, { hands: [0.2, 1.62, 0.32], feet: [0.22, 1.0, 0.25], lean: 0.15 });
  P.wheel(0.75, 0.45, -0.85, 0.75, 0.8).wheel(0.75, 0.45, 0.85, 0.75, 0.8);
  P.wheel(0.42, 0.22, -0.6, 0.42, -1.3).wheel(0.42, 0.22, 0.6, 0.42, -1.3);
  return P.build();
}

export const VEHICLE_GEOMETRY = {
  bike: () => bikeGeometry(true), bike2: () => bikeGeometry(true, true), auto: () => autoGeometry(true), autoTarp: () => autoGeometry(true, 0x2f5f8f),
  car: carGeometry, bus: busGeometry, tractor: tractorGeometry,
};

// Vehicles the player takes: no baked rider (the player's own animated figure,
// player.js, drives them; left behind they stand empty) and the handlebar /
// steering bar as its own small geometry so it can turn with the steering.
// bar.at: pivot in the vehicle frame (turns about a vertical axis there).
const BARS = { bike: { at: [0, 1.05, -0.62], w: 0.62, t: 0.04, hex: 0x888888 }, auto: { at: [0, 1.22, -0.66], w: 0.56, t: 0.035, hex: 0x2a2a2a }, tractor: { at: [0, 1.6, 0.3], w: 0.5, t: 0.05, hex: 0x666666 } };
BARS.bike2 = BARS.bike; BARS.autoTarp = BARS.auto;
export const PLAYER_VEHICLE_GEOMETRY = {
  bike: () => bikeGeometry(false, false, false), bike2: () => bikeGeometry(false, false, false),
  auto: () => autoGeometry(false, 0xf7c600, false), autoTarp: () => autoGeometry(false, 0x2f5f8f, false),
  car: carGeometry, bus: busGeometry, tractor: () => tractorGeometry(false, false),
};
export function barOf(type) {
  const b = BARS[type]; if (!b) return null;
  const P = new Parts(); P.box(b.w, b.t, b.t, b.hex, 0, 0, 0); P.box(b.t, 0.14, b.t, b.hex, 0, -0.07, 0.02); // bar + a short stem
  return { geo: P.build(), at: b.at };
}

// Fictional traffic police: khaki uniform, white cap, on a white motorbike; and a jeep with a light bar.
export function policeBikeGeometry() {
  const P = new Parts();
  P.wheel(0.3, 0.1, 0, 0.3, -0.7).wheel(0.3, 0.1, 0, 0.3, 0.68);
  P.box(0.32, 0.34, 1.05, 0xf2f2f2, 0, 0.56, 0.05);
  P.box(0.28, 0.55, 0.25, 0xf2f2f2, 0, 0.78, -0.55, -0.35);
  P.box(0.3, 0.1, 0.55, 0x1b1b1b, 0, 0.82, 0.25);
  P.box(0.4, 0.3, 0.3, 0x1f3f8f, 0, 0.75, 0.72); // pannier box
  P.box(0.62, 0.04, 0.04, 0x888888, 0, 1.06, -0.62);     // handlebar
  rider(P, 0.92, 0.2, 0xb59a5e, 0x8d5a3b, 0xf4f4f0, { ...BIKE_POSE, sleeves: true });
  return P.build();
}
export function jeepGeometry() {
  const P = new Parts();
  P.box(1.7, 0.8, 3.9, 0xf2f2f2, 0, 0.75, 0);
  P.box(1.6, 0.7, 2.2, 0x2a3640, 0, 1.45, 0.4);
  P.box(1.65, 0.08, 2.3, 0xf2f2f2, 0, 1.82, 0.4);
  P.box(1.72, 0.18, 3.92, 0x1f3f8f, 0, 0.95, 0); // blue stripe
  P.box(1.0, 0.14, 0.3, 0x333333, 0, 1.93, 0.2); // light bar base
  for (const [x, z] of [[-0.8, -1.25], [0.8, -1.25], [-0.8, 1.25], [0.8, 1.25]]) P.wheel(0.38, 0.26, x, 0.38, z);
  return P.build();
}
