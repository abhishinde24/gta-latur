// Environment: sky dome with soft clouds, sun + hemisphere light, hazy fog,
// soft shadows around the player, and day / dusk / night presets.
import * as THREE from 'three';

const PRESETS = {
  // overcast, hazy afternoon (reference photo 01/02)
  day: {
    skyTop: 0x8f9aa6, skyHorizon: 0xd9d6cc, cloud: 0xe9e7e1, cloudDark: 0x8d929a, cloudiness: 0.72,
    sunColor: 0xfff1dc, sunI: 1.55, sunAz: 205, sunEl: 52,
    hemiSky: 0xd4dbe2, hemiGround: 0x8a7a62, hemiI: 1.35,
    fog: 0xcfccc2, fogNear: 90, fogFar: 760, exposure: 1.0, night: 0,
  },
  // low sun in the west behind the dome (reference photo 04)
  dusk: {
    skyTop: 0x86aab8, skyHorizon: 0xf0e2b4, cloud: 0xf4e7cf, cloudDark: 0x8e8a92, cloudiness: 0.38,
    sunColor: 0xffc27a, sunI: 2.0, sunAz: 297, sunEl: 12,
    hemiSky: 0x8c8ea6, hemiGround: 0x3b3230, hemiI: 0.42,
    fog: 0xb9ab95, fogNear: 70, fogFar: 650, exposure: 0.95, night: 0.1, sunGlow: 1.6,
  },
  // night (reference photo 03): deep blue sky, warm lit arcades
  night: {
    skyTop: 0x080b2e, skyHorizon: 0x3b2c6e, cloud: 0x2a2552, cloudDark: 0x0d0f26, cloudiness: 0.3,
    sunColor: 0x9fb2ff, sunI: 0.22, sunAz: 140, sunEl: 40,
    hemiSky: 0x3a4680, hemiGround: 0x2a2018, hemiI: 0.6,
    fog: 0x1c1d3c, fogNear: 60, fogFar: 520, exposure: 1.15, night: 1,
  },
};
export const PRESET_NAMES = Object.keys(PRESETS);

const skyVert = `varying vec3 vDir;
void main() { vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`;
const skyFrag = `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uCloud; uniform vec3 uCloudDark; uniform float uCloudiness; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunGlow;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(max(h, 0.0), 0.55));
  // clouds projected on a flat layer
  vec2 uv = d.xz / (max(d.y, 0.02) + 0.18) * 1.3;
  float c = fbm(uv + vec2(3.1, 1.7));
  float cov = smoothstep(1.0 - uCloudiness, 1.0 - uCloudiness + 0.35, c);
  float shade = fbm(uv * 1.7 + 4.0);
  vec3 cl = mix(uCloud, uCloudDark, smoothstep(0.35, 0.8, shade));
  col = mix(col, cl, cov * smoothstep(-0.02, 0.12, d.y));
  // sun glow
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(s, 900.0) * 6.0 + pow(s, 64.0) * 1.2 + pow(s, 6.0) * 0.35) * uSunGlow;
  col = mix(col, uHorizon * 0.8, smoothstep(0.0, -0.2, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createEnvironment(scene, renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const uniforms = {
    uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uCloud: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() },
    uCloudiness: { value: 0.6 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uSunGlow: { value: 0.3 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), new THREE.ShaderMaterial({
    uniforms, vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  }));
  sky.renderOrder = -10; // before the flat ground layers (which start at 0)
  sky.frustumCulled = false; sky.name = 'sky';
  scene.add(sky);
  scene.background = null;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x808080, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.09;
  scene.add(hemi, sun, sun.target);
  const fog = new THREE.Fog(0xcccccc, 100, 800);
  scene.fog = fog;

  // a few warm lights at the Golai for the night preset (added by setNightLights)
  const nightLights = [];
  let shadowSize = 0, shadowHalf = 70, current = 'day', drawDistance = 900;

  const env = {
    sky, sun, hemi, fog, presets: PRESETS,
    get preset() { return current; },
    get nightFactor() { return PRESETS[current].night; },
    onPreset: [],
    // size 0 = shadows off
    setShadows(size) {
      shadowSize = size;
      renderer.shadowMap.enabled = size > 0;
      sun.castShadow = size > 0;
      if (size > 0) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
        shadowHalf = size >= 2048 ? 75 : 50; // metres around the player that receive soft shadows
        const c = sun.shadow.camera; c.left = -shadowHalf; c.right = shadowHalf; c.top = shadowHalf; c.bottom = -shadowHalf; c.near = 1; c.far = 600; c.updateProjectionMatrix();
      }
      scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    },
    setDrawDistance(d) { drawDistance = d; env.apply(current); },
    addNightLight(x, y, z, color = 0xffc98a, intensity = 30, dist = 40) {
      const l = new THREE.PointLight(color, 0, dist, 2); l.position.set(x, y, z); l.userData.full = intensity; scene.add(l); nightLights.push(l);
    },
    apply(name) {
      const P = PRESETS[name] || PRESETS.day; current = PRESETS[name] ? name : 'day';
      uniforms.uTop.value.setHex(P.skyTop); uniforms.uHorizon.value.setHex(P.skyHorizon);
      uniforms.uCloud.value.setHex(P.cloud); uniforms.uCloudDark.value.setHex(P.cloudDark);
      uniforms.uCloudiness.value = P.cloudiness; uniforms.uSunColor.value.setHex(P.sunColor);
      uniforms.uSunGlow.value = P.sunGlow ?? (P.night > 0.5 ? 0 : 0.25);
      const az = (P.sunAz * Math.PI) / 180, el = (P.sunEl * Math.PI) / 180;
      // azimuth measured from north, clockwise: north = -z, east = +x
      env.sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
      uniforms.uSunDir.value.copy(env.sunDir);
      sun.color.setHex(P.sunColor); sun.intensity = P.sunI;
      hemi.color.setHex(P.hemiSky); hemi.groundColor.setHex(P.hemiGround); hemi.intensity = P.hemiI;
      fog.color.setHex(P.fog); fog.near = P.fogNear; fog.far = Math.min(P.fogFar, drawDistance * 0.98);
      renderer.toneMappingExposure = P.exposure;
      for (const l of nightLights) l.intensity = l.userData.full * P.night * P.night; // lamps only really count after dark
      for (const fn of env.onPreset) fn(P.night, current);
    },
    // keep the sky on the camera and the shadow box around the player
    update(camera, px, pz) {
      sky.position.copy(camera.position);
      const d = env.sunDir || new THREE.Vector3(0, 1, 0);
      // snap to texel grid to avoid shimmering
      const step = shadowSize ? (shadowHalf * 2) / shadowSize : 1;
      const sx = Math.round(px / step) * step, sz = Math.round(pz / step) * step;
      sun.target.position.set(sx, 0, sz);
      sun.position.set(sx + d.x * 300, d.y * 300, sz + d.z * 300);
      sun.target.updateMatrixWorld();
    },
  };
  env.apply('day');
  return env;
}
