// Distinctive placeholder shapes for the curated landmarks, plus floating
// name labels that appear when the player is near.
import * as THREE from 'three';
import { MeshBuilder } from './meshbuild.js';
import { ORDER, flatMaterial, createLotMaterial } from './world.js';
import { buildGolai } from './golai.js';

const M = (hex, extra = {}) => new THREE.MeshLambertMaterial({ color: hex, ...extra });
const MAT = {
  cream: M(0xf3e6c4), white: M(0xf7f2e8), ochre: M(0xe0a43a), maroon: M(0x8c2f2a), saffron: M(0xf57c1f),
  gold: M(0xe8b83a, { emissive: 0x3a2a00 }), stone: M(0xcfc3ad), red: M(0xc8553d), roof: M(0xd2553a),
  grey: M(0x8f8a84), dark: M(0x3a3632), green: M(0x4f8a35), marigold: M(0xf5a623), pink: M(0xe46a8c),
  lamp: M(0xfff2b0, { emissive: 0x806a20 }), yellow: M(0xf4d03f), black: M(0x1e1e1e), track: M(0xb5583a),
};
MAT.flag = new THREE.MeshLambertMaterial({ color: 0xf57c1f, side: THREE.DoubleSide });

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.renderOrder = ORDER.solid; return m;
}

// Temple shikhara: plinth, sanctum, stepped octagonal spire, kalash, flag.
function shikhara(s) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(s, s * 0.12, s), MAT.stone, 0, s * 0.06, 0));
  g.add(mesh(new THREE.BoxGeometry(s * 0.72, s * 0.42, s * 0.72), MAT.white, 0, s * 0.12 + s * 0.21, 0));
  g.add(mesh(new THREE.BoxGeometry(s * 0.78, s * 0.06, s * 0.78), MAT.saffron, 0, s * 0.56, 0));
  const tiers = 4; let y = s * 0.59;
  for (let i = 0; i < tiers; i++) {
    const r0 = s * (0.4 - i * 0.075), r1 = s * (0.4 - (i + 1) * 0.075), h = s * 0.3;
    g.add(mesh(new THREE.CylinderGeometry(r1, r0, h, 8), i % 2 ? MAT.cream : MAT.white, 0, y + h / 2, 0));
    y += h;
  }
  g.add(mesh(new THREE.SphereGeometry(s * 0.07, 8, 6), MAT.gold, 0, y + s * 0.05, 0));
  const pole = mesh(new THREE.CylinderGeometry(0.05, 0.05, s * 0.5, 4), MAT.dark, 0, y + s * 0.25, 0);
  g.add(pole);
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -s * 0.16, 0, s * 0.3, -s * 0.08, 0], 3));
  fg.computeVertexNormals();
  g.add(mesh(fg, MAT.flag, 0.05, y + s * 0.5, 0));
  g.userData.top = y + s * 0.5;
  return g;
}

// Circular Ganj Golai market: two-storey ring with arcade band, inner court.
function golaiRing(r) {
  const g = new THREE.Group();
  const inner = r * 0.48, h1 = 3.6, h2 = 7.2;
  const seg = 40;
  // ground floor arcade (dark arches suggested by alternating pillars)
  g.add(mesh(new THREE.CylinderGeometry(r - 0.6, r - 0.6, h1, seg, 1, true), MAT.dark, 0, h1 / 2, 0));
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    g.add(mesh(new THREE.BoxGeometry(0.9, h1, 0.9), MAT.cream, Math.cos(a) * (r - 0.3), h1 / 2, Math.sin(a) * (r - 0.3)));
  }
  g.add(mesh(new THREE.CylinderGeometry(r, r, 0.5, seg), MAT.maroon, 0, h1 + 0.25, 0));
  g.add(mesh(new THREE.CylinderGeometry(r, r, h2 - h1 - 0.5, seg, 1, true), MAT.ochre, 0, (h1 + 0.5 + h2) / 2, 0));
  const top = new THREE.RingGeometry(inner, r, seg); top.rotateX(-Math.PI / 2);
  g.add(mesh(top, MAT.cream, 0, h2, 0));
  g.add(mesh(new THREE.CylinderGeometry(r + 0.2, r + 0.2, 0.7, seg, 1, true), MAT.maroon, 0, h2 + 0.35, 0));
  const innerWall = new THREE.CylinderGeometry(inner, inner, h2, seg, 1, true);
  g.add(mesh(innerWall, new THREE.MeshLambertMaterial({ color: 0xe9cf8f, side: THREE.BackSide }), 0, h2 / 2, 0));
  const court = new THREE.CircleGeometry(inner, seg); court.rotateX(-Math.PI / 2);
  g.add(mesh(court, MAT.stone, 0, 0.05, 0));
  // little domed kiosks on the roof rim
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2, rr = (inner + r) / 2;
    g.add(mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.4, 8), MAT.white, Math.cos(a) * rr, h2 + 0.7, Math.sin(a) * rr));
    g.add(mesh(new THREE.SphereGeometry(1.0, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), MAT.saffron, Math.cos(a) * rr, h2 + 1.4, Math.sin(a) * rr));
  }
  g.userData.top = h2;
  g.userData.inner = inner;
  return g;
}

// Chowk: round pedestal, flower ring, slender lamp pillar (no statues).
function chowk(r) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r, r * 1.05, 0.5, 20), MAT.white, 0, 0.25, 0));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.98, r * 0.98, 0.1, 20), MAT.saffron, 0, 0.55, 0));
  const ring = new THREE.TorusGeometry(r * 0.72, 0.28, 5, 18); ring.rotateX(Math.PI / 2);
  g.add(mesh(ring, MAT.marigold, 0, 0.75, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.32, 0.45, 5.2, 8), MAT.cream, 0, 0.5 + 2.6, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.25, 8), MAT.maroon, 0, 5.8, 0));
  g.add(mesh(new THREE.SphereGeometry(0.45, 8, 6), MAT.lamp, 0, 6.3, 0));
  return g;
}

// Long station-style building with a yellow name board.
function namedBlock(box, kind, lotMat, label, railSide = -1) {
  const g = new THREE.Group();
  const floors = kind === 'college' ? 3 : 2;
  const h = floors * 3.1 + 0.5;
  const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
  geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array([0, floors, 0.2]), 3));
  const im = new THREE.InstancedMesh(geo, lotMat, 1);
  const d = new THREE.Object3D(); d.scale.set(box.hu * 2, h, box.hv * 2); d.updateMatrix();
  im.setMatrixAt(0, d.matrix);
  im.setColorAt(0, new THREE.Color(kind === 'station' ? 0xd4664a : 0xf1e2b8));
  im.renderOrder = ORDER.solid;
  g.add(im);
  // trim band + parapet
  g.add(mesh(new THREE.BoxGeometry(box.hu * 2 + 0.3, 0.5, box.hv * 2 + 0.3), kind === 'station' ? MAT.cream : MAT.maroon, 0, h - 0.1, 0));
  if (kind === 'college') {
    // entrance portico
    const pw = Math.min(8, box.hu), pd = 2.4;
    g.add(mesh(new THREE.BoxGeometry(pw, 0.4, pd), MAT.maroon, 0, 4.2, box.hv + pd / 2));
    for (const sx of [-1, 1]) g.add(mesh(new THREE.CylinderGeometry(0.25, 0.25, 4.2, 8), MAT.white, sx * (pw / 2 - 0.4), 2.1, box.hv + pd - 0.3));
  }
  if (kind === 'station') {
    // platform canopy on the long side
    const rs = railSide;
    g.add(mesh(new THREE.BoxGeometry(box.hu * 2.4, 0.3, 4), MAT.roof, 0, 4.2, rs * (box.hv + 2)));
    for (let k = 0; k < 6; k++) g.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.2, 6), MAT.grey, -box.hu * 1.1 + (k * box.hu * 2.2) / 5, 2.1, rs * (box.hv + 3.6)));
    g.add(signBoard(label, 0xf4d03f, '#111', 7, 1.6, 0, h + 1.3, -rs * (box.hv + 0.05)));
  }
  g.position.set(box.cx, 0, box.cz);
  g.rotation.y = -box.angle;
  return g;
}

function signBoard(text, bgHex, fg, w, h, x, y, z) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = Math.round(512 * h / w);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#' + bgHex.toString(16).padStart(6, '0'); ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.strokeStyle = '#222'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, cv.width - 8, cv.height - 8);
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let fs = cv.height * 0.55; ctx.font = `bold ${fs}px sans-serif`;
  while (ctx.measureText(text).width > cv.width * 0.9 && fs > 10) { fs -= 2; ctx.font = `bold ${fs}px sans-serif`; }
  ctx.fillText(text, cv.width / 2, cv.height / 2 + 2);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  m.position.set(x, y, z); m.renderOrder = ORDER.solid;
  return m;
}

function fruitCart() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(2.2, 0.2, 1.2), MAT.dark, 0, 0.9, 0));
  const fruit = [0xf5a623, 0xe8463c, 0x9bc53d, 0xf4d03f];
  for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(0.5, 0.25, 1.0), M(fruit[i]), -0.8 + i * 0.53, 1.12, 0));
  for (const sx of [-0.8, 0.8]) {
    const w = new THREE.CylinderGeometry(0.4, 0.4, 0.1, 10); w.rotateX(Math.PI / 2);
    g.add(mesh(w, MAT.black, sx, 0.4, 0.62)); g.add(mesh(w.clone(), MAT.black, sx, 0.4, -0.62));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 4), MAT.dark, 0, 1.8, 0));
  g.add(mesh(new THREE.ConeGeometry(1.4, 0.5, 8), MAT.pink, 0, 2.7, 0));
  return g;
}

function marketStalls(box) {
  const g = new THREE.Group();
  const cols = [0xe8463c, 0xf5a623, 0x2e9fd8, 0x9bc53d, 0xe46a8c, 0xf4d03f];
  const nu = Math.max(1, Math.floor((box.hu * 2) / 3)), nv = Math.max(1, Math.floor((box.hv * 2) / 3));
  let k = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const x = -box.hu + (i + 0.5) * (box.hu * 2 / nu), z = -box.hv + (j + 0.5) * (box.hv * 2 / nv);
    g.add(mesh(new THREE.BoxGeometry(2.2, 0.9, 2.2), MAT.stone, x, 0.45, z));
    const roof = new THREE.ConeGeometry(1.9, 0.8, 4); roof.rotateY(Math.PI / 4);
    g.add(mesh(roof, M(cols[k++ % cols.length]), x, 2.9, z));
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 4), MAT.dark, x, 1.7, z));
  }
  g.position.set(box.cx, 0, box.cz); g.rotation.y = -box.angle;
  return g;
}

// Floating label sprite (fixed on-screen size).
function makeLabel(text, kind) {
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const fs = 44;
  ctx.font = `600 ${fs}px "Trebuchet MS", "Segoe UI", sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 64, h = 84;
  cv.width = w; cv.height = h;
  ctx.font = `600 ${fs}px "Trebuchet MS", "Segoe UI", sans-serif`;
  const r = 30;
  ctx.fillStyle = 'rgba(38, 20, 52, 0.82)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(4, 4, w - 8, h - 8, r); else ctx.rect(4, 4, w - 8, h - 8);
  ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = kind === 'temple' || kind === 'shrine' ? '#ff9a3c' : '#f6c445'; ctx.stroke();
  ctx.fillStyle = '#fff6e0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true });
  const sp = new THREE.Sprite(mat);
  sp.userData.aspect = w / h;
  sp.renderOrder = 100;
  return sp;
}

export function buildLandmarks(scene, map, layout) {
  const lotMat = createLotMaterial();
  const items = [];
  const flat = new MeshBuilder();
  const golaiL = layout.landmarks.find((l) => l.kind === 'golai');
  let golaiModel = null;
  for (const L of layout.landmarks) {
    const g = new THREE.Group();
    g.name = 'landmark ' + L.name;
    let y = L.labelY;
    switch (L.kind) {
      case 'golai': {
        const temple = layout.landmarks.find((q) => q.kind === 'shrine');
        const qs = new URLSearchParams(location.search);
        const ringR = qs.has('debug') ? +qs.get('ringR') || 0 : 0; // debug-only comparison renders
        golaiModel = buildGolai(L, temple, map, { R: ringR > 10 && ringR < 45 ? ringR : 0 });
        g.add(golaiModel.root);
        y = 24;
        break;
      }
      case 'shrine': {
        if (L.onGolai) { y = 21; break; } // the dome is part of the hand-built Golai
        const s = 5.5;
        const sh = shikhara(s);
        let base = 0;
        if (L.onGolai && golaiL) {
          const d = Math.hypot(L.x - golaiL.x, L.z - golaiL.z);
          base = d > golaiL.r * 0.48 ? 7.2 : 0;
        }
        sh.position.set(L.x, base, L.z); g.add(sh);
        y = base + sh.userData.top + 3;
        break;
      }
      case 'temple': {
        if (L.box) { const sh = shikhara(L.box.hu * 2); sh.position.set(L.box.cx, 0, L.box.cz); sh.rotation.y = -L.box.angle; g.add(sh); y = sh.userData.top + 4; }
        for (const p of L.pieces) if (p.type === 'shikhara') { const sh = shikhara(p.size); sh.position.set(p.x, p.base, p.z); g.add(sh); y = p.base + sh.userData.top + 4; }
        if (L.marker) { const sh = shikhara(2.4); sh.position.set(L.x, 0, L.z); g.add(sh); }
        break;
      }
      case 'station': case 'college':
        if (L.box) {
          let railSide = -1;
          if (L.kind === 'station') {
            let best = Infinity;
            for (const r of map.rail) for (let i = 0; i < r.pts.length; i += 2) {
              const dx = r.pts[i] - L.box.cx, dz = r.pts[i + 1] - L.box.cz, d = dx * dx + dz * dz;
              if (d < best) { best = d; railSide = Math.sign(-dx * L.box.s + dz * L.box.c) || -1; }
            }
          }
          g.add(namedBlock(L.box, L.kind, lotMat, L.kind === 'station' ? 'LATUR' : '', railSide));
        }
        break;
      case 'market':
        if (L.box) g.add(marketStalls(L.box));
        else { const c = fruitCart(); c.position.set(L.x, 0, L.z); g.add(c); }
        break;
      case 'chowk': {
        const c = chowk(L.pedestalR); c.position.set(L.x, 0, L.z); g.add(c);
        break;
      }
      case 'busstand': {
        if (L.footprint) flat.polygonUp(L.footprint, 0.05, 0xb7b0a4);
        const b = L.canopy;
        if (b) {
          const cg = new THREE.Group();
          cg.add(mesh(new THREE.BoxGeometry(b.hu * 2 + 1, 0.4, b.hv * 2 + 1), MAT.roof, 0, 5.2, 0));
          cg.add(mesh(new THREE.BoxGeometry(b.hu * 2 + 1.2, 0.5, 0.3), MAT.cream, 0, 5.1, b.hv + 0.55));
          cg.add(mesh(new THREE.BoxGeometry(b.hu * 2 - 2, 0.5, 1.4), MAT.stone, 0, 0.25, 0));
          cg.position.set(b.cx, 0, b.cz); cg.rotation.y = -b.angle;
          g.add(cg);
          cg.add(signBoard('BUS STAND', 0xf4d03f, '#8c2f2a', 8, 1.4, 0, 6.3, b.hv + 0.75));
          for (const [px, pz] of L.pillars) g.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 5, 8), MAT.grey, px, 2.5, pz));
        }
        break;
      }
      case 'stadium': {
        if (L.stadium) {
          const pts = L.stadium.pts; const sc = [];
          for (let i = 0; i < pts.length; i += 2) sc.push([L.x + (pts[i] - L.x) * 0.82, L.z + (pts[i + 1] - L.z) * 0.82]);
          sc.push(sc[0]);
          flat.ribbon(sc, 3.2, 0.05, 0xb5583a, true);
        }
        for (const [px, pz] of L.poles || []) {
          g.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 18, 6), MAT.grey, px, 9, pz));
          g.add(mesh(new THREE.BoxGeometry(3, 1.6, 0.6), MAT.lamp, px, 18.5, pz));
        }
        break;
      }
      default: break; // osmbuilding / park: the data geometry is already drawn (tinted)
    }
    const label = makeLabel(L.name, L.kind);
    label.position.set(L.x, y, L.z);
    scene.add(label);
    if (g.children.length) scene.add(g);
    items.push({ L, group: g, label });
  }
  if (!flat.isEmpty()) {
    const m = new THREE.Mesh(flat.build(), flatMaterial()); m.renderOrder = ORDER.pad; scene.add(m);
  }

  let labelsOn = true;
  return {
    items,
    get golai() { return golaiModel; },
    setLabels(on) { labelsOn = on; },
    // Show/hide by distance; labels fade and keep a fixed screen size.
    // orthoHalfH: pass the top-down camera's half height so labels keep a
    // readable size there too (sizeAttenuation is ignored by ortho cameras).
    update(px, pz, aspect, showAllLabels = false, orthoHalfH = 0) {
      let s = 0.052 * Math.min(1, Math.max(0.55, aspect * 1.25));
      if (orthoHalfH) s = orthoHalfH * 0.045;
      for (const it of items) {
        const d = Math.hypot(it.L.x - px, it.L.z - pz);
        it.group.visible = showAllLabels || d < 1100;
        const near = it.L.kind === 'shrine' ? 75 : 380;
        const show = labelsOn && (showAllLabels || d < near);
        it.label.visible = show;
        if (show) {
          const fade = showAllLabels ? 1 : Math.min(1, (near - d) / 80);
          it.label.material.opacity = fade;
          it.label.scale.set(s * it.label.userData.aspect, s, 1);
        }
      }
    },
  };
}
