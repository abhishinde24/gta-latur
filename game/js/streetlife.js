// Renders the street clutter placed by clutter.js: poles + LED lamps, sagging
// wires (one LineSegments), parked bikes / autos / cars (instanced), handcarts,
// chai stalls, neem trees, the paved apron round the Golai and night light pools.
import * as THREE from 'three';
import { bikeGeometry, autoGeometry, carGeometry } from './models.js';
import { concreteTexture, textBoard } from './textures.js';
import { ORDER, flatMaterial } from './world.js';

function mergeColored(parts) { // parts: [geo, hex, matrix?]
  let n = 0; const gs = [];
  for (const [geo, hex, m] of parts) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()); if (m) g.applyMatrix4(m);
    const c = new THREE.Color(hex), k = g.attributes.position.count, a = new Float32Array(k * 3);
    for (let i = 0; i < k; i++) { a[3 * i] = c.r; a[3 * i + 1] = c.g; a[3 * i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); gs.push(g); n += k;
  }
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
  for (const g of gs) { const k = g.attributes.position.count; P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += k; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(C, 3));
  out.computeBoundingSphere();
  return out;
}
const T = (x, y, z, ry = 0, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1));

export function radialTexture() { // soft round light pool
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function spillTexture() { // radial falloff for the RingGeometry's uv (v = 0 inner .. 1 outer)
  const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 64, 0, 0); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 4, 64);
  const t = new THREE.CanvasTexture(c); return t;
}
function poleGeometry() {
  return mergeColored([
    [new THREE.CylinderGeometry(0.11, 0.17, 8.2, 5, 1, true), 0xa8a39a, T(0, 4.1, 0)],
    [new THREE.BoxGeometry(1.6, 0.1, 0.1), 0x5f5b55, T(0, 7.6, 0)],
    [new THREE.BoxGeometry(0.8, 0.08, 0.08), 0x5f5b55, T(0, 6.9, 0)],
    ...[-0.6, 0, 0.6].map((x) => [new THREE.BoxGeometry(0.08, 0.16, 0.08), 0xd9d4c8, T(x, 7.73, 0)]),
    [new THREE.BoxGeometry(0.35, 0.5, 0.25), 0x6b6f72, T(0, 5.8, 0.15)], // junction box
  ]);
}
function lampArmGeometry() { // local -z points over the road
  return mergeColored([[new THREE.BoxGeometry(0.06, 0.06, 1.7), 0x6b6f72, T(0, 6.6, -0.85, 0, -0.12)]]);
}
function cartGeometry() {
  const fruit = [0xf5a623, 0xd9402c, 0x8bc34a, 0xf4d03f];
  const parts = [
    [new THREE.BoxGeometry(2.0, 0.12, 1.1), 0x7a5232, T(0, 0.85, 0)],
    [new THREE.BoxGeometry(0.06, 0.06, 1.6), 0x6a4528, T(0.9, 0.82, 0.3, 0, 0.1)],
    [new THREE.CylinderGeometry(0.42, 0.42, 0.08, 12), 0x2a2a2a, T(-0.55, 0.42, 0.6, 0, Math.PI / 2)],
    [new THREE.CylinderGeometry(0.42, 0.42, 0.08, 12), 0x2a2a2a, T(-0.55, 0.42, -0.6, 0, Math.PI / 2)],
    [new THREE.CylinderGeometry(0.03, 0.03, 1.5, 4), 0x555555, T(0, 1.6, 0)],
    [new THREE.ConeGeometry(1.2, 0.45, 8), 0xe8e2d0, T(0, 2.45, 0)],
  ];
  for (let i = 0; i < 8; i++) parts.push([new THREE.SphereGeometry(0.22, 6, 4), fruit[i % 4], T(-0.75 + (i % 4) * 0.5, 1.02, i < 4 ? -0.25 : 0.25)]);
  return mergeColored(parts);
}
function tapriGeometry() {
  return mergeColored([
    [new THREE.BoxGeometry(2.4, 1.1, 1.6), 0x6b7f8c, T(0, 0.55, 0)],
    [new THREE.BoxGeometry(2.6, 0.06, 2.4), 0xa8b0b5, T(0, 2.4, 0.3, 0, -0.12)],
    ...[[-1.15, -0.7], [1.15, -0.7], [-1.15, 1.3], [1.15, 1.3]].map(([x, z]) => [new THREE.BoxGeometry(0.06, 2.4, 0.06), 0x555555, T(x, 1.2, z)]),
    [new THREE.CylinderGeometry(0.18, 0.2, 0.3, 8), 0x9a9a9a, T(-0.6, 1.25, 0)], // kettle
    [new THREE.CylinderGeometry(0.22, 0.22, 0.1, 10), 0x333333, T(-0.6, 1.12, 0)],
    [new THREE.BoxGeometry(0.5, 0.3, 0.3), 0xe0c070, T(0.5, 1.25, 0)],        // biscuit jars
    [new THREE.BoxGeometry(1.8, 0.4, 0.3), 0x8a6a4a, T(0, 0.2, 1.4)],         // bench
  ]);
}
function neemGeometry() {
  const parts = [[new THREE.CylinderGeometry(0.16, 0.28, 3.2, 6), 0x5e4630, T(0, 1.6, 0)]];
  for (const [x, y, z, r] of [[0, 4.2, 0, 1.9], [1.1, 3.8, 0.4, 1.4], [-1.0, 3.9, -0.3, 1.5], [0.2, 4.6, -1.0, 1.3], [-0.3, 4.9, 0.9, 1.2]]) {
    const g = new THREE.IcosahedronGeometry(r, 0); g.scale(1, 0.72, 1);
    parts.push([g, 0xffffff, T(x, y, z)]);
  }
  // trunk stays brown; crowns take the instance tint (they are white in the geometry)
  return mergeColored(parts);
}

export function buildStreetLife(scene, clutter) {
  const root = new THREE.Group(); root.name = 'street life';
  scene.add(root);
  if (!clutter || !clutter.apron) return { root, setNight() {}, stats: {} };
  const d = new THREE.Object3D(); const col = new THREE.Color();
  const vc = new THREE.MeshLambertMaterial({ vertexColors: true });
  const inst = (geo, mat, items, place, name, shadow = true) => {
    if (!items.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => { place(it, i, m); d.updateMatrix(); m.setMatrixAt(i, d.matrix); });
    m.computeBoundingSphere(); m.renderOrder = ORDER.solid; m.castShadow = shadow; m.receiveShadow = true; m.name = name;
    root.add(m); return m;
  };
  const base = (it, y = 0) => { d.position.set(it.x, y, it.z); d.rotation.set(0, it.yaw || 0, 0); d.scale.set(1, 1, 1); };
  inst(poleGeometry(), vc, clutter.poles, (p) => base(p), 'electric poles', false);
  const lamps = clutter.poles.filter((p) => p.lamp);
  inst(lampArmGeometry(), vc, lamps, (p) => base(p), 'lamp arms', false);
  const headMat = new THREE.MeshLambertMaterial({ color: 0xd8dde0, emissive: 0x000000 });
  const headGeo = new THREE.BoxGeometry(0.32, 0.1, 0.6); headGeo.translate(0, 6.42, -1.65);
  inst(headGeo, headMat, lamps, (p) => base(p), 'LED lamp heads', false);
  // light pools on the road under the lamps (additive, only visible at night)
  const poolMat = new THREE.MeshBasicMaterial({ color: 0xffe9c4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: true, map: radialTexture() });
  const poolGeo = new THREE.CircleGeometry(9, 20); poolGeo.rotateX(-Math.PI / 2); poolGeo.translate(0, 0.12, -2.2);
  const pools = inst(poolGeo, poolMat, lamps, (p) => base(p), 'lamp light pools', false);
  if (pools) pools.renderOrder = ORDER.solid + 5;
  // street-light pools along every street (sodium orange in lanes, white LED on main roads)
  const lpMat = new THREE.MeshBasicMaterial({ color: 0xffb46a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, map: radialTexture() });
  const lpGeo = new THREE.CircleGeometry(6.5, 14); lpGeo.rotateX(-Math.PI / 2); lpGeo.translate(0, 0.12, 0);
  const lpools = inst(lpGeo, lpMat, clutter.lanePools || [], (q, i, m) => { d.position.set(q.x, 0, q.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); m.setColorAt(i, col.setHex(q.major ? 0xfff1dc : 0xffb46a)); }, 'street light pools', false);
  if (lpools) lpools.renderOrder = ORDER.solid + 5;
  // wires: catenaries as line segments
  {
    const pos = [];
    for (const [x1, y1, z1, x2, y2, z2, sag] of clutter.wires) {
      const n = 8; let px = x1, py = y1, pz = z1;
      for (let i = 1; i <= n; i++) {
        const t = i / n, x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t, y = y1 + (y2 - y1) * t - sag * 4 * t * (1 - t);
        pos.push(px, py, pz, x, y, z); px = x; py = y; pz = z;
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const wires = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1d1d1f })); wires.name = 'overhead wires'; wires.renderOrder = ORDER.solid;
    root.add(wires);
  }
  const BIKE = [0x1f2a44, 0x8c1d22, 0x222222, 0xd6d6d6, 0x2f5f9e, 0x5a5a5a, 0x7a1f5c];
  const bikeMesh = inst(bikeGeometry(false), vc, clutter.bikes, (b, i, m) => { base(b); m.setColorAt(i, col.setHex(BIKE[Math.floor(b.tint * BIKE.length)])); }, 'parked motorbikes', false);
  const autoMesh = inst(autoGeometry(false), vc, clutter.autos, (a) => base(a), 'parked autos');
  const CAR = [0xf2f2f2, 0xc9ccd1, 0x9a1f24, 0x1f4e8c, 0x2a2a2a, 0xe8d8b0];
  inst(carGeometry(), vc, clutter.cars, (c, i, m) => { base(c); m.setColorAt(i, col.setHex(CAR[Math.floor(c.tint * CAR.length)])); }, 'parked cars');
  inst(cartGeometry(), vc, clutter.carts, (c) => base(c), 'handcarts', false);
  inst(tapriGeometry(), vc, clutter.tapris, (t) => base(t), 'chai stalls');
  for (const t of clutter.tapris) { // board: "चहा" (tea)
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshLambertMaterial({ map: textBoard('चहा', '#f4d03f', '#7a1d12', 512, 160), side: THREE.DoubleSide }));
    b.position.set(t.x, 2.75, t.z); b.rotation.y = t.yaw; b.translateZ(-0.6); b.name = 'tea stall board'; root.add(b);
  }
  const NEEM = [0x4d6b2c, 0x5a7a33, 0x445f27, 0x6a8a3c];
  inst(neemGeometry(), vc, clutter.trees, (t, i, m) => { d.position.set(t.x, 0, t.z); d.rotation.set(0, t.tone * 6.28, 0); d.scale.setScalar(t.s); m.setColorAt(i, col.setHex(NEEM[Math.floor(t.tone * NEEM.length)])); }, 'neem trees');
  // paved apron between the ring wall and the roundabout
  const A = clutter.apron;
  const ct = concreteTexture().clone(); ct.repeat.set(1, 1); ct.needsUpdate = true;
  const apronGeo = new THREE.RingGeometry(A.r0, A.r1 + 0.6, 72, 2); apronGeo.rotateX(-Math.PI / 2);
  { // world-space uv
    const p = apronGeo.attributes.position, uv = apronGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 5, p.getZ(i) / 5);
  }
  const apron = new THREE.Mesh(apronGeo, new THREE.MeshLambertMaterial({ map: ct, color: 0xd6d0c4, depthTest: false, depthWrite: false }));
  apron.position.set(A.x, 0.06, A.z); apron.renderOrder = ORDER.pad; apron.receiveShadow = true; apron.name = 'Golai apron paving';
  root.add(apron);
  void flatMaterial;
  // warm light spilling from the lit arcade onto the paving (night)
  const spillMat = new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, map: spillTexture() });
  const spillGeo = new THREE.RingGeometry(A.r0, A.r0 + 9, 72, 1);
  { const p = spillGeo.attributes.position, uv = spillGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5, (Math.hypot(p.getX(i), p.getY(i)) - A.r0) / 9); }
  spillGeo.rotateX(-Math.PI / 2);
  const spill = new THREE.Mesh(spillGeo, spillMat);
  spill.position.set(A.x, 0.15, A.z); spill.renderOrder = ORDER.solid + 5; spill.name = 'arcade light spill';
  root.add(spill);

  return {
    root,
    stats: clutter.counts,
    // a parked bike / auto was taken by the player: hide that instance
    hideParked(kind, i) {
      const m = kind === 'bike' ? bikeMesh : autoMesh; if (!m) return;
      const z = new THREE.Matrix4().makeScale(0, 0, 0); m.setMatrixAt(i, z); m.instanceMatrix.needsUpdate = true;
    },
    setNight(f) {
      headMat.emissive.setRGB(1.0 * f, 0.97 * f, 0.9 * f);
      poolMat.opacity = 0.45 * f;
      lpMat.opacity = 0.38 * f;
      poolMat.visible = lpMat.visible = spillMat.visible = f > 0.05; // transparent decals cost fill-rate: skip them by day
      spillMat.opacity = 0.55 * f;
    },
  };
}
