// Hand-built Ganj Golai: the white two-storey arcaded ring on the OSM
// footprint, and the Jay Jagdamba temple (saffron gateway pavilion, ribbed
// dome, gold kalash, flags) on the bearing of the temple node from the data.
//
// Measured from the data: outer wall radius (OSM "Ganj Golai Market" way),
// temple node position. Invented (not in the data): ring depth, storey
// heights, bay count, all ornament; sizes estimated from ratios in the
// reference photos (dome width ~ gateway width, kalash tip ~2x parapet height).
import * as THREE from 'three';
import { plasterTexture, concreteTexture, boardAtlas, shopAtlas, domeTexture, textBoard, BOARD_NAMES, templeHallTexture, festiveBannerTexture, drumTexture } from './textures.js';
import { ORDER } from './world.js';
import { gateBearing } from './layout.js';

export const GOLAI = {
  depth: 9.0,      // ring building depth (invented)
  h1: 4.6,         // top of ground storey (arcade + board band)
  h2: 8.2,         // roof
  rail: 1.0,       // balustrade height
  bayTarget: 4.05, // ~4 m bays
  arcade: 2.5,     // arcade walkway depth
  gateBays: 3,
};

// Instanced Lambert material whose map is an atlas; per-instance tile index.
export function atlasMaterial(params, cols, rows) {
  const m = new THREE.MeshLambertMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTile;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = (vMapUv + vec2(mod(aTile, ${cols.toFixed(1)}), ${(rows - 1).toFixed(1)} - floor(aTile / ${cols.toFixed(1)}))) / vec2(${cols.toFixed(1)}, ${rows.toFixed(1)});
#endif
#ifdef USE_EMISSIVEMAP
  vEmissiveMapUv = (vEmissiveMapUv + vec2(mod(aTile, ${cols.toFixed(1)}), ${(rows - 1).toFixed(1)} - floor(aTile / ${cols.toFixed(1)}))) / vec2(${cols.toFixed(1)}, ${rows.toFixed(1)});
#endif`);
  };
  m.customProgramCacheKey = () => `atlas-${cols}x${rows}`;
  return m;
}

function archShape(w, h, y0, openW, spring, cusps = 0) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, y0); s.lineTo(w / 2, y0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.lineTo(-w / 2, y0);
  s.holes.push(archHole(openW, spring, y0 === 0 ? 0.03 : y0 + 0.4, cusps));
  return s;
}
// arch opening: straight jambs from yb to spring, then a round (or cusped) head
function archHole(openW, spring, yb, cusps = 0) {
  const r = openW / 2, p = new THREE.Path();
  p.moveTo(-r, yb); p.lineTo(-r, spring);
  const n = cusps ? 90 : 28;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI - (i / n) * Math.PI;
    let rr = r;
    if (cusps) rr = r * (0.86 + 0.14 * Math.abs(Math.cos(a * cusps)));
    p.lineTo(Math.cos(a) * rr, spring + Math.sin(a) * rr * (cusps ? 1.15 : 1));
  }
  p.lineTo(r, yb); p.lineTo(-r, yb);
  return p;
}
function extrude(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -depth);
  return g;
}

function colorGeo(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[3 * i] = c.r; a[3 * i + 1] = c.g; a[3 * i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
// merge geometries (non-indexed, position/normal/uv/color)
function merge(list) {
  const gs = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0; for (const g of gs) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), C = new Float32Array(n * 3);
  let o = 0;
  for (const g of gs) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) U.set(g.attributes.uv.array, o * 2);
    if (g.attributes.color) C.set(g.attributes.color.array, o * 3); else C.fill(1, o * 3, (o + c) * 3);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2)); out.setAttribute('color', new THREE.BufferAttribute(C, 3));
  out.computeBoundingSphere();
  return out;
}
function place(g, x, y, z, ry = 0, rx = 0, rz = 0) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(m);
}

export function buildGolai(golaiLm, templeLm, map, opts = {}) {
  const G = GOLAI;
  const root = new THREE.Group(); root.name = 'Ganj Golai (hand-built)';
  // R = facade radius from layout (roundabout inner edge); opts.R only for ?debug&ringR comparison renders
  const cx = golaiLm.x, cz = golaiLm.z, R = opts.R || golaiLm.r;
  const rIn = golaiLm.rIn || R - 11.5; // courtyard wall = OSM footprint (photo 07: open-air courtyard)
  const tb = templeLm ? gateBearing(map, golaiLm, templeLm) : 0; // gateway bearing (faces the main road pointing at the temple)
  const N = Math.round((2 * Math.PI * R) / G.bayTarget);
  const dA = (2 * Math.PI) / N;
  const bayW = 2 * R * Math.sin(dA / 2);
  const plaster = plasterTexture(); plaster.repeat.set(0.25, 0.25);
  const plasterMat = new THREE.MeshLambertMaterial({ map: plaster, color: 0xffffff });
  const nightables = []; // {mat, base, night}
  const mk = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.renderOrder = ORDER.solid; m.castShadow = true; m.receiveShadow = true; root.add(m); return m; };

  // bays (skip the gateway bays centred on the temple bearing)
  const gateHalf = Math.floor(G.gateBays / 2); // bays replaced by the gateway
  const bays = [];
  for (let k = 0; k < N; k++) {
    const off = k > N / 2 ? k - N : k;
    if (Math.abs(off) <= gateHalf) continue;
    bays.push(tb + k * dA);
  }
  const dummy = new THREE.Object3D();
  const setBay = (im, i, phi, radius, y = 0, extraRy = 0) => {
    dummy.position.set(cx + Math.cos(phi) * radius, y, cz + Math.sin(phi) * radius);
    dummy.rotation.set(0, Math.PI / 2 - phi + extraRy, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  };
  const instanced = (geo, mat, n, name) => { const im = new THREE.InstancedMesh(geo, mat, n); im.name = name; im.renderOrder = ORDER.solid; im.castShadow = true; im.receiveShadow = true; root.add(im); return im; };

  // ground floor arcade front: square pillars + round arches
  const openW = bayW - 0.75;
  const ground = extrude(archShape(bayW + 0.02, G.h1, 0, openW, 2.45), 0.55);
  const imG = instanced(ground, plasterMat, bays.length, 'golai arcade');
  // upper storey front with an arched verandah opening
  const upperShape = new THREE.Shape();
  upperShape.moveTo(-bayW / 2 - 0.01, G.h1); upperShape.lineTo(bayW / 2 + 0.01, G.h1); upperShape.lineTo(bayW / 2 + 0.01, G.h2); upperShape.lineTo(-bayW / 2 - 0.01, G.h2);
  upperShape.holes.push(archHole(bayW - 1.25, 6.45, G.h1 + 0.55, 0));
  const imU = instanced(extrude(upperShape, 0.45), plasterMat, bays.length, 'golai upper storey');
  // shutters behind the upper arches (green / grey / open dark)
  const shutterGeo = new THREE.PlaneGeometry(bayW - 1.0, G.h2 - G.h1 - 0.5); shutterGeo.translate(0, (G.h1 + G.h2) / 2 + 0.1, 0);
  const imS = instanced(shutterGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), bays.length, 'golai upper shutters');
  // shop fronts at the back of the arcade (atlas of shutters / open shops)
  const shops = shopAtlas();
  const shopMat = atlasMaterial({ map: shops.map, emissiveMap: shops.emissive, emissive: 0x000000 }, 4, 2);
  nightables.push({ mat: shopMat, day: 0x000000, night: 0xffe2b8, nightI: 1.0 });
  const shopGeo = new THREE.PlaneGeometry(bayW * 0.98, 3.9); shopGeo.translate(0, 1.95, 0);
  shopGeo.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(bays.length), 1));
  const imShop = instanced(shopGeo, shopMat, bays.length, 'golai shop fronts');
  // painted shop boards across the top of the arches
  const boardMat = atlasMaterial({ map: boardAtlas() }, 4, 4);
  const boardGeo = new THREE.PlaneGeometry(bayW - 0.25, 0.78); boardGeo.translate(0, 3.95, 0);
  const boardIdx = [];
  bays.forEach((phi, i) => { if ((i * 7) % 10 < 9) boardIdx.push([phi, i]); });
  boardGeo.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(boardIdx.map(([, i]) => (i * 5) % BOARD_NAMES.length)), 1));
  const imB = instanced(boardGeo, boardMat, boardIdx.length, 'golai shop boards');
  // balustrade on the flat roof
  const balParts = [];
  balParts.push(colorGeo(place(new THREE.BoxGeometry(bayW + 0.02, 0.14, 0.32), 0, G.h2 + G.rail, -0.12), 0xf0ece2));
  balParts.push(colorGeo(place(new THREE.BoxGeometry(bayW + 0.02, 0.12, 0.26), 0, G.h2 + 0.18, -0.12), 0xe6e1d6));
  balParts.push(colorGeo(place(new THREE.BoxGeometry(0.34, G.rail + 0.25, 0.34), -bayW / 2, G.h2 + (G.rail + 0.25) / 2, -0.12), 0xf2eee4));
  for (let b = 1; b < 9; b++) balParts.push(colorGeo(place(new THREE.BoxGeometry(0.08, G.rail - 0.2, 0.08), -bayW / 2 + (b * bayW) / 9, G.h2 + 0.2 + (G.rail - 0.2) / 2, -0.12), 0xf0ece2));
  const imBal = instanced(merge(balParts), new THREE.MeshLambertMaterial({ vertexColors: true }), bays.length, 'golai balustrade');
  imBal.castShadow = true;

  const c = new THREE.Color();
  bays.forEach((phi, i) => {
    setBay(imG, i, phi, R); setBay(imU, i, phi, R);
    setBay(imS, i, phi, R - 0.85);
    const v = (i * 2654435761 >>> 0) % 10;
    imS.setColorAt(i, c.setHex(v < 4 ? 0x3f7a5a : v < 7 ? 0x6d7b80 : 0x2a2f33));
    setBay(imShop, i, phi, R - G.arcade);
    shopGeo.attributes.aTile.array[i] = (i * 3 + (i >> 2)) % 8;
    setBay(imBal, i, phi, R);
  });
  boardIdx.forEach(([phi], j) => setBay(imB, j, phi, R + 0.04));

  // ---- photos 05/06: terracotta-painted pillar bases, a crowded band of boards, dishes + tanks on the roof
  {
    const pb = new THREE.BoxGeometry(0.82, 3.0, 0.2); pb.translate(0, 1.5, 0.06);
    const terra = new THREE.MeshLambertMaterial({ color: 0xc9714f, map: plaster });
    const ip = instanced(pb, terra, bays.length, 'golai pillar bases');
    bays.forEach((phi, i) => setBay(ip, i, phi - dA / 2, R));
    // second layer of smaller boards: every bay gets something, sizes vary
    const sb = new THREE.PlaneGeometry(1, 1);
    const sbGeo = sb.clone(); const small = [];
    bays.forEach((phi, i) => { if ((i * 7) % 10 >= 7 || (i % 3) === 0) small.push([phi, i]); });
    sbGeo.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(small.map(([, i]) => (i * 3 + 7) % BOARD_NAMES.length)), 1));
    const isb = instanced(sbGeo, boardMat, small.length, 'golai extra boards');
    small.forEach(([phi, i], j) => {
      const w = 1.6 + ((i * 37) % 10) / 10 * 1.6, h = 0.55 + ((i * 13) % 5) / 10, off = (((i * 7) % 3) - 1) * 0.8;
      dummy.position.set(cx + Math.cos(phi) * (R + 0.07) - Math.sin(phi) * off, 3.25 + ((i * 11) % 4) * 0.12, cz + Math.sin(phi) * (R + 0.07) + Math.cos(phi) * off);
      dummy.rotation.set(0, Math.PI / 2 - phi, 0); dummy.scale.set(w, h, 1); dummy.updateMatrix(); isb.setMatrixAt(j, dummy.matrix);
    });
    // roof clutter: satellite dishes and black water tanks on the terrace
    const dish = new THREE.SphereGeometry(0.45, 6, 2, 0, Math.PI * 2, 0, 0.9); dish.rotateX(-1.1); dish.translate(0, 0.9, 0);
    const tank = new THREE.CylinderGeometry(0.45, 0.45, 1.0, 8); tank.translate(0, 0.5, 0);
    const nd = 26, nt = 10;
    const idm = instanced(dish, new THREE.MeshLambertMaterial({ color: 0xeeeeea, side: THREE.DoubleSide }), nd, 'golai roof dishes');
    const itm = instanced(tank, new THREE.MeshLambertMaterial({ color: 0x1f1f21 }), nt, 'golai roof tanks');
    for (let k = 0; k < nd; k++) { const a = tb + 0.4 + (k / nd) * (Math.PI * 2 - 0.8), r = rIn + 2 + ((k * 7) % 5) * 1.7;
      dummy.position.set(cx + Math.cos(a) * r, G.h2, cz + Math.sin(a) * r); dummy.rotation.set(0, a * 3.1, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); idm.setMatrixAt(k, dummy.matrix); }
    for (let k = 0; k < nt; k++) { const a = tb + 0.7 + (k / nt) * (Math.PI * 2 - 1.4), r = (rIn + R) / 2 + ((k % 3) - 1) * 2.5;
      dummy.position.set(cx + Math.cos(a) * r, G.h2, cz + Math.sin(a) * r); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); itm.setMatrixAt(k, dummy.matrix); }
    void sb;
  }
  imS.instanceColor.needsUpdate = true; shopGeo.attributes.aTile.needsUpdate = true;

  // ---- courtyard face: the same arcade facing the open-air courtyard (photo 07)
  {
    const Ni = Math.round((2 * Math.PI * rIn) / G.bayTarget), dAi = (2 * Math.PI) / Ni, bwI = 2 * rIn * Math.sin(dAi / 2);
    const gapIn = Math.asin(1.8 / rIn) + dAi / 2;
    const ib = [];
    for (let k = 0; k < Ni; k++) { const phi = tb + (k + 0.5) * dAi; const d = Math.abs(Math.atan2(Math.sin(phi - tb), Math.cos(phi - tb))); if (d > gapIn) ib.push(phi); }
    const gI = instanced(extrude(archShape(bwI + 0.02, G.h1, 0, bwI - 0.75, 2.45), 0.5), plasterMat, ib.length, 'golai courtyard arcade');
    const uS = new THREE.Shape(); uS.moveTo(-bwI / 2 - 0.01, G.h1); uS.lineTo(bwI / 2 + 0.01, G.h1); uS.lineTo(bwI / 2 + 0.01, G.h2); uS.lineTo(-bwI / 2 - 0.01, G.h2);
    uS.holes.push(archHole(bwI - 1.25, 6.45, G.h1 + 0.55, 0));
    const uI = instanced(extrude(uS, 0.45), plasterMat, ib.length, 'golai courtyard upper');
    const bp = [colorGeo(place(new THREE.BoxGeometry(bwI + 0.02, 0.14, 0.3), 0, G.h2 + G.rail, -0.12), 0xf0ece2),
      colorGeo(place(new THREE.BoxGeometry(0.3, G.rail + 0.2, 0.3), -bwI / 2, G.h2 + (G.rail + 0.2) / 2, -0.12), 0xf2eee4)];
    for (let b = 1; b < 7; b++) bp.push(colorGeo(place(new THREE.BoxGeometry(0.08, G.rail - 0.2, 0.08), -bwI / 2 + (b * bwI) / 7, G.h2 + 0.2 + (G.rail - 0.2) / 2, -0.12), 0xf0ece2));
    const bI = instanced(merge(bp), new THREE.MeshLambertMaterial({ vertexColors: true }), ib.length, 'golai courtyard railing');
    const sI = instanced(shopGeo.clone(), shopMat, ib.length, 'golai courtyard shops');
    sI.geometry.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(ib.map((_, i) => (i * 5 + 3) % 8)), 1));
    ib.forEach((phi, i) => { setBay(gI, i, phi, rIn, 0, Math.PI); setBay(uI, i, phi, rIn, 0, Math.PI); setBay(bI, i, phi, rIn, 0, Math.PI); setBay(sI, i, phi, rIn + 2.38, 0, Math.PI); });
  }

  // cornices, arcade ceiling, roof, courtyard wall, plinth (lathes / rings)
  const ringMat = new THREE.MeshLambertMaterial({ color: 0xece7dc, map: plaster, side: THREE.DoubleSide });
  const lathe = (pts, mat, name, seg = 72) => mk(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat, name);
  const cornice = (y, out, h) => [[R - 0.6, y], [R + out, y], [R + out, y + h], [R - 0.6, y + h]];
  const cl = lathe([...cornice(G.h1 - 0.05, 0.28, 0.22), [R - 0.6, G.h1 - 0.05]], ringMat, 'golai floor cornice');
  const cr = lathe([...cornice(G.h2 - 0.1, 0.34, 0.22), [R - 0.6, G.h2 - 0.1]], ringMat, 'golai roof cornice');
  cl.position.set(cx, 0, cz); cr.position.set(cx, 0, cz);
  const ceil = new THREE.RingGeometry(R - G.arcade - 0.05, R - 0.3, 72, 1); ceil.rotateX(Math.PI / 2);
  const ce = mk(ceil, new THREE.MeshLambertMaterial({ color: 0xd8d2c6 }), 'golai arcade ceiling'); ce.position.set(cx, 4.05, cz);
  const ceilI = new THREE.RingGeometry(rIn + 0.3, rIn + 2.45, 64, 1); ceilI.rotateX(Math.PI / 2);
  const ceI = mk(ceilI, new THREE.MeshLambertMaterial({ color: 0xd8d2c6 }), 'golai courtyard arcade ceiling'); ceI.position.set(cx, 4.05, cz);
  const roofG = new THREE.RingGeometry(rIn, R - 0.2, 72, 2); roofG.rotateX(-Math.PI / 2);
  const conc = concreteTexture(); conc.repeat.set(0.15, 0.15);
  const roof = mk(roofG, new THREE.MeshLambertMaterial({ map: conc, color: 0x8f877a }), 'golai roof'); // weathered dark terrace (photo 07) roof.position.set(cx, G.h2, cz);
  // courtyard side: back wall of the inner arcade (gap at the passage)
  const gapI = Math.asin(1.8 / (rIn + 2.4));
  const innerW = mk(new THREE.CylinderGeometry(rIn + 2.4, rIn + 2.4, G.h2, 64, 1, true, Math.PI / 2 - tb + gapI, 2 * Math.PI - 2 * gapI), new THREE.MeshLambertMaterial({ map: plaster, side: THREE.DoubleSide, color: 0xe2dccf }), 'golai courtyard rear wall');
  innerW.position.set(cx, G.h2 / 2, cz);
  const gapA = (gateHalf + 0.5) * dA; // angular half-width of the gateway sector
  const backW = mk(new THREE.CylinderGeometry(R - G.arcade - 0.02, R - G.arcade - 0.02, G.h2, 72, 1, true, Math.PI / 2 - tb + gapA, 2 * Math.PI - 2 * gapA), new THREE.MeshLambertMaterial({ color: 0xd9d3c6, side: THREE.DoubleSide }), 'golai rear wall');
  backW.position.set(cx, G.h2 / 2, cz);
  const plinth = lathe([[R - G.arcade, 0], [R + 0.9, 0], [R + 0.9, 0.22], [R - G.arcade, 0.22]], new THREE.MeshLambertMaterial({ color: 0xb8b2a6 }), 'golai plinth');
  plinth.position.set(cx, 0, cz);
  const court = new THREE.CircleGeometry(rIn, 40); court.rotateX(-Math.PI / 2);
  const ct = mk(court, new THREE.MeshLambertMaterial({ map: conc }), 'golai courtyard'); ct.position.set(cx, 0.08, cz);

  // ---------------------------------------------------------------- temple gateway pavilion
  const gate = new THREE.Group(); gate.name = 'Jagdamba gateway';
  gate.position.set(cx + Math.cos(tb) * R, 0, cz + Math.sin(tb) * R);
  gate.rotation.y = Math.PI / 2 - tb;
  root.add(gate);
  const gw = G.gateBays * bayW + 0.4, gFront = 0.85, gBack = 3.4, gTop = 9.0;
  const saffron = new THREE.MeshLambertMaterial({ color: 0xe9873b });
  const maroon = new THREE.MeshLambertMaterial({ color: 0x8a2a22 });
  const yellow = new THREE.MeshLambertMaterial({ color: 0xf2c94c });
  const gadd = (geo, mat, x, y, z, name = 'gateway part') => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; m.renderOrder = ORDER.solid; m.name = name; gate.add(m); return m; };
  // front wall: ground floor three cusped arches, upper floor three cusped openings
  const front = new THREE.Shape();
  front.moveTo(-gw / 2, 0); front.lineTo(gw / 2, 0); front.lineTo(gw / 2, gTop); front.lineTo(-gw / 2, gTop); front.lineTo(-gw / 2, 0);
  const third = gw / 3;
  front.holes.push(archHole(third * 0.78, 2.25, 0.03, 5));
  front.holes.push(translatePath(archHole(third * 0.62, 2.0, 0.03, 5), -third));
  front.holes.push(translatePath(archHole(third * 0.62, 2.0, 0.03, 5), third));
  for (const dx of [-third, 0, third]) front.holes.push(translatePath(archHole(third * 0.62, 6.65, 5.55, 5), dx));
  gadd(extrude(front, 0.45), saffron, 0, 0, gFront, 'gateway front');
  // maroon pillars between the arches (ground and upper floors)
  for (const px of [-gw / 2 + 0.35, -third / 2, third / 2, gw / 2 - 0.35]) {
    gadd(new THREE.BoxGeometry(0.62, 4.5, 0.62), maroon, px, 2.25, gFront + 0.12, 'gateway pillar');
    gadd(new THREE.BoxGeometry(0.42, 3.8, 0.42), maroon, px, 5.2 + 1.9, gFront + 0.1, 'gateway upper pillar');
  }
  // side walls, roof, floor slab, dark interior
  gadd(new THREE.BoxGeometry(0.45, gTop, gFront + gBack), saffron, -gw / 2 + 0.22, gTop / 2, (gFront - gBack) / 2, 'gateway side');
  gadd(new THREE.BoxGeometry(0.45, gTop, gFront + gBack), saffron, gw / 2 - 0.22, gTop / 2, (gFront - gBack) / 2, 'gateway side');
  gadd(new THREE.BoxGeometry(gw + 0.5, 0.35, gFront + gBack + 0.3), maroon, 0, gTop + 0.1, (gFront - gBack) / 2, 'gateway roof slab');
  gadd(new THREE.BoxGeometry(gw - 0.9, 0.3, gFront + gBack - 0.5), maroon, 0, 4.75, (gFront - gBack) / 2, 'gateway floor band');
  gadd(new THREE.BoxGeometry(gw + 0.3, 0.55, 0.5), maroon, 0, 4.9, gFront + 0.2, 'gateway mid band');
  const innerMat = new THREE.MeshLambertMaterial({ color: 0x24160e, emissive: 0x000000 });
  nightables.push({ mat: innerMat, day: 0x0a0503, night: 0xffb070, nightI: 1.2 });
  gadd(new THREE.BoxGeometry(gw - 1, 9, 0.2), innerMat, 0, 4.5, -gBack + 0.3, 'gateway interior');
  // dark passage right behind the arches (ground and upper floor)
  // lit entrance hall behind the arches: deep passage box + back wall with bulbs, torans and the shrine
  const hall = templeHallTexture();
  const hallMat = new THREE.MeshLambertMaterial({ map: hall, emissiveMap: hall, emissive: 0x000000 });
  nightables.push({ mat: hallMat, day: 0x5a4632, night: 0xffffff, nightI: 1 });
  const hallSide = new THREE.MeshLambertMaterial({ color: 0xc9a27a, emissive: 0x000000, side: THREE.BackSide });
  nightables.push({ mat: hallSide, day: 0x2a1c10, night: 0x9a6a3a, nightI: 1 });
  // the passage runs right through the ring into the open courtyard (photo 07)
  const passL = (R - rIn) + gFront - 0.45;
  const passBox = new THREE.BoxGeometry(3.3, 4.3, passL);
  { const idx = Array.from(passBox.index.array); idx.splice(24, 12); passBox.setIndex(idx); passBox.clearGroups(); } // open both ends
  gadd(passBox, hallMat, 0, 2.15, gFront - 0.45 - passL / 2, 'gateway passage');
  // side halls behind the two outer arches (lit, with the bulb / toran wall)
  for (const sx of [-1, 1]) {
    gadd(new THREE.BoxGeometry(third - 0.9, 4.0, 2.4), hallSide, sx * third, 2.0, gFront - 0.45 - 1.2, 'gateway side hall');
    gadd(new THREE.PlaneGeometry(third - 0.95, 3.95), hallMat, sx * third, 2.0, gFront - 0.45 - 2.38, 'gateway side hall back');
  }
  const verMat = new THREE.MeshLambertMaterial({ color: 0x3a2618, emissive: 0x000000 });
  nightables.push({ mat: verMat, day: 0x120a06, night: 0xb07a46, nightI: 1 });
  gadd(new THREE.PlaneGeometry(gw - 0.9, 3.4), verMat, 0, 6.9, gFront - 1.3, 'gateway verandah');
  // festive flex banner on the upper storey (fictional, no faces)
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 3.0), new THREE.MeshLambertMaterial({ map: festiveBannerTexture(), emissive: 0x000000 }));
  banner.position.set(0, 7.05, gFront + 0.5); banner.name = 'festival banner'; gate.add(banner);
  nightables.push({ mat: banner.material, day: 0x000000, night: 0x303030, nightI: 1 });
  // name board (yellow) and the railing of the upper verandah
  const nameBoard = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 0.85), new THREE.MeshLambertMaterial({ map: textBoard('श्री जय जगदंबा मंदिर', '#f2c94c', '#7a1d12'), emissive: 0x000000 }));
  nameBoard.position.set(0, 4.95, gFront + 0.47); nameBoard.renderOrder = ORDER.solid; nameBoard.name = 'temple name board'; gate.add(nameBoard);
  nightables.push({ mat: nameBoard.material, day: 0x000000, night: 0x806020, nightI: 1 });
  for (let k = 0; k < 40; k++) gadd(new THREE.BoxGeometry(0.04, 0.9, 0.04), maroon, -gw / 2 + 0.6 + (k * (gw - 1.2)) / 39, 5.65, gFront + 0.42, 'gateway grille');
  gadd(new THREE.BoxGeometry(gw - 1, 0.08, 0.08), maroon, 0, 6.1, gFront + 0.42, 'gateway grille rail');
  // roof railing of the gateway
  for (let k = 0; k <= 16; k++) gadd(new THREE.BoxGeometry(0.06, 0.9, 0.06), maroon, -gw / 2 + (k * gw) / 16, gTop + 0.7, gFront + 0.05, 'gateway roof rail');
  gadd(new THREE.BoxGeometry(gw, 0.08, 0.08), maroon, 0, gTop + 1.15, gFront + 0.05, 'gateway roof rail');

  // ---------------------------------------------------------------- dome on the temple node
  // free-standing temple at the courtyard centre (photo 07), see layout.js
  const tx = golaiLm.domeX ?? cx, tz = golaiLm.domeZ ?? cz;
  const dome = new THREE.Group(); dome.name = 'Jagdamba dome'; dome.position.set(tx, 0, tz); dome.rotation.y = Math.PI / 2 - tb; root.add(dome);
  dome.scale.set(1.25, 1, 1.25); // big wide dome filling much of the courtyard (photo 07)
  // (the OSM temple footprint r ~8 m includes its plinth; the drum itself is slimmer and the dome overhangs it, photo 06)
  const dadd = (geo, mat, y = 0, name = 'dome part') => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = true; m.receiveShadow = true; m.renderOrder = ORDER.solid; m.name = name; dome.add(m); return m; };
  const peach = new THREE.MeshLambertMaterial({ color: 0xf3cfa0, map: plaster });
  // tall drum so the dome base and its kiosks show above the gateway railing (photo 02)
  const drumH = 5.0; // wide, short drum: ~1.5 storeys above the ring roof (photos 06, 07)
  const drumTex = drumTexture(); drumTex.repeat.set(10, 1);
  const drumMat = new THREE.MeshLambertMaterial({ map: drumTex, emissive: 0x000000 });
  nightables.push({ mat: drumMat, day: 0x000000, night: 0x6a4a10, nightI: 1 });
  // radii are in the group's units; the group is scaled x1.25 in x/z below (dome ~9 m radius)
  dadd(new THREE.CylinderGeometry(7.2, 7.4, 0.6, 48), maroon, 0.3, 'temple plinth');
  dadd(new THREE.CylinderGeometry(6.8, 6.9, G.h2, 48, 1, true), drumMat, G.h2 / 2, 'temple lower drum');
  dadd(new THREE.CylinderGeometry(7.1, 7.1, 0.35, 48), maroon, G.h2, 'temple drum band');
  dadd(new THREE.CylinderGeometry(6.9, 6.9, drumH, 48, 1, true), drumMat, G.h2 + drumH / 2, 'dome drum');
  dadd(new THREE.CylinderGeometry(7.15, 7.15, 0.3, 48), maroon, G.h2 + drumH * 0.5, 'temple drum tier band');
  dadd(new THREE.CylinderGeometry(7.5, 7.5, 0.3, 48), maroon, G.h2 + drumH + 0.05, 'drum cornice');
  // ribbed dome (pumpkin lobes) from a lathe profile
  const prof = [];
  const y0 = G.h2 + drumH + 0.15;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    // bell-like: slight flare at the base, full shoulder, small neck
    const r = 7.3 * Math.cos(t * Math.PI * 0.5 * 0.98) * (1 + 0.05 * Math.sin(Math.PI * t)) + 0.4 * Math.pow(1 - t, 6);
    const y = y0 + 7.2 * Math.sin(t * Math.PI * 0.5);
    prof.push(new THREE.Vector2(Math.max(0.55, r), y));
  }
  const domeG = new THREE.LatheGeometry(prof, 96);
  const pp = domeG.attributes.position;
  for (let i = 0; i < pp.count; i++) { // 24 lobes
    const x = pp.getX(i), z = pp.getZ(i), a = Math.atan2(z, x), r = Math.hypot(x, z);
    const k = 1 - 0.018 * (1 - Math.abs(Math.cos(a * 12))); // subtle ribs
    pp.setX(i, Math.cos(a) * r * k); pp.setZ(i, Math.sin(a) * r * k);
  }
  domeG.computeVertexNormals();
  const domeMat = new THREE.MeshLambertMaterial({ map: domeTexture(), emissive: 0x000000 });
  nightables.push({ mat: domeMat, day: 0x000000, night: 0x7a4a26, nightI: 1 });
  dadd(domeG, domeMat, 0, 'ribbed dome');
  // ring of small kiosks (chhatris) around the dome base
  const kiosk = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, r = 7.25, x = Math.cos(a) * r, z = Math.sin(a) * r;
    for (const [ox, oz] of [[-0.3, -0.3], [0.3, -0.3], [0.3, 0.3], [-0.3, 0.3]]) kiosk.push(colorGeo(place(new THREE.BoxGeometry(0.07, 0.75, 0.07), x + ox, y0 + 0.4, z + oz), 0xf6efe2));
    kiosk.push(colorGeo(place(new THREE.BoxGeometry(0.8, 0.08, 0.8), x, y0 + 0.81, z), 0xe9873b));
    kiosk.push(colorGeo(place(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), x, y0 + 0.85, z), 0xf0b070));
    kiosk.push(colorGeo(place(new THREE.ConeGeometry(0.06, 0.4, 5), x, y0 + 1.45, z), 0xd9a72a));
  }
  dadd(merge(kiosk), new THREE.MeshLambertMaterial({ vertexColors: true }), 0, 'dome kiosks');
  // red sign on the drum facing the gateway
  const ledMat = new THREE.MeshLambertMaterial({ map: textBoard('श्री जय जगदंबा मंदीर', '#f6f1e6', '#d0201a', 1024, 160, true), emissive: 0x000000 });
  const led = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 0.9), ledMat); led.position.set(0, G.h2 + drumH - 0.75, 6.95); led.name = 'temple LED sign'; dome.add(led);
  nightables.push({ mat: ledMat, day: 0x000000, night: 0xffffff, nightI: 0.9 });
  // railing drum + gold onion kalash
  const yTop = y0 + 7.2;
  dadd(new THREE.CylinderGeometry(1.75, 1.75, 0.25, 24), maroon, yTop - 0.05, 'kalash plinth');
  const rail = [];
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; rail.push(colorGeo(place(new THREE.BoxGeometry(0.05, 0.6, 0.05), Math.cos(a) * 1.7, yTop + 0.38, Math.sin(a) * 1.7), 0x7a6a50)); }
  rail.push(colorGeo(place(new THREE.TorusGeometry(1.7, 0.03, 4, 32), 0, yTop + 0.68, 0, 0, Math.PI / 2), 0x7a6a50));
  dadd(merge(rail), new THREE.MeshLambertMaterial({ vertexColors: true }), 0, 'kalash railing');
  const kp = [];
  const kb = yTop + 0.1;
  for (const [r, y] of [[0.2, 0], [1.05, 0.06], [1.5, 0.55], [1.66, 1.05], [1.55, 1.55], [1.15, 2.05], [0.6, 2.45], [0.2, 2.8], [0.14, 3.0], [0.38, 3.15], [0.12, 3.35], [0.07, 3.9], [0.01, 4.3]]) kp.push(new THREE.Vector2(r, kb + y));
  const goldMat = new THREE.MeshLambertMaterial({ color: 0xd8a634, emissive: 0x3a2600 });
  nightables.push({ mat: goldMat, day: 0x3a2600, night: 0xb07a18, nightI: 1 });
  dadd(new THREE.LatheGeometry(kp, 32), goldMat, 0, 'gold kalash');
  // saffron flags on thin poles: around the dome base, on the kalash railing, on the gateway
  const flags = [];
  const flag = (x, y, z, h, size, face) => {
    flags.push(colorGeo(place(new THREE.CylinderGeometry(0.03, 0.03, h, 4), x, y + h / 2, z), 0x8d8a84));
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -size * 0.6, 0, size * 1.1, -size * 0.25, 0], 3));
    f.computeVertexNormals();
    flags.push(colorGeo(place(f, x, y + h, z, face), 0xf27a1a));
  };
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2 + 0.13; flag(Math.cos(a) * 7.4, y0, Math.sin(a) * 7.4, 3.0 + (k % 3) * 0.9, 0.8, 0.4); }
  for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; flag(Math.cos(a) * 1.6, yTop + 0.3, Math.sin(a) * 1.2, 4.2 + (k % 2), 0.7, 0.4); }
  flag(0, kb + 4.1, 0, 1.6, 0.65, 0.4);
  dadd(merge(flags), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 0, 'flags');
  // gateway roof corner flags
  const gf = [];
  for (const px of [-gw / 2 + 0.3, gw / 2 - 0.3, -third / 2, third / 2]) {
    gf.push(colorGeo(place(new THREE.CylinderGeometry(0.03, 0.03, 3.2, 4), px, gTop + 1.9, gFront), 0x8d8a84));
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.45, 0, 0.85, -0.2, 0], 3)); f.computeVertexNormals();
    gf.push(colorGeo(place(f, px, gTop + 3.5, gFront, 0.3), 0xf27a1a));
  }
  const gfm = new THREE.Mesh(merge(gf), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })); gfm.name = 'gateway flags'; gate.add(gfm);

  // fewer draw calls: bake the many small gateway / dome / ring parts into one mesh per material
  for (const grp of [gate, dome, root]) mergeByMaterial(grp);

  return {
    root,
    info: { R, rIn, N, bayW, bearingDeg: (tb * 180) / Math.PI, domeTop: kb + 4.3, parapet: G.h2 + G.rail },
    // f = 0 (day) .. 1 (night)
    setNight(f) {
      for (const n of nightables) {
        n.mat.emissive.setHex(n.day).lerp(new THREE.Color(n.night), f);
        n.mat.emissiveIntensity = 1;
      }
    },
  };
}
// Replace a group's plain (non-instanced) child meshes by one merged mesh per material.
export function mergeByMaterial(group) {
  const buckets = new Map();
  for (const m of [...group.children]) {
    if (!m.isMesh || m.isInstancedMesh || m.children.length) continue;
    m.updateMatrix();
    const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const key = m.material.uuid + (g.attributes.color ? 'c' : '');
    if (!buckets.has(key)) buckets.set(key, { mat: m.material, list: [], name: m.name, shadow: m.castShadow, order: m.renderOrder });
    buckets.get(key).list.push(g);
    group.remove(m);
  }
  for (const b of buckets.values()) {
    const hasColor = b.list.every((g) => g.attributes.color);
    const list = b.list.map((g) => { if (!hasColor && g.attributes.color) g.deleteAttribute('color'); return g; });
    let n = 0; for (const g of list) n += g.attributes.position.count;
    const out = new THREE.BufferGeometry();
    for (const [k, size] of [['position', 3], ['normal', 3], ['uv', 2], ...(hasColor ? [['color', 3]] : [])]) {
      const a = new Float32Array(n * size); let o = 0;
      for (const g of list) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
      out.setAttribute(k, new THREE.BufferAttribute(a, size));
    }
    out.computeBoundingSphere();
    const mesh = new THREE.Mesh(out, b.mat); mesh.name = b.name + ' (merged)'; mesh.castShadow = b.shadow; mesh.receiveShadow = true; mesh.renderOrder = b.order;
    group.add(mesh);
  }
}
function translatePath(p, dx) {
  const q = new THREE.Path();
  const pts = p.getPoints();
  q.moveTo(pts[0].x + dx, pts[0].y);
  for (let i = 1; i < pts.length; i++) q.lineTo(pts[i].x + dx, pts[i].y);
  return q;
}
