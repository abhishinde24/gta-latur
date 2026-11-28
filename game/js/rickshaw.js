// Low-poly black-and-yellow auto-rickshaw. Faces -z (Three.js forward).
// The static parts are merged by material into a few meshes (draw calls are
// tight): one vertex-coloured body (lamps glow through a per-vertex emissive
// colour), the double-sided canopy, the glass, and moving parts kept apart:
// the handlebar (turns with the steering) and the front / rear wheels (spin).
import * as THREE from 'three';

// merge pieces into one geometry with vertex colour + emissive ('glow') attributes
class Merge {
  constructor() { this.list = []; }
  add(geo, hex, x, y, z, glow = 0) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()); g.translate(x, y, z);
    const n = g.attributes.position.count, c = new THREE.Color(hex), e = new THREE.Color(glow), col = new Float32Array(n * 3), em = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], 3 * i); em.set([e.r, e.g, e.b], 3 * i); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('glow', new THREE.BufferAttribute(em, 3));
    this.list.push(g); return g;
  }
  build() {
    const out = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color', 'glow']) {
      const a = new Float32Array(this.list.reduce((s, g) => s + g.attributes[k].array.length, 0)); let o = 0;
      for (const g of this.list) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
      out.setAttribute(k, new THREE.BufferAttribute(a, 3));
    }
    out.computeBoundingSphere(); return out;
  }
}
// Lambert with vertex colours plus the per-vertex emissive colour
function bodyMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 glow;\nvarying vec3 vGlow;').replace('#include <color_vertex>', '#include <color_vertex>\nvGlow = glow;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlow;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;');
  };
  m.customProgramCacheKey = () => 'rickshaw-glow';
  return m;
}

export function buildRickshaw() {
  const black = 0x1d1d1f, yellow = 0xf7c600, seat = 0x7a2622, metal = 0x9a9da3, tyre = 0x141414, green = 0x2e8b57;
  const root = new THREE.Group(); root.name = 'auto-rickshaw';
  const body = new THREE.Group(); root.add(body); // gets roll/pitch
  const mat = bodyMaterial();
  const mesh = (geo, m, parent, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.renderOrder = 20; parent.add(o); return o; }; // 20: after the flat ground layers (drawn without depth test)
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const B = new Merge(), add = (geo, hex, x, y, z, glow) => B.add(geo, hex, x, y, z, glow);

  // floor pan and lower rear body (black)
  add(box(1.3, 0.12, 2.0), black, 0, 0.42, 0.25);
  { const tub = new THREE.CylinderGeometry(0.66, 0.66, 1.15, 12, 1, false, 0, Math.PI); tub.rotateX(Math.PI / 2); tub.rotateZ(-Math.PI / 2); tub.scale(1, 0.85, 1); add(tub, black, 0, 1.02, 0.68); } // rounded rear tub
  add(box(1.34, 0.07, 1.17), yellow, 0, 1.05, 0.68);      // yellow pin-stripe rim
  // front cowl: tapers towards the nose
  const cowl = new THREE.CylinderGeometry(0.42, 0.62, 0.95, 4, 1); cowl.rotateY(Math.PI / 4); cowl.scale(1, 1, 0.75);
  add(cowl, black, 0, 0.88, -0.95);
  add(box(0.7, 0.35, 0.08), yellow, 0, 1.15, -1.22);      // yellow nose panel
  add(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10).rotateX(Math.PI / 2), 0xfff6c4, 0, 0.98, -1.28, 0x9c8a40); // headlight
  // front mudguard + fork
  add(box(0.24, 0.08, 0.55), black, 0, 0.68, -1.05);
  add(box(0.06, 0.45, 0.06), metal, 0, 0.48, -1.05);
  // windscreen frame
  add(box(0.05, 0.78, 0.05), black, -0.6, 1.45, -0.6); add(box(0.05, 0.78, 0.05), black, 0.6, 1.45, -0.6);
  add(box(1.38, 0.75, 0.06), yellow, 0, 1.45, 1.2);       // rear canopy panel
  add(box(0.8, 0.3, 0.02), 0x222831, 0, 1.55, 1.235);     // small rear window
  add(box(1.38, 0.05, 0.02), black, 0, 1.12, 1.235);      // black lower edge of canopy
  add(box(0.06, 0.38, 1.0), yellow, -0.68, 1.65, 0.68);   // side curtains (rolled up)
  add(box(0.06, 0.38, 1.0), yellow, 0.68, 1.65, 0.68);
  add(box(0.05, 1.0, 0.05), black, -0.66, 1.33, 0.12); add(box(0.05, 1.0, 0.05), black, 0.66, 1.33, 0.12);
  add(box(1.4, 0.04, 0.05), green, 0, 1.79, -0.74);       // green trim at canopy front
  // seats
  add(box(1.15, 0.14, 0.5), seat, 0, 1.12, 0.78);
  add(box(1.15, 0.5, 0.12), seat, 0, 1.38, 1.07);
  add(box(0.5, 0.12, 0.42), seat, 0, 1.08, -0.15);        // driver's seat
  // tail lights
  add(box(0.14, 0.08, 0.03), 0xd23a2a, -0.5, 0.85, 1.27, 0x400000); add(box(0.14, 0.08, 0.03), 0xd23a2a, 0.5, 0.85, 1.27, 0x400000);
  // number plate (fictional)
  add(box(0.36, 0.14, 0.02), 0xf2f2f2, 0, 0.68, 1.27);
  mesh(B.build(), mat, body);
  // windscreen glass (transparent)
  { const scr = mesh(box(1.12, 0.62, 0.03), new THREE.MeshLambertMaterial({ color: 0xa9dcef, transparent: true, opacity: 0.55 }), body, 0, 1.5, -0.62); scr.rotation.x = -0.12; }
  // canopy (yellow): rounded half-cylinder roof, double-sided so it is solid from inside the cab
  { const roof = new THREE.CylinderGeometry(0.71, 0.71, 1.98, 14, 1, false, -Math.PI / 2, Math.PI);
    roof.rotateX(-Math.PI / 2); roof.scale(1, 0.4, 1); // curve faces up, open side down
    mesh(roof, new THREE.MeshLambertMaterial({ color: yellow, side: THREE.DoubleSide }), body, 0, 1.78, 0.22); }
  // handlebar + stem: turns about the stem with the steering (rider's hands follow it)
  const bar = new THREE.Group(); bar.position.set(0, 1.3, -0.5); body.add(bar);
  { const H = new Merge(), g = new THREE.CylinderGeometry(0.025, 0.025, 0.75, 6); g.rotateZ(Math.PI / 2);
    H.add(g, metal, 0, 0, 0.02); H.add(box(0.04, 0.4, 0.04), metal, 0, -0.18, 0); mesh(H.build(), mat, bar); }

  // wheels: tyre + hub merged; the two rear wheels share one mesh (same axle)
  const wGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.17, 12); wGeo.rotateZ(Math.PI / 2);
  const hGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.19, 8); hGeo.rotateZ(Math.PI / 2);
  const wheels = (xs) => { const W = new Merge(); for (const x of xs) { W.add(wGeo, tyre, x, 0, 0); W.add(hGeo, metal, x, 0, 0); } return W.build(); };
  const front = new THREE.Group(); front.position.set(0, 0.27, -1.05); root.add(front);
  const fw = mesh(wheels([0]), mat, front);
  const rw = mesh(wheels([-0.62, 0.62]), mat, root, 0, 0.27, 0.78);

  // blob shadow
  const sh = new THREE.Mesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false }));
  sh.scale.set(0.95, 1, 1.6); sh.position.y = 0.03; sh.renderOrder = 15; root.add(sh);

  let spin = 0;
  return {
    root,
    frame: body, // the seated driver rides in this frame (rolls / pitches with the body)
    bar,         // handlebar pivot (rotation.y = steer)
    // visual update from physics state
    update(dt, phys) {
      root.position.set(phys.x, 0, phys.z);
      root.rotation.y = phys.h;
      front.rotation.y = phys.steer; bar.rotation.y = phys.steer;
      const v = phys.forwardSpeed;
      spin += (v / 0.27) * dt;
      fw.rotation.x = rw.rotation.x = -spin;
      // lean into turns, pitch with bumps
      const lean = Math.max(-0.12, Math.min(0.12, -phys.yawRate * Math.abs(v) * 0.012));
      body.rotation.z += (lean - body.rotation.z) * Math.min(1, dt * 6);
      body.rotation.x = Math.sin(performance.now() * 0.05) * 0.03 * phys.bump;
    },
  };
}
