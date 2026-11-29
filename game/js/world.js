// Builds the 3D city: ground layers, roads, OSM buildings, procedural
// buildings, trees, water, parks and railway, split into grid chunks with
// distance culling.
import * as THREE from 'three';
import { MeshBuilder } from './meshbuild.js';
import { MAJOR_CLASSES, roadAt } from './mapdata.js';
import { PALETTE } from './layout.js';
import { toLocal, pointInPoly } from './geom.js';
import { asphaltTexture, groundTexture, facadeAtlas, plasterTexture, concreteTexture, tinTexture, grilleTexture, hoardingAtlas, rustTinTexture, modernFacadeTexture, garmentTexture, ledSignTexture, verticalFlexAtlas, shopBoardAtlas, SHOP_BOARD_STYLE, SHOP_BOARD_TILES } from './textures.js';
import { atlasMaterial } from './golai.js';

export const CHUNK = 250;
export const CHUNK_SMALL = 480; // the small Golai map: fewer, larger chunks = fewer draw calls

// Tints multiplied with the dusty asphalt texture.
const ROAD_COLOR = {
  trunk: 0xb9b8b8, primary: 0xbdbcbb, secondary: 0xc4c2bf, tertiary: 0xcbc8c3,
  unclassified: 0xe2dbd0, residential: 0xebe1d2, service: 0xf0e4d2, track: 0xffd9a8, path: 0xffe2b8,
};
const SHOULDER = 0xd8c9ae;
const GROUND = 0xffffff;

// Render order for flat ground layers (drawn first, no depth test, so
// coplanar layers never z-fight; everything solid is drawn afterwards).
export const ORDER = { ground: 0, park: 1, water: 2, pad: 3, shoulder: 4, lane: 5, main: 6, bridge: 7, marking: 8, rail: 9, solid: 20 };

export function flatMaterial(map = null) {
  return new THREE.MeshLambertMaterial({ vertexColors: true, depthTest: false, depthWrite: false, map });
}
function flatMesh(builder, order, mat) {
  const m = new THREE.Mesh(builder.build(), mat);
  m.renderOrder = order; m.matrixAutoUpdate = false; m.updateMatrix();
  m.receiveShadow = true;
  return m;
}

// Shared night factor (0 day .. 1 night) for window / shop glow.
export const nightUniform = { value: 0 };
// additive night-only decal materials (opacity follows the night factor)
export const nightDecals = [];
// lit materials whose emissive strength follows the night factor (shop boards)
export const nightEmissive = [];

// Shop-house material: the road-facing side samples a facade atlas (rolling
// shutters / open shops on the ground floor, windows and balcony doors
// above), other sides are weathered plaster, the roof is concrete.
// aInfo = (front side * (shop ? 2 : 1), floors, seed).
export function createLotMaterial() {
  const fa = facadeAtlas(); const md = modernFacadeTexture();
  const pl = plasterTexture(), co = concreteTexture();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFacade = { value: fa.map }; sh.uniforms.uFacadeE = { value: fa.emissive };
    sh.uniforms.uPlaster = { value: pl }; sh.uniforms.uConcrete = { value: co }; sh.uniforms.uNight = nightUniform;
    sh.uniforms.uTin = { value: rustTinTexture() }; sh.uniforms.uModern = { value: md.map }; sh.uniforms.uModernE = { value: md.emissive };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aInfo; attribute float aFaces;
varying vec3 vBox; varying vec3 vObjN; varying vec3 vInfo; varying float vFaces; varying vec3 vSc;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#else
  vec3 sc = vec3(1.0);
#endif
  vBox = position * sc; vObjN = normal; vInfo = aInfo; vFaces = aFaces; vSc = sc;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vFaces; varying vec3 vSc;
uniform sampler2D uTin; uniform sampler2D uModern; uniform sampler2D uModernE;
uniform sampler2D uFacade; uniform sampler2D uFacadeE; uniform sampler2D uPlaster; uniform sampler2D uConcrete; uniform float uNight;
varying vec3 vBox; varying vec3 vObjN; varying vec3 vInfo;
float h1(float n) { return fract(sin(n) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 glow = vec3(0.0);
  vec3 tint = diffuseColor.rgb;
  if (abs(vObjN.y) < 0.5) {
    float along = abs(vObjN.x) > 0.5 ? vBox.z : vBox.x;
    float fl = vBox.y / 3.1; float fi = floor(fl); float fy = fract(fl);
    // face index: 0 +x, 1 -x, 2 +z, 3 -z ; open if it is the front or looks onto a road
    float fidx = abs(vObjN.x) > 0.5 ? (vObjN.x > 0.0 ? 0.0 : 1.0) : (vObjN.z > 0.0 ? 2.0 : 3.0);
    float vf0 = floor(vFaces + 0.5); // varyings are not bit-exact: round before decoding
    float style = floor(vf0 / 16.0 + 0.001); float vf = vf0 - style * 16.0;
    bool roadFace = mod(floor(vf / pow(2.0, fidx) + 0.001), 2.0) > 0.5;
    bool front = vInfo.x * vObjN.z > 0.5 || (roadFace && abs(vInfo.x) > 0.5);
    vec3 pl = texture2D(uPlaster, vec2(along, vBox.y) / 4.0).rgb;
    if (style > 1.5 && style < 2.5) {
      // old shop clad in rusty corrugated tin (photo 01, left side)
      diffuseColor.rgb = texture2D(uTin, vec2(along / 2.4, vBox.y / 2.4)).rgb * mix(vec3(1.0), tint, 0.25);
      if (front && fi < 0.5 && vBox.y < 2.6) { vec2 uv = vec2((1.0 + fract(along / 3.4)) / 4.0, (3.0 - 1.0 + vBox.y / 3.1) / 4.0); diffuseColor.rgb = texture2D(uFacade, uv).rgb; glow = texture2D(uFacadeE, uv).rgb; }
    } else if (style > 2.5 && front) {
      // modern commercial block: glass shop front below, ACP + glass bands above (photo 01, right side)
      vec2 uv = vec2(fract(along / 4.0) * 0.5 + (fi < 0.5 ? 0.0 : 0.5), fy);
      diffuseColor.rgb = texture2D(uModern, uv).rgb;
      glow = texture2D(uModernE, uv).rgb * (fi < 0.5 ? 1.0 : 0.5);
    } else if (front && fi < vInfo.y - 0.5) {
      float colw = 2.6 + h1(vInfo.z * 57.0) * 1.8; // window spacing varies per building
      float col = floor(along / colw + 40.0);
      float h = h1(col * 12.9898 + vInfo.z * 78.233 + fi * 5.13);
      bool shop = abs(vInfo.x) > 1.5;
      float row = fi < 0.5 ? (shop ? floor(h * 2.0) : 0.0) : 2.0 + floor(h1(h * 91.7) * 2.0);
      float tx = floor(h1(h * 31.3) * 4.0);
      if (fi < 0.5 && !shop) tx = 0.0; // houses: closed shutter / door
      vec2 uv = vec2((tx + fract(along / colw)) / 4.0, (3.0 - row + fy) / 4.0);
      vec3 t = texture2D(uFacade, uv).rgb;
      float wall = smoothstep(0.55, 0.8, dot(t, vec3(0.333)));
      diffuseColor.rgb = t * mix(vec3(1.0), tint, wall);
      glow = texture2D(uFacadeE, uv).rgb * step(0.35, h1(h * 7.7));
    } else if (fi > 0.5 && fi < vInfo.y - 0.5 && h1(floor(along / 3.4 + 40.0) * 3.7 + vInfo.z * 11.0 + fi) < 0.42) {
      // side and back walls: sparse upper-floor windows, so no long blank slabs
      float h = h1(floor(along / 3.4 + 40.0) * 5.1 + vInfo.z * 13.0);
      vec2 uv = vec2((floor(h * 4.0) + fract(along / 3.4)) / 4.0, (3.0 - 3.0 + fy) / 4.0);
      vec3 t = texture2D(uFacade, uv).rgb;
      diffuseColor.rgb = t * mix(vec3(1.0), tint, smoothstep(0.55, 0.8, dot(t, vec3(0.333))));
      glow = texture2D(uFacadeE, uv).rgb * step(0.5, h1(h * 3.3)); // some side windows lit at night
    } else {
      diffuseColor.rgb = tint * pl;
      if (fy < 0.05 && fi > 0.5) diffuseColor.rgb *= 0.8; // slab lines
      // sparse painted ads and posters on otherwise blank walls (street character)
      float pc = floor(along / 6.0 + 40.0);
      float px = fract(along / 6.0 + 40.0);
      float ps = h1(pc * 13.1 + vInfo.z * 7.0 + fi * 2.3);
      if (ps < 0.16 && fi > 0.5 && fy > 0.22 && fy < 0.62 && px > 0.30 && px < 0.70) {
        vec3 ink = mix(vec3(0.72, 0.18, 0.16), vec3(0.14, 0.32, 0.58), step(0.5, h1(ps * 91.0)));
        ink = mix(ink, vec3(0.88, 0.72, 0.16), step(0.82, h1(ps * 37.0)));
        float border = step(0.32, px) * step(px, 0.68) * step(0.24, fy) * step(fy, 0.60);
        diffuseColor.rgb = mix(vec3(0.86, 0.84, 0.78), ink, border);
      }
    }
    // some buildings have an unfinished top floor: bare grey concrete frame with dark openings
    if (h1(vInfo.z * 17.3) < 0.16 && fi > vInfo.y - 1.5 && fi < vInfo.y - 0.5 && fi > 0.5) {
      float u = fract(along / 3.0);
      diffuseColor.rgb = (u < 0.12 || fy < 0.1 || fy > 0.9) ? vec3(0.52, 0.51, 0.49) : vec3(0.12, 0.12, 0.13);
    }
    // contact darkening at the base (fake AO)
    diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 1.2, vBox.y));
  } else if (vObjN.y > 0.5) {
    // flat terrace: parapet top along the edge, its shadow just inside, stained concrete.
    // a few roofs are red-oxide or dark cement, as seen from the drone photo.
    float e = min(vSc.x * 0.5 - abs(vBox.x), vSc.z * 0.5 - abs(vBox.z));
    float rt = h1(vInfo.z * 29.0);
    vec3 roofc = texture2D(uConcrete, vBox.xz / 6.0).rgb;
    vec3 base = rt < 0.14 ? vec3(0.38, 0.14, 0.08) : rt < 0.24 ? vec3(0.33, 0.34, 0.32) : roofc * 0.95;
    diffuseColor.rgb = e < 0.22 ? tint * 0.95 : (e < 0.75 ? base * 0.62 : base);
  }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += glow * uNight * 1.3;`);
  };
  mat.customProgramCacheKey = () => 'lot-v3';
  return mat;
}

// Facade for the real OSM footprints (landmarks: station, colleges, mosques,
// markets). These used to be plain plaster boxes; this adds windows, shutters,
// sills, chajjas, doors and a plinth directly in the shader, using the wall UVs
// and world position, with night-lit windows.
export function createSolidMaterial() {
  const pl = plasterTexture(), co = concreteTexture();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uPlaster = { value: pl }; sh.uniforms.uConcrete = { value: co }; sh.uniforms.uNight = nightUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vON;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vW = (modelMatrix * vec4(position, 1.0)).xyz; vON = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vW; varying vec3 vON;
uniform sampler2D uPlaster; uniform sampler2D uConcrete; uniform float uNight;
float h1(float n) { return fract(sin(n) * 43758.5453); }
float boxMask(vec2 p, vec2 a, vec2 b) {
  vec2 s = smoothstep(a - 0.006, a + 0.006, p) * (1.0 - smoothstep(b - 0.006, b + 0.006, p));
  return s.x * s.y;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 tint = diffuseColor.rgb;
  float glow = 0.0;
  if (abs(vON.y) < 0.5) {
    float along = vW.x + vW.z;
    float cu = along / 3.0; float col = floor(cu); float fx = fract(cu);
    float vv = vW.y / 3.1; float fi = floor(vv); float fy = fract(vv);
    vec3 pl = texture2D(uPlaster, vec2(along * 0.25, vW.y * 0.25)).rgb;
    diffuseColor.rgb = tint * pl;
    float hc = h1(col * 12.9898 + fi * 78.233);
    if (fi < 0.5) {
      // ground floor: plinth wash plus an occasional dark doorway / shutter
      if (vW.y < 0.7) diffuseColor.rgb *= 0.82;
      float door = step(0.55, h1(col * 7.13 + 3.0)) * boxMask(vec2(fx, fy), vec2(0.30, 0.03), vec2(0.70, 0.80));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.17, 0.18), door);
    } else if (hc < 0.9) {
      // upper floor window: glass, frame, half-drawn shutter, sill and chajja
      float w = boxMask(vec2(fx, fy), vec2(0.28, 0.30), vec2(0.72, 0.72));
      float fr = max(boxMask(vec2(fx, fy), vec2(0.25, 0.27), vec2(0.75, 0.75)) - w, 0.0);
      vec3 glass = vec3(0.20, 0.26, 0.30);
      float sh = step(0.5, h1(col * 3.1 + fi * 7.0));
      vec3 shcol = mix(vec3(0.30, 0.45, 0.38), vec3(0.55, 0.45, 0.30), fract(h1(col * 5.0 + fi) * 1.7));
      glass = mix(glass, shcol, sh * (1.0 - step(0.5, fx)));
      diffuseColor.rgb = mix(diffuseColor.rgb, glass, w);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.83, 0.78), fr);
      float cj = boxMask(vec2(fx, fy), vec2(0.23, 0.74), vec2(0.77, 0.81));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.54, 0.50), cj * 0.85);
      float sl = boxMask(vec2(fx, fy), vec2(0.24, 0.27), vec2(0.76, 0.30));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.78, 0.73), sl);
      glow = w * step(0.62, h1(col * 9.3 + fi * 4.1));
    }
    diffuseColor.rgb *= mix(0.70, 1.0, smoothstep(0.0, 1.0, vW.y));
  } else if (vON.y > 0.5) {
    diffuseColor.rgb = texture2D(uConcrete, vW.xz / 6.0).rgb * 0.92;
  }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * glow * uNight * 1.2;');
  };
  mat.customProgramCacheKey = () => 'solid-v2';
  return mat;
}

function key(ix, iz) { return ix + ',' + iz; }
let _glowTex = null;
function glowTexture() { // soft oval light pool
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return (_glowTex = new THREE.CanvasTexture(c));
}
function mergeSimple(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3); let o = 0;
  for (const g of list) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return out;
}

// Which faces of a lot look onto a road (bit 0: +u, 1: -u, 2: +v, 3: -v).
function roadFaces(map, l) {
  let mask = 0;
  const rg = map.roadGrid;
  const test = (x, z) => { let on = false; rg.forEachNear(x - 12, z - 12, x + 12, z + 12, (id) => {
    const dx = rg.bx[id] - rg.ax[id], dz = rg.bz[id] - rg.az[id], l2 = dx * dx + dz * dz;
    let t = l2 ? ((x - rg.ax[id]) * dx + (z - rg.az[id]) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
    if (Math.hypot(rg.ax[id] + dx * t - x, rg.az[id] + dz * t - z) < rg.hw[id] + 0.5) { on = true; return false; } }); return on; };
  const vx = -l.s, vz = l.c;
  const faces = [[l.c, l.s, l.hu], [-l.c, -l.s, l.hu], [vx, vz, l.hv], [-vx, -vz, l.hv]];
  faces.forEach(([fx, fz, h], i) => { if (test(l.cx + fx * (h + 2.2), l.cz + fz * (h + 2.2))) mask |= 1 << i; });
  return mask;
}

export function buildWorld(scene, map, layout) {
  // ?nodetail disables the extra building-detail pass on the small map (A/B + perf).
  const DTL = !new URLSearchParams(location.search).has('nodetail');
  // real OSM places that get a painted board (storefront kinds, nearest the Golai first)
  const golai0 = layout.landmarks.find((q) => q.kind === 'golai');
  const boardShops = (map.shops || []).filter((s) => SHOP_BOARD_STYLE[s.kind])
    .map((s) => ({ s, d: golai0 ? Math.hypot(s.x - golai0.x, s.z - golai0.z) : 0 }))
    .filter((o) => o.d < 460).sort((a, b) => a.d - b.d).slice(0, SHOP_BOARD_TILES).map((o) => o.s);
  const B = map.bounds;
  const CH = map.crop ? CHUNK_SMALL : CHUNK;
  const chunks = new Map();
  const chunkOf = (x, z) => {
    const ix = Math.floor(x / CH), iz = Math.floor(z / CH);
    const k = key(ix, iz);
    let c = chunks.get(k);
    if (!c) {
      c = { ix, iz, cx: (ix + 0.5) * CH, cz: (iz + 0.5) * CH, roadsLane: new MeshBuilder(), roadsMain: new MeshBuilder(),
        shoulder: new MeshBuilder(), bridge: new MeshBuilder(), marks: new MeshBuilder(), bld: new MeshBuilder(), lots: [], trees: [], group: null };
      chunks.set(k, c);
    }
    return c;
  };

  const mats = {
    flat: flatMaterial(),
    road: flatMaterial(asphaltTexture()),
    dirt: flatMaterial(groundTexture()),
    solid: createSolidMaterial(),
    lot: createLotMaterial(),
    tank: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    awning: new THREE.MeshLambertMaterial({ color: 0xffffff, map: tinTexture() }),
    slab: new THREE.MeshLambertMaterial({ color: 0xcfc9bd, map: concreteTexture() }),
    grille: new THREE.MeshLambertMaterial({ color: 0x3a3c3e, map: grilleTexture(), alphaTest: 0.5, side: THREE.DoubleSide }),
    rebar: new THREE.MeshLambertMaterial({ color: 0x5a4a3c }),
    mumty: new THREE.MeshLambertMaterial({ color: 0xffffff, map: plasterTexture() }),
    dish: new THREE.MeshLambertMaterial({ color: 0xeeeeea, side: THREE.DoubleSide }),
    garment: new THREE.MeshLambertMaterial({ map: garmentTexture(), alphaTest: 0.5, side: THREE.DoubleSide }),
    led: new THREE.MeshLambertMaterial({ map: ledSignTexture(), emissiveMap: ledSignTexture(), emissive: 0x777777 }),
    vflex: atlasMaterial({ map: verticalFlexAtlas() }, 2, 1),
    shopGlow: (() => { const m = new THREE.MeshBasicMaterial({ color: 0xffc98a, map: glowTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }); nightDecals.push({ mat: m, max: 0.5 }); return m; })(),
    hoard: atlasMaterial({ map: hoardingAtlas() }, 4, 2),
    trunk: new THREE.MeshLambertMaterial({ color: 0x6b4a2f }),
    canopy: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
    // detail-pass props (default Golai map)
    parapet: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    sign: (() => { const a = shopBoardAtlas(boardShops); const m = atlasMaterial({ map: a.map, emissiveMap: a.emissive, emissive: 0x000000 }, 4, 16); nightEmissive.push({ mat: m, max: 0.6 }); return m; })(),
    ac: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    pipe: new THREE.MeshLambertMaterial({ color: 0x6d675e }),
    meter: new THREE.MeshLambertMaterial({ color: 0x9a9ea1 }),
    solar: new THREE.MeshLambertMaterial({ color: 0x242a33 }),
    solartank: new THREE.MeshLambertMaterial({ color: 0xd9dee1 }),
    panel: new THREE.MeshLambertMaterial({ color: 0x1d2a44 }),
    antenna: new THREE.MeshLambertMaterial({ color: 0x9aa0a6 }),
    washline: new THREE.MeshLambertMaterial({ color: 0x7d766a }),
  };
  const global = new THREE.Group(); global.name = 'global-flats';
  scene.add(global);

  // ---- ground: large plane with gentle colour variation
  {
    const pad = 600;
    const W = B.maxX - B.minX + 2 * pad, H = B.maxZ - B.minZ + 2 * pad;
    const g = new THREE.PlaneGeometry(W, H, 90, 72);
    g.rotateX(-Math.PI / 2);
    g.translate((B.minX + B.maxX) / 2, 0, (B.minZ + B.maxZ) / 2);
    const pos = g.attributes.position; const cols = [];
    const c0 = new THREE.Color(GROUND), c1 = new THREE.Color(0xa9ad72), c2 = new THREE.Color(0xd6c29c), tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const n = Math.sin(x * 0.0031 + Math.sin(z * 0.0017) * 2) * 0.5 + Math.sin(z * 0.0043 + x * 0.0011) * 0.5;
      const m = Math.sin(x * 0.011 + z * 0.007) * 0.5 + 0.5;
      tmp.copy(c0).lerp(c1, Math.max(0, n) * 0.55).lerp(c2, m * 0.25 * (1 - Math.max(0, n)));
      cols.push(tmp.r, tmp.g, tmp.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const gt = groundTexture().clone(); gt.repeat.set(W / 10, H / 10); gt.needsUpdate = true;
    const ground = new THREE.Mesh(g, flatMaterial(gt));
    ground.renderOrder = ORDER.ground; ground.name = 'ground'; ground.receiveShadow = true;
    if (map.crop) ground.material.color.setHex(0x6e675e); // built-up: what little ground shows is dark and shaded
    global.add(ground);
  }

  // ---- parks, water, waterways, rail (global flat layers)
  {
    const parks = new MeshBuilder();
    const parkCol = { park: 0x7fb24f, garden: 0x86b955, playground: 0x9cbf5c, stadium: 0x6fae4a, pitch: 0x6fae4a, track: 0xb5583a };
    for (const p of map.parks) parks.polygonUp(p.pts, 0.02, parkCol[p.kind] || 0x7fb24f);
    if (!parks.isEmpty()) global.add(flatMesh(parks, ORDER.park, mats.flat));

    const water = new MeshBuilder();
    for (const w of map.water) water.polygonUp(w.pts, 0.03, 0x3f8fb5);
    for (const w of map.waterways) {
      const pts = []; for (let i = 0; i < w.pts.length; i += 2) pts.push([w.pts[i], w.pts[i + 1]]);
      water.ribbon(pts, w.width / 2, 0.03, 0x4a95b8, true);
    }
    if (!water.isEmpty()) global.add(flatMesh(water, ORDER.water, mats.flat));

    const rail = new MeshBuilder();
    for (const r of map.rail) {
      const pts = []; for (let i = 0; i < r.pts.length; i += 2) pts.push([r.pts[i], r.pts[i + 1]]);
      rail.ribbon(pts, 2.4, 0.05, 0x8d8378, true);
      // sleepers
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        const L = Math.hypot(bx - ax, bz - az); if (L < 0.1) continue;
        const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
        for (let s = 0.4; s < L; s += 1.6) {
          const x = ax + ux * s, z = az + uz * s;
          rail.quadUp(x + nx * 1.3 - ux * 0.15, z + nz * 1.3 - uz * 0.15, x + nx * 1.3 + ux * 0.15, z + nz * 1.3 + uz * 0.15,
            x - nx * 1.3 + ux * 0.15, z - nz * 1.3 + uz * 0.15, x - nx * 1.3 - ux * 0.15, z - nz * 1.3 - uz * 0.15, 0.06, 0x5e4a3a);
        }
      }
      for (const off of [-0.76, 0.76]) {
        const sh = pts.map((p, i) => {
          const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
          const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
          return [p[0] - (dz / l) * off, p[1] + (dx / l) * off];
        });
        rail.ribbon(sh, 0.09, 0.07, 0x3a3d42);
      }
    }
    if (!rail.isEmpty()) global.add(flatMesh(rail, ORDER.rail, mats.flat));
  }

  // ---- roads, split into per-chunk runs
  for (const road of map.roads) {
    const p = road.pts;
    const major = MAJOR_CLASSES.has(road.cls);
    const col = ROAD_COLOR[road.cls] || 0x777777;
    let run = [[p[0], p[1]]], runChunk = null;
    const flush = () => {
      if (run.length >= 2 && runChunk) {
        const c = runChunk;
        const target = road.bridge ? c.bridge : major ? c.roadsMain : c.roadsLane;
        if (major) c.shoulder.ribbon(run, road.hw + 1.3, 0.04, SHOULDER, true);
        if (road.bridge) target.ribbon(run, road.hw + 0.6, 0.06, 0x9c968c, true);
        target.ribbon(run, road.hw, 0.07, col, true);
      }
    };
    for (let k = 0; k + 3 < p.length; k += 2) {
      const mx = (p[k] + p[k + 2]) / 2, mz = (p[k + 1] + p[k + 3]) / 2;
      const c = chunkOf(mx, mz);
      if (runChunk && c !== runChunk) { flush(); run = [[p[k], p[k + 1]]]; }
      runChunk = c;
      run.push([p[k + 2], p[k + 3]]);
    }
    flush();

    // centre-line dashes on two-way main roads
    if (major && !road.oneway && road.width >= 8) {
      let acc = 0; const DASH = 3, GAP = 4.5, w = 0.11;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
        const L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
        const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz * w, nz = ux * w;
        let s = 0;
        while (s < L) {
          const phase = acc % (DASH + GAP);
          if (phase < DASH) {
            const e = Math.min(L, s + (DASH - phase));
            const x0 = ax + ux * s, z0 = az + uz * s, x1 = ax + ux * e, z1 = az + uz * e;
            chunkOf((x0 + x1) / 2, (z0 + z1) / 2).marks.quadUp(x0 + nx, z0 + nz, x1 + nx, z1 + nz, x1 - nx, z1 - nz, x0 - nx, z0 - nz, 0.08, 0xf4f1e6);
            acc += e - s; s = e;
          } else {
            const e = Math.min(L, s + (DASH + GAP - phase));
            acc += e - s; s = e;
          }
        }
      }
    }
  }

  // ---- OSM buildings (extruded, merged per chunk)
  const bPalette = [0xf2ebe0, 0xe8dccb, 0xdcdcd2, 0xefe4c8, 0xe3cfc4, 0xd4dde0, 0xeadcb4, 0xdcd6e0];
  for (const b of map.buildings) {
    if (layout.skipBuilding && layout.skipBuilding.has(b.i)) continue; // replaced by a hand-built model
    const pts = b.pts, n = pts.length / 2;
    let cx = 0, cz = 0; for (let i = 0; i < n; i++) { cx += pts[2 * i]; cz += pts[2 * i + 1]; } cx /= n; cz /= n;
    const c = chunkOf(cx, cz);
    const tint = layout.buildingTint.get(b.i);
    const wallHex = tint ?? bPalette[(b.i * 2654435761 >>> 0) % bPalette.length];
    const mb = c.bld;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = pts[2 * i], az = pts[2 * i + 1], bx = pts[2 * j], bz = pts[2 * j + 1];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.05) continue;
      mb.wall(ax, az, bx, bz, 0, 0.6, dz / l, -dx / l, 0x8c7b6a); // plinth band
      mb.wall(ax, az, bx, bz, 0.6, b.h, dz / l, -dx / l, wallHex);
    }
    mb.polygonUp(pts, b.h, tint ? 0xb8573f : 0xcac1b2);
  }

  // ---- procedural lots / trees: bucket per chunk
  for (const lot of layout.lots) chunkOf(lot.cx, lot.cz).lots.push(lot);
  for (const t of layout.trees) chunkOf(t.x, t.z).trees.push(t);

  const boxGeo = new THREE.BoxGeometry(1, 1, 1); boxGeo.translate(0, 0.5, 0);
  { // drop the never-seen bottom face (face order px, nx, py, ny, pz, nz)
    const idx = Array.from(boxGeo.index.array); idx.splice(18, 6); boxGeo.setIndex(idx); boxGeo.clearGroups();
  }
  const tankGeo = (() => { const t = new THREE.CylinderGeometry(0.55, 0.55, 1.1, 6, 1, true); t.translate(0, 1.15, 0); const cap = new THREE.CircleGeometry(0.55, 6); cap.rotateX(-Math.PI / 2); cap.translate(0, 1.7, 0); const s = new THREE.CylinderGeometry(0.5, 0.5, 0.6, 4, 1, true); s.translate(0, 0.3, 0); return mergeSimple([t.toNonIndexed(), cap.toNonIndexed(), s.toNonIndexed()]); })(); // plastic tank on a stand
  const mumtyGeo = new THREE.BoxGeometry(2.4, 2.5, 2.6); mumtyGeo.translate(0, 1.25, 0);
  const dishGeo = (() => { const d = new THREE.ConeGeometry(0.45, 0.18, 6, 1, true); d.rotateX(Math.PI - 1.1); d.translate(0, 0.8, 0); return mergeSimple([d.toNonIndexed()]); })();
  const awnGeo = new THREE.BoxGeometry(1, 0.06, 1);
  const balcGeo = new THREE.BoxGeometry(1, 0.14, 1.0); balcGeo.translate(0, 0.07, 0);
  const grilleGeo = new THREE.PlaneGeometry(1, 0.95); grilleGeo.translate(0, 0.62, 0.5);
  const rebarGeo = (() => { const parts = []; for (const [x, z] of [[0, 0], [0.2, 0.2]]) { const b = new THREE.BoxGeometry(0.03, 1.1, 0.03); b.translate(x - 0.1, 0.55, z - 0.1); parts.push(b.toNonIndexed()); } return mergeSimple(parts); })();
  const hoardGeo = new THREE.PlaneGeometry(6, 3); hoardGeo.translate(0, 3.2, 0.05);
  const garmentGeo = new THREE.PlaneGeometry(4, 1.6); garmentGeo.translate(0, 1.75, 0);
  const shopGlowGeo = new THREE.PlaneGeometry(1, 4.5); shopGlowGeo.rotateX(-Math.PI / 2);
  const ledGeo = new THREE.PlaneGeometry(6, 0.9); ledGeo.translate(0, 3.55, 0.08);
  const vflexGeo = new THREE.PlaneGeometry(1.7, 6.0); vflexGeo.translate(0, 7.6, 0.12);
  const hoardPostGeo = (() => { const parts = []; for (const x of [-2.2, 2.2]) { const b = new THREE.BoxGeometry(0.12, 3.4, 0.12); b.translate(x, 1.7, -0.1); parts.push(b.toNonIndexed()); } const fr = new THREE.BoxGeometry(6.1, 3.1, 0.06); fr.translate(0, 3.2, 0); parts.push(fr.toNonIndexed()); return mergeSimple(parts); })();
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 3, 5); trunkGeo.translate(0, 1.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(2.3, 0); crownGeo.scale(1, 0.78, 1); crownGeo.translate(0, 4.2, 0);

  // ---- detail-pass geometry (default Golai map): real 3D relief on existing buildings
  const parapetGeo = (() => { // raised terrace edge: outer faces + top rim only (16 tris), outer 1x1, height 1
    const t = 0.06, parts = [];
    let p = new THREE.PlaneGeometry(1, 1); p.translate(0, 0.5, 0.5); parts.push(p.toNonIndexed()); // +z
    p = new THREE.PlaneGeometry(1, 1); p.rotateY(Math.PI); p.translate(0, 0.5, -0.5); parts.push(p.toNonIndexed()); // -z
    p = new THREE.PlaneGeometry(1, 1); p.rotateY(Math.PI / 2); p.translate(0.5, 0.5, 0); parts.push(p.toNonIndexed()); // +x
    p = new THREE.PlaneGeometry(1, 1); p.rotateY(-Math.PI / 2); p.translate(-0.5, 0.5, 0); parts.push(p.toNonIndexed()); // -x
    p = new THREE.PlaneGeometry(1, t); p.rotateX(-Math.PI / 2); p.translate(0, 1, 0.5 - t / 2); parts.push(p.toNonIndexed());
    p = new THREE.PlaneGeometry(1, t); p.rotateX(-Math.PI / 2); p.translate(0, 1, -(0.5 - t / 2)); parts.push(p.toNonIndexed());
    p = new THREE.PlaneGeometry(t, 1 - 2 * t); p.rotateX(-Math.PI / 2); p.translate(0.5 - t / 2, 1, 0); parts.push(p.toNonIndexed());
    p = new THREE.PlaneGeometry(t, 1 - 2 * t); p.rotateX(-Math.PI / 2); p.translate(-(0.5 - t / 2), 1, 0); parts.push(p.toNonIndexed());
    return mergeSimple(parts);
  })();
  const signGeo = new THREE.PlaneGeometry(1, 1);
  const acGeo = (() => {
    const body = new THREE.BoxGeometry(0.9, 0.66, 0.34); body.translate(0, 0, 0.17);
    const grille = new THREE.BoxGeometry(0.72, 0.5, 0.03); grille.translate(0, 0, 0.345);
    const b1 = new THREE.BoxGeometry(0.06, 0.5, 0.3); b1.translate(0.35, -0.18, 0.15);
    const b2 = b1.clone(); b2.translate(-0.7, 0, 0);
    return mergeSimple([body.toNonIndexed(), grille.toNonIndexed(), b1.toNonIndexed(), b2.toNonIndexed()]);
  })();
  const pipeGeo = (() => { const g = new THREE.CylinderGeometry(0.055, 0.055, 1, 5); g.translate(0, 0.5, 0); return g; })();
  const meterGeo = (() => {
    const box = new THREE.BoxGeometry(0.42, 0.58, 0.16); box.translate(0, 0, 0.08);
    const conduit = new THREE.BoxGeometry(0.05, 1.2, 0.05); conduit.translate(0, -0.86, 0.05);
    return mergeSimple([box.toNonIndexed(), conduit.toNonIndexed()]);
  })();
  const solarCollectorGeo = (() => {
    const parts = [];
    const c0 = new THREE.BoxGeometry(2.0, 0.09, 1.0); c0.rotateX(-0.62); c0.translate(0, 1.15, 0); parts.push(c0.toNonIndexed());
    for (const x of [-0.8, 0.8]) { const leg = new THREE.BoxGeometry(0.06, 1.15, 0.06); leg.translate(x, 0.575, 0.28); parts.push(leg.toNonIndexed()); }
    for (const x of [-0.8, 0.8]) { const leg = new THREE.BoxGeometry(0.06, 0.5, 0.06); leg.translate(x, 0.25, -0.35); parts.push(leg.toNonIndexed()); }
    return mergeSimple(parts);
  })();
  const solarTankGeo = (() => { const g = new THREE.CylinderGeometry(0.27, 0.27, 1.9, 10); g.rotateZ(Math.PI / 2); g.translate(0, 1.44, 0.04); return g; })();
  const panelGeo = (() => {
    const parts = [];
    const p = new THREE.BoxGeometry(1.7, 0.06, 1.0); p.rotateX(-0.5); p.translate(0, 0.75, 0); parts.push(p.toNonIndexed());
    for (const x of [-0.7, 0.7]) { const leg = new THREE.BoxGeometry(0.05, 0.7, 0.05); leg.translate(x, 0.35, 0.2); parts.push(leg.toNonIndexed()); }
    return mergeSimple(parts);
  })();
  const antennaGeo = (() => {
    const parts = [];
    const pole = new THREE.CylinderGeometry(0.03, 0.03, 2.6, 5); pole.translate(0, 1.3, 0); parts.push(pole.toNonIndexed());
    for (const [y, w] of [[2.05, 1.2], [2.32, 0.9], [2.55, 0.6]]) { const bar = new THREE.BoxGeometry(w, 0.03, 0.03); bar.translate(0, y, 0); parts.push(bar.toNonIndexed()); }
    return mergeSimple(parts);
  })();
  const washGeo = (() => { const g = new THREE.PlaneGeometry(3.0, 1.05); g.translate(0, 0.55, 0); return g; })();
  const washLineGeo = (() => { const g = new THREE.BoxGeometry(3.2, 0.03, 0.03); g.translate(0, 1.08, 0); return g; })();
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const treeCols = [0x4f7f2f, 0x5f8f35, 0x467329, 0x6d9a3b, 0x3f6b2a];

  let lotCount = 0, treeCount = 0;
  // detail-pass meshes: 'full' = the whole relief set (high quality), 'lite' = shop boards only
  const detailFull = [], detailLite = [];
  const golaiL = layout.landmarks.find((q) => q.kind === 'golai');
  const lotCells = []; // per-cell lot meshes, distance-culled in update()
  const allChunks = [...chunks.values()];
  const boardsPlaced = []; // {name, kind, x, z, nx, nz}: real boards on shop fronts
  // put each real place's board on the nearest free shop front (within 32 m of the lot front)
  if (map.crop && DTL && boardShops.length) {
    const cand = [];
    const allLots = allChunks.flatMap((c) => c.lots);
    // is anything standing in front of this shop front? (another lot or an OSM building overlapping it)
    const frontBlocked = (l, fx, fz) => {
      const nx = -l.s * l.front, nz = l.c * l.front;
      for (const d of [0.8, 2]) for (const t of [-0.5, 0, 0.5]) {
        const px = fx + nx * d + l.c * l.hu * t, pz = fz + nz * d + l.s * l.hu * t;
        for (const o of allLots) {
          if (o === l || Math.abs(o.cx - px) > 25 || Math.abs(o.cz - pz) > 25) continue;
          const [u, v] = toLocal(o, px, pz);
          if (Math.abs(u) < o.hu && Math.abs(v) < o.hv) return true;
        }
        for (const bd of map.buildings) if (px > bd.bb.x0 && px < bd.bb.x1 && pz > bd.bb.z0 && pz < bd.bb.z1 && pointInPoly(px, pz, bd.pts)) return true;
      }
      return false;
    };
    for (const c of allChunks) for (const l of c.lots) {
      if (!l.shop || l.style === 3 || l.infill) continue;
      if (golaiL && Math.hypot(l.cx - golaiL.x, l.cz - golaiL.z) >= 430) continue;
      const fx = l.cx - l.s * l.hv * l.front, fz = l.cz + l.c * l.hv * l.front; // centre of the road-facing side
      // only true street fronts: a road within a few metres straight out from the board
      const rd = roadAt(map, fx - l.s * l.front * 3, fz + l.c * l.front * 3, 12);
      if (!rd || rd.edgeDist > 2.5) continue;
      if (frontBlocked(l, fx, fz)) continue;
      boardShops.forEach((s, t) => { const d = Math.hypot(s.x - fx, s.z - fz); if (d < 32) cand.push([d, l, t]); });
    }
    cand.sort((a, b) => a[0] - b[0]);
    const usedT = new Set();
    for (const [, l, t] of cand) if (l.board === undefined && !usedT.has(t)) {
      l.board = t; usedT.add(t);
      const nx = -l.s * l.front, nz = l.c * l.front; // outward normal of the shop front
      boardsPlaced.push({ name: boardShops[t].name, kind: boardShops[t].kind, x: l.cx + nx * l.hv, z: l.cz + nz * l.hv, nx, nz });
    }
  }
  for (const c of allChunks) {
    const g = new THREE.Group();
    g.name = `chunk ${c.ix},${c.iz}`;
    if (!c.shoulder.isEmpty()) g.add(flatMesh(c.shoulder, ORDER.shoulder, mats.dirt));
    if (!c.roadsLane.isEmpty()) g.add(flatMesh(c.roadsLane, ORDER.lane, mats.road));
    if (!c.roadsMain.isEmpty()) g.add(flatMesh(c.roadsMain, ORDER.main, mats.road));
    if (!c.bridge.isEmpty()) g.add(flatMesh(c.bridge, ORDER.bridge, mats.road));
    if (!c.marks.isEmpty()) g.add(flatMesh(c.marks, ORDER.marking, mats.flat));
    if (!c.bld.isEmpty()) { const m = new THREE.Mesh(c.bld.build(), mats.solid); m.renderOrder = ORDER.solid; m.castShadow = m.receiveShadow = true; g.add(m); }

    if (c.lots.length) {
      const n = c.lots.length;
      // lot boxes go into ~160 m cells inside the chunk so frustum and shadow-camera culling work
      const SUB = map.crop ? 160 : CH;
      const cells = new Map();
      c.lots.forEach((l) => { const k = Math.floor(l.cx / SUB) + ',' + Math.floor(l.cz / SUB); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(l); });
      const cellOf = new Map(); // lot -> {im, info, faceMask, i}
      for (const list of cells.values()) {
        const geo = boxGeo.clone();
        const cell = { geo, im: new THREE.InstancedMesh(geo, mats.lot, list.length), info: new Float32Array(list.length * 3), faceMask: new Float32Array(list.length) };
        list.forEach((l, i) => cellOf.set(l, { cell, i }));
      }
      const tanks = c.lots.filter((l) => l.tank && (!map.crop || !golaiL || Math.hypot(l.cx - golaiL.x, l.cz - golaiL.z) < 320));
      const tankSet = new Set(tanks);
      const shops = c.lots.filter((l) => l.shop);
      const tm = tanks.length ? new THREE.InstancedMesh(tankGeo, mats.tank, tanks.length) : null;
      const am = shops.length ? new THREE.InstancedMesh(awnGeo, mats.awning, shops.length) : null;
      // balconies (slab + grille) on upper floors, rebar stubs on unfinished roofs, roof hoardings
      const hsh = (l, k) => { const v = Math.sin(l.cx * 12.9898 + l.cz * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };
      const balc = []; const rebar = []; const hoard = []; const mumty = []; const dish = []; const frames = []; const tarpLots = []; const modernLots = [];
      // detail-pass: parapets, shop boards, AC units, downpipes, meters, solar, antennas, washing
      const parapets = []; const signs = []; const acs = []; const pipes = []; const meters = []; const solars = []; const panels = []; const antennas = []; const washes = [];
      for (const l of c.lots) {
        // fine details only where they are seen up close (near the Golai on the small map)
        const dG = golaiL ? Math.hypot(l.cx - golaiL.x, l.cz - golaiL.z) : 0;
        const detail = !map.crop || dG < 200;
        if (detail) for (let f = 1; f < l.floors; f++) if (hsh(l, f) < 0.42 && l.hu > 1.6) balc.push([l, f]);
        if (detail && !l.tank && hsh(l, 9) < 0.22) rebar.push(l);
        if (l.shop && l.floors >= 2 && hsh(l, 11) < (map.crop ? (dG < 260 ? 0.24 : 0.1) : 0.03) && l.hu > 2.2) hoard.push(l);
        else if (map.crop && l.floors >= 2 && hsh(l, 12) < 0.05 && l.hu > 2.2 && l.front) frames.push(l); // empty steel hoarding frames
        const roofNear = !map.crop || dG < 380;
        if (roofNear && l.floors >= 2 && l.style !== 2 && hsh(l, 13) < (map.crop ? 0.34 : 0.4) && l.hu > 2.2 && l.hv > 2.2) mumty.push(l);
        if ((!map.crop || dG < 320) && hsh(l, 14) < (map.crop ? 0.2 : 0.25) && l.style !== 2) dish.push(l);
        if (l.tarp) tarpLots.push(l);
        if (l.style === 3) modernLots.push(l);
        if (map.crop && DTL) {
          // parapet ring: a real raised edge on every terrace (very visible from above)
          if (hsh(l, 60) < 0.92) parapets.push(l);
          const area = l.hu * l.hv * 4;
          if (l.shop && l.style !== 3 && dG < 430 && (l.board !== undefined || hsh(l, 61) < 0.8)) signs.push(l);
          if (l.floors >= 2 && dG < 280 && hsh(l, 62) < 0.36) acs.push(l);
          if (dG < 340 && hsh(l, 63) < 0.5) pipes.push(l);
          if (l.shop && dG < 230 && hsh(l, 64) < 0.55) meters.push(l);
          if (l.floors >= 2 && dG < 430 && area > 46 && hsh(l, 65) < 0.16) solars.push(l);
          if (dG < 430 && area > 40 && hsh(l, 66) < 0.08) panels.push(l);
          if (l.floors >= 2 && dG < 430 && hsh(l, 67) < 0.18) antennas.push(l);
          if (l.floors >= 2 && dG < 320 && area > 40 && hsh(l, 68) < 0.1) washes.push(l);
        }
      }
      const pM = parapets.length ? new THREE.InstancedMesh(parapetGeo, mats.parapet, parapets.length) : null;
      const sM = signs.length ? new THREE.InstancedMesh(signGeo.clone(), mats.sign, signs.length) : null;
      const aM = acs.length ? new THREE.InstancedMesh(acGeo, mats.ac, acs.length) : null;
      const pipM = pipes.length ? new THREE.InstancedMesh(pipeGeo, mats.pipe, pipes.length) : null;
      const metM = meters.length ? new THREE.InstancedMesh(meterGeo, mats.meter, meters.length) : null;
      const solM = solars.length ? new THREE.InstancedMesh(solarCollectorGeo, mats.solar, solars.length) : null;
      const stM = solars.length ? new THREE.InstancedMesh(solarTankGeo, mats.solartank, solars.length) : null;
      const pnlM = panels.length ? new THREE.InstancedMesh(panelGeo, mats.panel, panels.length) : null;
      const antM = antennas.length ? new THREE.InstancedMesh(antennaGeo, mats.antenna, antennas.length) : null;
      const washM = washes.length ? new THREE.InstancedMesh(washGeo, mats.garment, washes.length) : null;
      const wlM = washes.length ? new THREE.InstancedMesh(washLineGeo, mats.washline, washes.length) : null;
      const bm = balc.length ? new THREE.InstancedMesh(balcGeo, mats.slab, balc.length) : null;
      const gm = balc.length ? new THREE.InstancedMesh(grilleGeo, mats.grille, balc.length) : null;
      const rm = rebar.length ? new THREE.InstancedMesh(rebarGeo, mats.rebar, rebar.length * 2) : null;
      const hm = hoard.length ? new THREE.InstancedMesh(hoardGeo.clone(), mats.hoard, hoard.length) : null;
      const pm = hoard.length ? new THREE.InstancedMesh(hoardPostGeo, mats.rebar, hoard.length) : null;
      let ti = 0, ai = 0;
      c.lots.forEach((l, i) => {
        dummy.position.set(l.cx, 0, l.cz); dummy.rotation.set(0, -l.angle, 0); dummy.scale.set(l.hu * 2, l.h, l.hv * 2);
        { const { cell, i: j } = cellOf.get(l);
          dummy.updateMatrix(); cell.im.setMatrixAt(j, dummy.matrix);
          cell.im.setColorAt(j, col.setHex(l.color));
          cell.info[3 * j] = l.front * (l.shop ? 2 : 1); cell.info[3 * j + 1] = l.floors; cell.info[3 * j + 2] = (l.cx * 0.137 + l.cz * 0.071) % 1;
          cell.faceMask[j] = (map.crop ? roadFaces(map, l) : 0) + 16 * (l.style || 0); }
        const vx = -l.s, vz = l.c; // local v axis in world
        if (tankSet.has(l)) {
          const u = l.tankU * l.hu * 2, v = l.tankV * l.hv * 2;
          dummy.position.set(l.cx + l.c * u + vx * v, l.h, l.cz + l.s * u + vz * v);
          dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
          tm.setMatrixAt(ti, dummy.matrix); tm.setColorAt(ti, col.setHex(hsh(l, 3) < 0.65 ? 0x1f1f21 : 0x2f5f9e)); ti++;
        }
        if (l.shop) {
          const off = l.hv + 0.65;
          dummy.position.set(l.cx + vx * off * l.front, 2.95, l.cz + vz * off * l.front);
          dummy.rotation.set(l.front * 0.28, -l.angle, 0, 'YXZ');
          dummy.scale.set(l.hu * 1.8, 1, 1.35); dummy.updateMatrix();
          if (l.tarp) { const o2 = l.hv + 1.9; dummy.position.set(l.cx + vx * o2 * l.front, 2.7, l.cz + vz * o2 * l.front); dummy.scale.set(l.hu * 2, 1, 3.8); dummy.updateMatrix(); } // deep tarps over the kerb
          am.setMatrixAt(ai, dummy.matrix); am.setColorAt(ai, col.setHex(l.tarp ? [0x2f6fb8, 0x2f8f5a, 0x3a7fc8][Math.floor(hsh(l, 4) * 3)] : [0xb9c1c6, 0xb9c1c6, 0x3f7fc0, 0xd98a3a, 0x5d9a63, 0xc9c2b4][Math.floor(hsh(l, 4) * 6)])); ai++;
        }
      });
      balc.forEach(([l, f], k) => {
        const vx = -l.s, vz = l.c, w = Math.min(l.hu * 2 * 0.62, 4.2), off = l.hv + 0.5;
        const u = (hsh(l, f + 20) - 0.5) * (l.hu * 2 - w);
        dummy.position.set(l.cx + vx * off * l.front + l.c * u, f * 3.1, l.cz + vz * off * l.front + l.s * u);
        dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(w, 1, 1); dummy.updateMatrix();
        bm.setMatrixAt(k, dummy.matrix); gm.setMatrixAt(k, dummy.matrix);
      });
      let ri = 0;
      for (const l of rebar) for (const [su, sv] of [[-1, -1], [1, 1]]) {
        const vx = -l.s, vz = l.c, u = su * (l.hu - 0.25), v = sv * (l.hv - 0.25);
        dummy.position.set(l.cx + l.c * u + vx * v, l.h, l.cz + l.s * u + vz * v); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 0.7 + hsh(l, ri) * 0.8, 1); dummy.updateMatrix();
        rm.setMatrixAt(ri++, dummy.matrix);
      }
      hoard.forEach((l, k) => {
        const vx = -l.s, vz = l.c, off = l.hv - 0.6;
        dummy.position.set(l.cx + vx * off * l.front, l.h, l.cz + vz * off * l.front);
        dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(Math.min(l.hu * 2, 7) / 6, 1, 1); dummy.updateMatrix();
        hm.setMatrixAt(k, dummy.matrix); pm.setMatrixAt(k, dummy.matrix);
      });
      if (hm) hm.geometry.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(hoard.map((l) => Math.floor(hsh(l, 5) * 8))), 1));
      // staircase head-rooms (mumty), satellite dishes, empty hoarding frames
      const mm = mumty.length ? new THREE.InstancedMesh(mumtyGeo, mats.mumty, mumty.length) : null;
      mumty.forEach((l, k) => { const vx = -l.s, vz = l.c, u = (hsh(l, 15) - 0.5) * (l.hu * 2 - 2.6), v = (hsh(l, 16) - 0.5) * (l.hv * 2 - 2.8);
        dummy.position.set(l.cx + l.c * u + vx * v, l.h - 0.1, l.cz + l.s * u + vz * v); dummy.rotation.set(0, -l.angle, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        mm.setMatrixAt(k, dummy.matrix); mm.setColorAt(k, col.setHex(l.color)); });
      const dm = dish.length ? new THREE.InstancedMesh(dishGeo, mats.dish, dish.length) : null;
      dish.forEach((l, k) => { const vx = -l.s, vz = l.c, u = (hsh(l, 17) - 0.5) * l.hu * 1.6, v = (hsh(l, 18) - 0.5) * l.hv * 1.6;
        dummy.position.set(l.cx + l.c * u + vx * v, l.h, l.cz + l.s * u + vz * v); dummy.rotation.set(0, hsh(l, 19) * 6.28, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); dm.setMatrixAt(k, dummy.matrix); });
      const fm = frames.length ? new THREE.InstancedMesh(hoardPostGeo, mats.rebar, frames.length) : null;
      frames.forEach((l, k) => { const vx = -l.s, vz = l.c, off = l.hv - 0.6;
        dummy.position.set(l.cx + vx * off * l.front, l.h, l.cz + vz * off * l.front); dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(Math.min(l.hu * 2, 7) / 6, 1, 1); dummy.updateMatrix(); fm.setMatrixAt(k, dummy.matrix); });
      // photo-01 street: garments hanging under the tarps, LED sign band + vertical flex on the modern block
      // warm light spilling onto the street from open shop fronts (night only)
      const shopLots = c.lots.filter((l) => l.shop);
      const sgm = shopLots.length ? new THREE.InstancedMesh(shopGlowGeo, mats.shopGlow, shopLots.length) : null;
      shopLots.forEach((l, k) => { const vx = -l.s, vz = l.c, off = l.hv + 2.0;
        dummy.position.set(l.cx + vx * off * l.front, 0.13, l.cz + vz * off * l.front); dummy.rotation.set(0, -l.angle, 0); dummy.scale.set(Math.min(l.hu * 2.2, 9), 1, 1); dummy.updateMatrix(); sgm.setMatrixAt(k, dummy.matrix); });
      if (sgm) { sgm.renderOrder = ORDER.solid + 5; sgm.computeBoundingSphere(); sgm.name = 'shop light spill'; g.add(sgm); }
      const gmt = tarpLots.length ? new THREE.InstancedMesh(garmentGeo, mats.garment, tarpLots.length) : null;
      tarpLots.forEach((l, k) => { const vx = -l.s, vz = l.c, off = l.hv + 2.6;
        dummy.position.set(l.cx + vx * off * l.front, 0, l.cz + vz * off * l.front); dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(Math.min(l.hu * 1.7, 6) / 4, 1, 1); dummy.updateMatrix(); gmt.setMatrixAt(k, dummy.matrix); });
      const ledm = modernLots.length ? new THREE.InstancedMesh(ledGeo, mats.led, modernLots.length) : null;
      const vfm = modernLots.length ? new THREE.InstancedMesh(vflexGeo.clone(), mats.vflex, modernLots.length * 2) : null;
      modernLots.forEach((l, k) => { const vx = -l.s, vz = l.c, off = l.hv + 0.06;
        const base = (u) => { dummy.position.set(l.cx + vx * off * l.front + l.c * u, 0, l.cz + vz * off * l.front + l.s * u); dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); };
        base(0); dummy.scale.set(l.hu * 2 / 6, 1, 1); dummy.updateMatrix(); ledm.setMatrixAt(k, dummy.matrix);
        for (const [j, su] of [[0, -1], [1, 1]]) { base(su * (l.hu - 1.0)); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); vfm.setMatrixAt(2 * k + j, dummy.matrix); }
      });
      if (vfm) vfm.geometry.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(modernLots.flatMap((_, k) => [k % 2, (k + 1) % 2])), 1));

      // ---- detail-pass placement (default Golai map)
      parapets.forEach((l, k) => {
        dummy.position.set(l.cx, l.h - 0.03, l.cz); dummy.rotation.set(0, -l.angle, 0); dummy.scale.set(l.hu * 2, 0.52, l.hv * 2); dummy.updateMatrix();
        pM.setMatrixAt(k, dummy.matrix); pM.setColorAt(k, col.setHex(l.color));
      });
      signs.forEach((l, k) => {
        const vx = -l.s, vz = l.c, off = l.hv + 0.09, w = Math.min(l.hu * 2 * 0.86, 4.2);
        dummy.position.set(l.cx + vx * off * l.front, Math.min(3.5, l.h - 0.45), l.cz + vz * off * l.front);
        dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(w, 0.82, 1); dummy.updateMatrix();
        sM.setMatrixAt(k, dummy.matrix);
      });
      if (sM) sM.geometry.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(signs.map((l) => l.board ?? SHOP_BOARD_TILES + Math.floor(hsh(l, 69) * 16))), 1));
      acs.forEach((l, k) => {
        const side = hsh(l, 70) < 0.5 ? -1 : 1;
        const u = side * (l.hu + 0.18), v = (hsh(l, 71) - 0.5) * (l.hv * 1.2);
        const fl = 1 + Math.floor(hsh(l, 72) * Math.max(1, l.floors - 1));
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, fl * 3.1 + 1.5, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, -l.angle + (side > 0 ? Math.PI / 2 : -Math.PI / 2), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        aM.setMatrixAt(k, dummy.matrix); aM.setColorAt(k, col.setHex(hsh(l, 73) < 0.6 ? 0xe2e5e5 : 0xc3c7c9));
      });
      pipes.forEach((l, k) => {
        const u = (hsh(l, 74) < 0.5 ? -1 : 1) * (l.hu - 0.12), v = (l.hv + 0.1) * l.front;
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, 0, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, 0, 0); dummy.scale.set(1, l.h, 1); dummy.updateMatrix(); pipM.setMatrixAt(k, dummy.matrix);
      });
      meters.forEach((l, k) => {
        const u = (hsh(l, 75) - 0.5) * (l.hu * 1.4), off = l.hv + 0.13;
        dummy.position.set(l.cx + (-l.s) * off * l.front + l.c * u, 1.5, l.cz + l.c * off * l.front + l.s * u);
        dummy.rotation.set(0, -l.angle + (l.front < 0 ? Math.PI : 0), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); metM.setMatrixAt(k, dummy.matrix);
      });
      solars.forEach((l, k) => {
        const u = (hsh(l, 76) - 0.5) * (l.hu * 2 - 2.4), v = (hsh(l, 77) - 0.5) * (l.hv * 2 - 1.6);
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, l.h + 0.02, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, -l.angle + (hsh(l, 78) < 0.5 ? 0 : Math.PI / 2), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        solM.setMatrixAt(k, dummy.matrix); stM.setMatrixAt(k, dummy.matrix);
      });
      panels.forEach((l, k) => {
        const u = (hsh(l, 79) - 0.5) * (l.hu * 2 - 2.0), v = (hsh(l, 80) - 0.5) * (l.hv * 2 - 1.4);
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, l.h + 0.02, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, -l.angle + (hsh(l, 81) < 0.5 ? 0 : Math.PI / 2), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pnlM.setMatrixAt(k, dummy.matrix);
      });
      antennas.forEach((l, k) => {
        const u = (hsh(l, 82) - 0.5) * (l.hu * 1.7), v = (hsh(l, 83) - 0.5) * (l.hv * 1.7);
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, l.h, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, hsh(l, 84) * 6.28, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); antM.setMatrixAt(k, dummy.matrix);
      });
      washes.forEach((l, k) => {
        const u = (hsh(l, 85) - 0.5) * Math.max(0, l.hu * 2 - 3.2), v = (hsh(l, 86) - 0.5) * Math.max(0, l.hv * 2 - 1.4);
        dummy.position.set(l.cx + l.c * u + (-l.s) * v, l.h, l.cz + l.s * u + l.c * v);
        dummy.rotation.set(0, -l.angle + (hsh(l, 87) < 0.5 ? 0 : Math.PI / 2), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        washM.setMatrixAt(k, dummy.matrix); wlM.setMatrixAt(k, dummy.matrix);
      });
      for (const m of [bm, gm, rm, hm, pm, mm, dm, fm, gmt, ledm, vfm, pM, sM, aM, pipM, metM, solM, stM, pnlM, antM, washM, wlM]) if (m) {
        m.computeBoundingSphere(); m.renderOrder = ORDER.solid;
        m.castShadow = m === hm || m === mm || m === solM || m === stM;
        g.add(m);
      }
      for (const m of [pM, aM, pipM, metM, solM, stM, pnlM, antM, washM, wlM]) if (m) detailFull.push(m);
      if (sM) detailLite.push(sM);
      for (const list of cells.values()) {
        const { cell } = cellOf.get(list[0]);
        cell.geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(cell.info, 3));
        cell.geo.setAttribute('aFaces', new THREE.InstancedBufferAttribute(cell.faceMask, 1));
        cell.im.instanceMatrix.needsUpdate = true; cell.im.computeBoundingSphere();
        cell.im.renderOrder = ORDER.solid; cell.im.castShadow = cell.im.receiveShadow = true; cell.im.name = 'shop-houses';
        g.add(cell.im); lotCells.push(cell.im);
      }
      if (tm) { tm.computeBoundingSphere(); tm.renderOrder = ORDER.solid; g.add(tm); }
      if (am) { am.computeBoundingSphere(); am.renderOrder = ORDER.solid; g.add(am); }
      lotCount += n;
    }
    if (c.trees.length) {
      const n = c.trees.length;
      const tr = new THREE.InstancedMesh(trunkGeo, mats.trunk, n);
      const cr = new THREE.InstancedMesh(crownGeo, mats.canopy, n);
      c.trees.forEach((t, i) => {
        dummy.position.set(t.x, 0, t.z); dummy.rotation.set(0, t.tone * 6.28, 0); dummy.scale.setScalar(t.s); dummy.updateMatrix();
        tr.setMatrixAt(i, dummy.matrix); cr.setMatrixAt(i, dummy.matrix);
        // a few gulmohar trees in flame orange
        cr.setColorAt(i, col.setHex(t.tone > 0.9 ? 0xe2572b : treeCols[Math.floor(t.tone * 50) % treeCols.length]));
      });
      tr.computeBoundingSphere(); cr.computeBoundingSphere();
      tr.renderOrder = cr.renderOrder = ORDER.solid;
      tr.castShadow = cr.castShadow = true;
      g.add(tr, cr);
      treeCount += n;
    }
    // free builder memory
    c.roadsLane = c.roadsMain = c.shoulder = c.bridge = c.marks = c.bld = null; c.lots = c.trees = null;
    g.matrixAutoUpdate = false;
    for (const ch of g.children) { ch.matrixAutoUpdate = false; ch.updateMatrix(); }
    c.group = g;
    scene.add(g);
  }

  let viewDist = 850;
  return {
    chunks: allChunks,
    stats: { chunks: allChunks.length, lots: lotCount, trees: treeCount, detail: detailFull.length, realBoards: boardsPlaced.length, boardShops: boardShops.length },
    boards: boardsPlaced,
    setViewDistance(d) { viewDist = d; },
    // detail pass by quality, switchable at any time: 'full' | 'lite' (shop boards only) | 'none'
    setDetail(level) { for (const m of detailFull) m.visible = level === 'full'; for (const m of detailLite) m.visible = level !== 'none'; },
    // Distance culling around (x, z). showAll is used by the top-down view.
    update(x, z, showAll = false) {
      const lim = viewDist + CH * 0.71;
      for (const c of allChunks) {
        c.group.visible = showAll || Math.hypot(c.cx - x, c.cz - z) < lim;
      }
      for (const m of lotCells) {
        const s = m.boundingSphere;
        m.visible = showAll || Math.hypot(s.center.x - x, s.center.z - z) - s.radius < viewDist;
      }
    },
  };
}
