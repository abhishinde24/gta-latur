// GTA Latur — milestone 1 bootstrap: load map, build world, drive an auto.
import * as THREE from 'three';
import { loadMap, roadAt } from './mapdata.js';
import { buildLayout, nearestRoadPoint } from './layout.js';
import { buildWorld } from './world.js';
import { buildLandmarks } from './landmarks.js';
import { VehiclePhysics } from './physics.js';
import { buildRickshaw } from './rickshaw.js';
import { Input, isTouchDevice } from './input.js';
import { ChaseCamera } from './camera.js';
import { Hud } from './hud.js';
import { createEnvironment } from './lighting.js';
import { settings, MAX } from './settings.js';
import { buildRoadGraph } from './roadgraph.js';
import { TrafficSim } from './traffic-sim.js';
import { PedSim, buildHotspots, REACT0, punchable } from './peds-sim.js';
import { CrowdRenderer } from './crowd-render.js';
import { Walker } from './walker.js';
import { PLAYER_VEHICLE_GEOMETRY, barOf } from './models.js';
import { buildPlayer } from './player.js';
import { PoliceSim } from './police.js';
import { VTYPES } from './traffic-sim.js';
import { edgePose } from './roadgraph.js';
import { Sound } from './audio.js';
import { Radio } from './radio.js';
import { buildStreetLife, radialTexture } from './streetlife.js';
import { nightUniform, nightDecals, nightEmissive } from './world.js';
import { FareLoop } from './fare-hud.js';
import { Menu } from './menu.js';
import { setLabel, setIcon } from './ui.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
// ?debug&prof: per-subsystem frame timings in window.__prof
const PROF = params.has('prof') ? { t: 0, acc: {}, n: 0, start() { this.t = performance.now(); this.n++; }, mark(k) { const t = performance.now(); this.acc[k] = (this.acc[k] || 0) + t - this.t; this.t = t; } } : null;
if (PROF) window.__prof = PROF;
const loadFill = document.getElementById('load-fill');
const loadMsg = document.getElementById('load-msg');
const loadPct = document.getElementById('load-pct'), loadAuto = document.getElementById('load-auto');
const setLoad = (f, msg) => {
  loadFill.style.width = `${Math.round(f * 100)}%`; loadPct.textContent = `${Math.round(f * 100)}%`;
  loadAuto.style.setProperty('--p', f.toFixed(3));
  if (msg) loadMsg.textContent = msg;
};
// rotating tips under the loading bar (Marathi first, English after)
const LOAD_TIPS = [
  'हात दाखवणाऱ्या प्रवाशाजवळ थांबा · stop by a waving passenger to start a fare',
  'हवालदार दिसला की हळू चला · slow down when a havaldar is watching',
  'गोलाईभोवती खरी दुकानं आहेत · the shops around the Golai have their real names',
  'Esc दाबा: सेटिंग्ज आणि नियंत्रणं · press Esc for settings and controls',
  'H: हॉर्न वाजवा, वाट मोकळी करा · H sounds the horn and clears the way',
];
const loadTip = document.getElementById('load-tip');
let tipI = Math.floor(Math.random() * LOAD_TIPS.length);
const showTip = () => { loadTip.textContent = LOAD_TIPS[tipI++ % LOAD_TIPS.length]; };
showTip();
const tipTimer = setInterval(showTip, 3200);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function start() {
  const touch = isTouchDevice();
  document.body.classList.toggle('touch', touch);
  const canvas = document.getElementById('scene');
  settings.init(touch, params.get('quality'));
  const dprCap = settings.pixelRatio;
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: !(touch && devicePixelRatio >= 2), powerPreference: 'high-performance',
    preserveDrawingBuffer: DEBUG,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  const scene = new THREE.Scene();
  const env = createEnvironment(scene, renderer);
  const fog = env.fog;

  setLoad(0.05, 'Fetching the map…');
  // Default: the small hand-dressed map around Ganj Golai. ?map=full = whole city.
  const FULL = params.get('map') === 'full';
  const map = await loadMap(FULL ? 'data/map.json' : 'data/golai.json', (f) => setLoad(0.05 + f * 0.4));
  map.isFull = FULL;
  setLoad(0.5, 'Laying out the lanes…'); await nextFrame();
  const layout = buildLayout(map);
  setLoad(0.7, 'Building the city…'); await nextFrame();
  const world = buildWorld(scene, map, layout);
  const lms = buildLandmarks(scene, map, layout);
  const street = buildStreetLife(scene, layout.clutter);
  const headLight = { mat: null, night: 0 }; // filled in once the auto exists
  env.onPreset.push((night) => { street.setNight(night); nightUniform.value = night; headLight.night = night; if (headLight.mat) headLight.mat.opacity = 0.55 * night; for (const dcl of nightDecals) { dcl.mat.opacity = dcl.max * night; dcl.mat.visible = night > 0.05; } for (const e of nightEmissive) e.mat.emissive.setScalar(e.max * night); });
  world.setViewDistance(settings.drawDistance);
  // building detail pass per quality: only High. Medium was already at 298 of its 300 draw calls
  // without it, and even the 'lite' shop boards alone take the chase view to 302.
  const DETAIL = { low: 'none', medium: 'none', high: 'full' };
  world.setDetail(DETAIL[settings.level]);
  env.setDrawDistance(settings.drawDistance);
  env.setShadows(settings.shadow);
  if (lms.golai) {
    env.onPreset.push((night) => lms.golai.setNight(night));
    // warm lamps at the gateway and around the arcade for the night preset
    const g = layout.landmarks.find((l) => l.kind === 'golai');
    const gb = g.gateBearing ?? 0;
    env.addNightLight(g.x + Math.cos(gb) * (g.r + 7), 6, g.z + Math.sin(gb) * (g.r + 7), 0xffd2a0, 900, 55);
    for (const k of [1, 2, 3, 4, 5]) { const a = gb + (k * Math.PI * 2) / 6; env.addNightLight(g.x + Math.cos(a) * (g.r + 7), 5, g.z + Math.sin(a) * (g.r + 7), 0xffc890, 500, 40); }
  }
  env.apply(['day', 'dusk', 'night'].includes(params.get('light')) ? params.get('light') : 'day');
  setLoad(0.9, 'Starting the auto…'); await nextFrame();

  const roadQuery = (x, z) => { const r = roadAt(map, x, z, 30); return !!(r && r.onRoad); };
  let phys = new VehiclePhysics(layout.colliders, roadQuery, 'auto');
  phys.place(layout.spawn.x, layout.spawn.z, layout.spawn.heading);
  let auto = buildRickshaw();
  scene.add(auto.root);
  // headlight pool on the road ahead of the auto (night only)
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff1cf, map: radialTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const headPool = new THREE.Mesh(new THREE.PlaneGeometry(7, 13).rotateX(-Math.PI / 2), headMat);
  headPool.position.set(0, 0.1, -8); headPool.renderOrder = 30; auto.root.add(headPool);
  headLight.mat = headMat; headMat.opacity = 0.55 * headLight.night;

  const cam = new ChaseCamera(innerWidth / innerHeight);
  const camBlocked = (x, z, r) => layout.colliders.blocked(x, z, r);
  const input = new Input(document.getElementById('touch'));
  document.getElementById('touch').hidden = !touch;
  const hud = new Hud(map, layout.landmarks);

  // ---- city life: traffic, people, walking, sound (milestone 2)
  const graph = buildRoadGraph(map);
  const dens = map.isFull ? 0.6 : 1; // the full city gets lower density
  const trafficTarget = () => Math.round(settings.traffic * dens), pedTarget = () => Math.round(settings.peds * dens);
  // busy-street zones (photo 01): the street from the spawn to the gateway, and the roundabout by the gateway
  const zones = [];
  { const g = layout.landmarks.find((l) => l.kind === 'golai'), s = layout.spawn;
    if (g) {
      const gx = g.x + Math.cos(g.gateBearing) * (g.r + 4), gz = g.z + Math.sin(g.gateBearing) * (g.r + 4), L = Math.hypot(s.x - gx, s.z - gz);
      for (let t = 0; t <= 1.001; t += 15 / L) zones.push({ x: gx + (s.x - gx) * t, z: gz + (s.z - gz) * t, r: 14, w: 3, slow: 5.5 });
      for (const da of [-0.7, -0.35, 0.35, 0.7]) { const a = g.gateBearing + da; zones.push({ x: g.x + Math.cos(a) * (g.r + 7), z: g.z + Math.sin(a) * (g.r + 7), r: 10, w: 2, slow: 6 }); }
    } }
  const traffic = new TrafficSim(graph, layout.colliders, { max: MAX.traffic, target: trafficTarget(), despawnR: Math.max(300, settings.drawDistance * 0.75), zones });
  const peds = new PedSim(graph, layout.colliders, map, buildHotspots(layout), { max: MAX.peds, target: pedTarget(), zones });
  const crowd = new CrowdRenderer(scene, MAX.traffic, MAX.peds);
  crowd.night = env.nightFactor; env.onPreset.push((night) => { crowd.night = night; });
  const walker = new Walker(layout.colliders);
  const person = buildPlayer(); scene.add(person.root); // always in the scene: on foot, seated, or climbing in / out (player.js)
  const sound = new Sound();
  let mode = 'drive', hornCount = 0, promptT = 0;
  const promptEl = document.getElementById('prompt'), doorBtn = document.getElementById('door-btn');
  const showPrompt = (text, t = 2) => { promptEl.textContent = text; promptEl.hidden = false; promptT = t; };
  input.onDoor = () => {
    if (police.state === 'caught') return;
    if (mode === 'drive') {
      if (Math.abs(phys.forwardSpeed) > 2.5) { showPrompt('Slow down to get out'); return; }
      const lx = -Math.cos(phys.h), lz = Math.sin(phys.h); // left of the auto
      const fx = -Math.sin(phys.h), fz = -Math.cos(phys.h);
      for (const [ox, oz] of [[lx * 1.4, lz * 1.4], [-lx * 1.4, -lz * 1.4], [-fx * 2.4, -fz * 2.4], [fx * 2.4, fz * 2.4]]) {
        const x = phys.x + ox, z = phys.z + oz;
        if (!layout.colliders.blocked(x, z, 0.4)) {
          walker.place(x, z, phys.h); mode = 'foot'; cam.snap();
          phys.vx = phys.vz = 0; doorBtn.textContent = 'get in';
          fares.lose('door', fareCtx()); // a passenger aboard gets out unpaid
          return;
        }
      }
      showPrompt('No room to get out here');
    } else {
      // back into one of your own vehicles, or take the nearest traffic / parked vehicle
      // whichever is nearest: one of your own vehicles, or a traffic / parked one to take
      let mine = null, md = 2.6;
      for (const v of vehicles) for (const c of v.phys.circles([])) { const d = Math.hypot(c.x - walker.x, c.z - walker.z) - c.r; if (d < md) { md = d; mine = v; } }
      if (!takeVehicle(mine ? md : Infinity)) { if (mine) enter(mine); else showPrompt('Walk up to a vehicle to get in'); }
    }
  };
  // H / the horn button: the horn while driving, a punch on foot (Space punches on foot too)
  input.onHorn = () => {
    if (mode !== 'drive') { punch(); return; }
    traffic.honk(phys.x, phys.z, phys.h);
    peds.startle(phys.x, phys.z);
    sound.horn(); hornCount++;
  };
  input.onSpace = () => { if (mode !== 'drive') punch(); };
  const hornBtn = document.querySelector('#touch [data-ctl=horn]');
  // ---- on foot: punch (slapstick: a ढिश्यूम! pop, the person topples, gets up and runs off) and greetings
  // TODO: Marathi lines pending owner review
  const PUNCHED_LINES = ['अरे! काय करतोस?', 'आई गं! हे काय रे?', 'Arre bhau, kya kiya yeh?', 'थांब, आता बघतोच तुला!', 'Oye! Dimaag theek hai?', 'पळा रे, वेडा आहे हा!'];
  // TODO: Marathi lines pending owner review
  const GREET_LINES = ['नमस्कार!', 'काय म्हणता?', 'Kay chalu aahe?', 'राम राम भाऊ!', 'Sab badhiya?', 'चहा घेणार का?'];
  const POPS = ['ढिश्यूम!', 'ढिशूम!', 'धडाम!'];
  const popEl = document.getElementById('pop');
  let punchCd = 0, pendingHit = null, pop = null, punchCount = 0, greetT = 0, greetFor = null;
  const punchLog = []; // ?debug: what each punch did
  function say(ped, text, t = 2.6) { bubble = { ped, t, text }; }
  function punch() {
    if (police.state === 'caught' || punchCd > 0 || !person.punch()) return;
    punchCd = 0.5; punchCount++; sound.whoosh();
    const target = peds.punchTarget(walker.x, walker.z, walker.h, 1.4, 55 * Math.PI / 180);
    if (target) pendingHit = { p: target, t: 0.13 }; // lands at the strike of the jab
    punchLog.push({ n: punchCount, hit: !!target, i: target ? target.i : -1 }); if (punchLog.length > 20) punchLog.shift();
  }
  function landHit(p) {
    if (!punchable(p) || Math.hypot(p.x - walker.x, p.z - walker.z) > 2) return; // stepped / ran out of reach meanwhile
    const cx = (p.x + walker.x) / 2, cz = (p.z + walker.z) / 2;
    peds.hit(p, walker.x, walker.z);
    sound.thump();
    pop = { x: cx, z: cz, t: 0.9, text: POPS[punchCount % POPS.length] };
    popEl.textContent = pop.text;
    say(p, PUNCHED_LINES[(punchCount + p.i) % PUNCHED_LINES.length], 2.4);
    peds.scare(p.x, p.z, 8, p);
    // only a havaldar who sees it counts (no warning for a punch)
    const witnesses = !!police.report('punched someone', 0.5, walker.x, walker.z, { instant: true });
    const L = punchLog[punchLog.length - 1]; if (L) { L.landed = true; L.witnesses = witnesses; }
  }
  // per frame, on foot
  function footUpdate(dt) {
    punchCd = Math.max(0, punchCd - dt);
    if (pendingHit) { pendingHit.t -= dt; if (pendingHit.t <= 0) { const p = pendingHit.p; pendingHit = null; if (mode !== 'drive') landHit(p); } }
    // greeting: stand still ~1 s near and facing a calm person -> he turns and says hello
    const g = mode !== 'drive' && walker.speed < 0.15 && !person.jabbing ? peds.greetTarget(walker.x, walker.z, walker.h, 1.6) : null;
    if (g && g === greetFor) greetT += dt; else { greetFor = g; greetT = 0; }
    if (g && greetT >= 1 && !bubble) { peds.greet(g, walker.x, walker.z); say(g, GREET_LINES[(g.i + Math.floor(peds.time)) % GREET_LINES.length], 2.2); greetFor = null; greetT = 0; }
  }
  const qChip = document.getElementById('quality-chip'), mChip = document.getElementById('mute-chip');
  setLabel(qChip, 'Quality: ' + settings.label);
  qChip.addEventListener('click', () => settings.cycle());
  const syncMute = () => { setLabel(mChip, sound.muted ? 'Sound off' : 'Sound on'); setIcon(mChip, sound.muted ? 'i-mute' : 'i-sound'); };
  syncMute();
  mChip.addEventListener('click', () => { sound.setMuted(!sound.muted); syncMute(); });
  // Radio: nothing loads from YouTube until this chip is tapped
  const radio = new Radio({ onPlayingChange: (on) => { sound.duck = on ? 0.4 : 1; } });
  const rChip = document.getElementById('radio-chip');
  rChip.addEventListener('click', () => { radio.toggle(); rChip.blur(); }); // blur: Space must not re-toggle it
  radio.startDefault(); // radio on by default: panel stays hidden, Latur FM plays on the first gesture
  // menu / settings sheet: pauses the game while open
  let paused = false;
  const menu = new Menu({ settings, sound, env,
    onPause: (p) => { paused = p; sound.setPaused(p); },
    onRadio: () => { if (document.getElementById('radio').hidden) radio.toggle(); },
    onSound: syncMute });
  const FOOT_CAM = { back: 3.6, height: 1.9, ahead: 2.0, lookY: 1.5, foot: true };
  const VEH_CAM = { bike: { back: 4.6, height: 2.3, ahead: 3, lookY: 1.1 }, car: { back: 6.8, height: 3.0, ahead: 4, lookY: 1.2 },
    tractor: { back: 7.2, height: 3.5, ahead: 3.5, lookY: 1.6 }, bus: { back: 13.5, height: 5.8, ahead: 5, lookY: 2.3 } };
  VEH_CAM.bike2 = VEH_CAM.bike;

  // ---- vehicles the player owns / has taken (the first auto stays where you leave it)
  const vehicles = [{ type: 'auto', phys, model: auto, own: true }];
  let veh = vehicles[0];
  const geoCache = {}, barMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const TINTS = { car: [0xf2f2f2, 0xc9ccd1, 0x9a1f24, 0x1f4e8c, 0x2a2a2a], bike: [0x1f4e8c, 0xc0262d, 0x2a2a2a, 0xe8e8e8], tractor: [0xc0262d, 0x2d5fa8] };
  TINTS.bike2 = TINTS.bike;
  function makeVehicle(type, x, z, h, tint = 0) {
    const geo = geoCache[type] || (geoCache[type] = PLAYER_VEHICLE_GEOMETRY[type]()); // no baked rider: the player's own figure drives it
    const pal = TINTS[type];
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, color: pal ? pal[Math.floor(tint * pal.length) % pal.length] : 0xffffff });
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.renderOrder = 20; scene.add(mesh);
    const p = new VehiclePhysics(layout.colliders, roadQuery, type); p.place(x, z, h);
    const lean = type === 'bike' || type === 'bike2';
    const b = barOf(type), bar = b && new THREE.Mesh(b.geo, barMat);
    if (bar) { bar.position.set(...b.at); bar.renderOrder = 20; mesh.add(bar); } // handlebar: turns with the steering
    let roll = 0; // bike lean into turns, smoothed like the rickshaw's
    const model = { root: mesh, frame: mesh, update(dt, q) {
      let want = lean ? Math.max(-0.35, Math.min(0.35, q.yawRate * Math.abs(q.forwardSpeed) * 0.035)) : 0; // into the turn (+z rolls to the left; yawRate > 0 turns left)
      // a bike at rest tips a little: towards the rider's foot on the road, or onto its side stand when left
      if (lean) want += (veh === v && mode === 'drive' ? 0.09 : -0.07) * (1 - Math.min(1, Math.abs(q.forwardSpeed) / 1.5));
      roll += (want - roll) * Math.min(1, dt * 6);
      mesh.position.set(q.x, 0, q.z); mesh.rotation.set(0, q.h, roll);
      if (bar) bar.rotation.y = q.steer;
    } };
    const v = { type, phys: p, model, own: false };
    model.update(0, p);
    vehicles.push(v);
    if (vehicles.length > 6) { const old = vehicles.find((q) => !q.own && q !== veh && q !== v); if (old) { scene.remove(old.model.root); old.model.root.material.dispose(); vehicles.splice(vehicles.indexOf(old), 1); } }
    return v;
  }
  function enter(v) {
    veh = v; phys = v.phys; auto = v.model; mode = 'drive'; cam.snap(); doorBtn.textContent = 'get out';
  }
  // driver shouts and waves (fictional, mild lines)
  const LINES = ['अरे! माझी गाडी!', 'थांब रे भाऊ!', 'अरे देवा, आता काय करू?', 'Arre bhau, ek minute ruk na!', 'Kya kar raha hai yaar!', 'Oye, meri gaadi wapas de!'];
  const bubbleEl = document.getElementById('bubble');
  let bubble = null; // {ped, t, text}
  function takeVehicle(ownDist = Infinity) {
    const W = walker; let best = null, bd = Math.min(3.6, ownDist);
    for (const a of traffic.agents) {
      if (!a.active) continue;
      const d = Math.min(...traffic.circlesOf(a, []).map((c) => Math.hypot(c.x - W.x, c.z - W.z) - c.r));
      if (d < bd) { bd = d; best = { kind: 'agent', a }; }
    }
    const C = layout.clutter;
    if (C) for (const [kind, list] of [['bike', C.bikes], ['auto', C.autos]]) list.forEach((b, i) => {
      if (b.taken) return; const d = Math.hypot(b.x - W.x, b.z - W.z) - 0.8;
      if (d < bd) { bd = d; best = { kind: 'parked', type: kind, b, i }; }
    });
    if (!best) return false;
    if (best.kind === 'agent') {
      const a = best.a; a.active = false;
      const v = makeVehicle(a.type, a.x, a.z, a.yaw, a.tint);
      const rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
      const dx = a.x + rx * (a.T.half + 0.9), dz = a.z + rz * (a.T.half + 0.9);
      const ped = peds.spawnDriver(layout.colliders.blocked(dx, dz, 0.4) ? a.x - rx * (a.T.half + 0.9) : dx, layout.colliders.blocked(dx, dz, 0.4) ? a.z - rz * (a.T.half + 0.9) : dz, a.yaw);
      bubble = { ped, t: 3.2, text: LINES[Math.floor(Math.random() * LINES.length)] };
      police.report('took a vehicle', 0.4, W.x, W.z, { instant: true });
      takes.push(a.type); enter(v);
    } else {
      const { b, i, type } = best; b.taken = true;
      if (b.cid !== undefined) layout.colliders.disable(b.cid);
      street.hideParked(type, i);
      const v = makeVehicle(type === 'bike' ? 'bike' : 'auto', b.x, b.z, b.yaw, b.tint || 0);
      police.report('took a parked vehicle', 0.25, W.x, W.z, { instant: true });
      takes.push('parked-' + type); enter(v);
    }
    return true;
  }
  const takes = [];

  // ---- traffic police
  const PATROLS = { low: 3, medium: 4, high: 5 };
  const police = new PoliceSim(graph, layout.colliders, { patrols: PATROLS[settings.level] });
  settings.onChange((st) => police.setPatrols(PATROLS[st.level]));
  const heatEl = document.getElementById('heat'), capEls = [...heatEl.querySelectorAll('.cap')];
  const susEl = document.getElementById('heat-sus'), alertEl = document.getElementById('police-alert');
  const challanEl = document.getElementById('challan');
  let challanT = 0, lastHeatQ = 0, wrongT = 0, hootT = 0;
  const CHALLAN_LINES = ['हवालदार: नियम पाळा, भाऊ!', 'हवालदार: हळू चालवा!', 'हवालदार: पुन्हा नको हं!'];
  const CHALLAN_SUB = ['Next time dheere chalao, boss!', 'Signal dekho, phir chalo!', 'Chalo, ab ghar jao!'];
  police.onCaught = (fine) => {
    challanEl.hidden = false; challanT = 4.5;
    document.getElementById('challan-wallet').textContent = fares.challan(fine, fareCtx()); // paid from the wallet; a passenger gets out
    document.getElementById('challan-amt').textContent = 'चलान ₹' + fine;
    const k = police.challans % CHALLAN_LINES.length;
    document.getElementById('challan-line').textContent = CHALLAN_LINES[k];
    document.getElementById('challan-sub').textContent = CHALLAN_SUB[k];
    sound.whistle();
  };
  police.onWhistle = () => sound.whistle();

  // ---- fares: passengers, the wallet and the target (fares.js, fare-hud.js)
  let lsStore = null; try { lsStore = window.localStorage; } catch { /* storage blocked */ }
  const fares = new FareLoop({ scene, map, layout, graph, peds, sound, storage: lsStore, vehOf: () => veh,
    say: (anchor, text, t) => say(anchor, text, t), prompt: (text, t) => { if (text) showPrompt(text, t); else promptT = 0; },
    pop: (x, z, text, dur) => { pop = { x, z, t: dur, dur, text }; popEl.textContent = text; } });
  // what the fares loop needs to put a passenger down safely: the vehicle, the walker, every vehicle circle
  // circles are only needed when a passenger actually gets out, so build them lazily (no per-frame alloc)
  const fareCircles = () => { const c = []; for (const v of vehicles) v.phys.circles(c); return traffic.obstaclesNear(phys.x, phys.z, 20, c).concat(police.obstacles([])); };
  const fareCtx = () => ({ phys, walker: mode === 'drive' ? null : walker, circles: fareCircles });
  police.onEscape = () => showPrompt('They gave up. Phew!', 2.5);

  let topDown = params.get('view') === 'top';
  let camOverride = null;
  input.onReset = () => {
    const p = nearestRoadPoint(map, layout.colliders, phys.x, phys.z, phys.h);
    if (p) { phys.place(p.x, p.z, p.heading); cam.snap(); }
  };
  if (DEBUG) {
    input.onToggleView = () => { topDown = !topDown; };
    // L cycles the lighting presets (day -> dusk -> night) in ?debug
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyL' && !e.repeat) { const n = ['day', 'dusk', 'night']; env.apply(n[(n.indexOf(env.preset) + 1) % 3]); } });
  }
  settings.onChange((s) => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, s.pixelRatio));
    world.setViewDistance(s.drawDistance); world.setDetail(DETAIL[s.level]); env.setDrawDistance(s.drawDistance); env.setShadows(s.shadow);
    traffic.setDensity(trafficTarget(), Math.max(300, s.drawDistance * 0.75)); peds.setDensity(pedTarget());
    setLabel(qChip, 'Quality: ' + s.label);
  });

  function resize() {
    renderer.setSize(innerWidth, innerHeight, true);
    cam.resize(innerWidth / innerHeight);
    hud.resize();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  if (window.visualViewport) visualViewport.addEventListener('resize', resize);
  resize();

  let last = performance.now();
  let acc = 0;
  const STEP = 1 / 120;
  // ---- render pose: physics runs in fixed 1/120 s steps, so the frame draws a blend of the
  // last two steps (alpha = acc / STEP) and motion stays even whatever the frame time.
  // Only the vehicle model, the person and the camera read it; it is never written back.
  const snapV = (p, o) => { o.x = p.x; o.z = p.z; o.h = p.h; o.steer = p.steer; o.yawRate = p.yawRate; o.forwardSpeed = p.forwardSpeed; o.bump = p.bump; return o; };
  const snapW = (w, o) => { o.x = w.x; o.z = w.z; o.h = w.h; o.phase = w.phase; o.speed = w.speed; o.forwardSpeed = w.forwardSpeed; return o; };
  const blend = (a, b, t, o) => { for (const k in b) o[k] = k === 'h' ? a.h + Math.atan2(Math.sin(b.h - a.h), Math.cos(b.h - a.h)) * t : a[k] + (b[k] - a[k]) * t; return o; };
  const RP = { pv: {}, cv: {}, v: {}, pw: {}, cw: {}, w: {}, key: '' };
  // reused each frame so the hot loop allocates no arrays/vectors (less GC jank)
  const _proj = new THREE.Vector3();
  const autoCircles = [];
  const pInfoFoot = [];
  const walkCircle = { x: 0, z: 0, r: 0.4 };
  const sepList = [];
  const parked = { throttle: 0, brake: 1, steer: 0, handbrake: true };
  const golaiLM = layout.landmarks.find((l) => l.kind === 'golai');
  let frames = 0, fpsT = 0, fps = 0;
  let manual = null; // ?debug: frames driven by a test with synthetic timestamps (__latur.tick)
  function frame(now, synthetic = false) {
    if (!synthetic) requestAnimationFrame(frame); // schedule first: an error in one frame must not stop the game (it is still reported)
    if (manual && !synthetic) return;
    if (paused && !synthetic) { last = now; return; } // menu open: the world stands still
    if (PROF) PROF.start();
    let dt = Math.min(0.1, (now - last) / 1000); // clamp long frames
    last = now;
    acc += dt;
    const inp = input.read();
    const driving = mode === 'drive';
    const player = driving ? phys : walker;
    // traffic and people move once per frame
    autoCircles.length = 0;
    for (const v of vehicles) v.phys.circles(autoCircles);
    let pInfoCircles = autoCircles;
    if (!driving) { walkCircle.x = walker.x; walkCircle.z = walker.z; pInfoFoot.length = 0; for (const c of autoCircles) pInfoFoot.push(c); pInfoFoot.push(walkCircle); pInfoCircles = pInfoFoot; }
    const pInfo = { x: player.x, z: player.z, h: player.h, speed: player.forwardSpeed, driving, circles: pInfoCircles };
    traffic.update(dt, pInfo, peds.peds);
    if (PROF) PROF.mark('traffic');
    peds.update(dt, pInfo);
    if (PROF) PROF.mark('peds');
    { const dyn = phys.dynamic; dyn.length = 0; traffic.obstaclesNear(phys.x, phys.z, 14, dyn); peds.obstaclesNear(phys.x, phys.z, 6, dyn); }
    if (!driving) { const wd = walker.dynamic; wd.length = 0; traffic.obstaclesNear(walker.x, walker.z, 10, wd); for (const c of autoCircles) wd.push(c); }
    let n = 0;
    // a teleport (place(), back to road), another vehicle or getting in / out: no blend from the old spot
    const rkey = `${vehicles.indexOf(veh)}|${phys.placed}|${mode}|${walker.placed}`;
    if (rkey !== RP.key) { RP.key = rkey; snapV(phys, RP.pv); snapW(walker, RP.pw); hud.setVehicle(driving ? veh.type : 'foot', phys.T.maxSpeed); }
    while (acc >= STEP && n < 24) {
      snapV(phys, RP.pv); if (!driving) snapW(walker, RP.pw);
      phys.step(STEP, driving ? inp : parked);
      if (!driving) walker.step(STEP, inp);
      acc -= STEP; n++;
    }
    if (n === 24) acc = 0;
    const alpha = Math.min(1, acc / STEP);
    snapV(phys, RP.cv); snapW(walker, RP.cw);
    if (Math.hypot(RP.cv.x - RP.pv.x, RP.cv.z - RP.pv.z) > 4) snapV(phys, RP.pv); // moved by something else (test hooks)
    if (Math.hypot(RP.cw.x - RP.pw.x, RP.cw.z - RP.pw.z) > 2) snapW(walker, RP.pw);
    const poseV = blend(RP.pv, RP.cv, alpha, RP.v), poseW = blend(RP.pw, RP.cw, alpha, RP.w);
    if (PROF) PROF.mark('physics');
    // final guarantee: nobody is ever inside a vehicle
    // ---- traffic police: offences raise the heat, then the chase
    const caught = police.state === 'caught';
    // bumps are counted per vehicle (each has its own phys.hits): new ones since the last frame, while driving
    const hitsNow = phys.hits || 0, newHits = driving ? Math.max(0, hitsNow - (phys.hitsSeen || 0)) : 0;
    if (driving && !caught && hitsNow > (phys.hitsSeen || 0)) police.report('bumped a vehicle', 0.25, phys.x, phys.z);
    phys.hitsSeen = hitsNow;
    if (driving && !caught) {
      const sp = Math.abs(phys.forwardSpeed);
      const r = roadAt(map, phys.x, phys.z, 25);
      const dG = golaiLM ? Math.hypot(phys.x - golaiLM.x, phys.z - golaiLM.z) : 1e9;
      if (r && r.onRoad && !r.road.oneway && sp > 3) {
        const g = map.roadGrid, sdx = g.bx[r.seg] - g.ax[r.seg], sdz = g.bz[r.seg] - g.az[r.seg], sl = Math.hypot(sdx, sdz) || 1;
        const fx = -Math.sin(phys.h), fz = -Math.cos(phys.h), sg = Math.sign(fx * sdx + fz * sdz) || 1;
        const tdx = sdx / sl * sg, tdz = sdz / sl * sg; // travel direction along the road
        const ox = phys.x - r.x, oz = phys.z - r.z, rightOff = ox * -tdz + oz * tdx; // right(d) = (-dz, dx)
        if (rightOff > 1.0) { wrongT += dt; if (wrongT > 1) police.report('driving on the wrong side', 0.15 * dt, phys.x, phys.z); } else wrongT = 0;
      } else wrongT = 0;
      // rash driving: only when a havaldar close by sees it (no fixed speed zones)
      if (sp > 12.5) police.report('rash driving', 0.2 * dt, phys.x, phys.z, { maxD: 25 });
      if ((!r || !r.onRoad) && sp > 2 && dG < 300) police.report('driving on the footpath', 0.15 * dt, phys.x, phys.z);
    }
    footUpdate(dt);
    const hl = driving ? 'horn' : 'punch'; if (hornBtn && hornBtn.textContent !== hl) { hornBtn.textContent = hl; hornBtn.setAttribute('aria-label', driving ? 'Horn' : 'Punch'); }
    const pPolice = { x: player.x, z: player.z, h: player.h, speed: Math.abs(player.forwardSpeed), circles: autoCircles };
    police.night = nightUniform.value;
    police.update(dt, pPolice, peds.peds);
    if (PROF) PROF.mark('police');
    if (police.units.some((u) => u.active && u.type === 'jeep' && u.mode === 'chase')) { hootT -= dt; if (hootT <= 0) { hootT = 2.5; sound.hooter(); } }
    if (caught && driving) { phys.vx *= 0.9; phys.vz *= 0.9; } // pulled over
    // fares: hailing, pickup, drop (before the separation pass, so nobody who gets out is ever overlapped)
    { const fc = fareCtx(); fc.driving = driving; fc.veh = veh; fc.caught = police.state === 'caught'; fc.hits = newHits; fares.update(dt, fc); }
    if (PROF) PROF.mark('fares');
    // final guarantee: nobody is ever inside a vehicle (yours, traffic, police)
    sepList.length = 0;
    for (const c of autoCircles) sepList.push(c);
    traffic.obstaclesNear(player.x, player.z, 260, sepList);
    police.obstacles(sepList);
    peds.separate(sepList);
    if (PROF) PROF.mark('separate');
    auto.update(dt, poseV);
    person.update(dt, { seated: driving, w: poseW, v: poseV, veh }); // reads the render poses only
    cam.update(dt, driving ? poseV : poseW, camBlocked, driving ? VEH_CAM[veh.type] || null : FOOT_CAM);
    // HUD: heat meter, speech bubble, challan card
    const hq = Math.round(police.heat * 2);
    capEls.forEach((el, i) => { el.classList.toggle('full', police.heat >= i + 1); el.classList.toggle('half', police.heat > i + 0.25 && police.heat < i + 1); });
    heatEl.classList.toggle('on', police.heat > 0.01 || police.sus > 0.01);
    heatEl.classList.toggle('seen', police.watched);
    susEl.style.width = `${Math.round(police.sus * 100)}%`;
    { // "!" over the havaldar who just spotted you
      const u = police.units.find((q) => q.active && q.alertT > 0) || (police.sus > 0.05 && police.susBy && police.susBy.active ? police.susBy : null);
      const v = u ? new THREE.Vector3(u.x, 2.6, u.z).project(cam.cam) : null;
      if (!v || v.z > 1 || topDown) alertEl.hidden = true;
      else { alertEl.hidden = false; alertEl.classList.toggle('full', u.alertT > 0); alertEl.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; alertEl.style.top = ((1 - v.y) / 2 * innerHeight) + 'px'; }
    }
    if (hq > lastHeatQ) { heatEl.classList.remove('pulse'); void heatEl.offsetWidth; heatEl.classList.add('pulse'); }
    lastHeatQ = hq;
    if (challanT > 0) { challanT -= dt; if (challanT <= 0) challanEl.hidden = true; }
    if (bubble) {
      bubble.t -= dt;
      const v = _proj.set(bubble.ped.x, 2.3, bubble.ped.z).project(cam.cam);
      if (bubble.t <= 0 || v.z > 1) { bubbleEl.hidden = true; if (bubble.t <= 0) bubble = null; }
      else { bubbleEl.textContent = bubble.text; bubbleEl.hidden = false; bubbleEl.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; bubbleEl.style.top = ((1 - v.y) / 2 * innerHeight) + 'px'; }
    }
    if (pop) {
      pop.t -= dt;
      const v = _proj.set(pop.x, 1.85, pop.z).project(cam.cam); // at head height, clear of the player's back (the speech bubble sits higher)
      if (pop.t <= 0 || v.z > 1) { popEl.hidden = true; if (pop.t <= 0) pop = null; }
      else { // pops in over ~0.2 s, overshoots, then drifts up and fades out by 0.9 s (game clock; a fare pop runs slower over its dur)
        const a = 0.9 * (1 - pop.t / (pop.dur || 0.9)), sc = a < 0.2 ? 0.4 + 0.75 * (a / 0.2) : a < 0.4 ? 1.15 - 0.15 * ((a - 0.2) / 0.2) : 1;
        popEl.hidden = false; popEl.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; popEl.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
        popEl.style.opacity = String(Math.min(1, a / 0.12) * (a > 0.55 ? Math.max(0, 1 - (a - 0.55) / 0.35) : 1));
        popEl.style.transform = `translate(-50%, ${-50 - a * 20}%) scale(${sc.toFixed(3)}) rotate(${(-12 + Math.min(1, a / 0.3) * 8).toFixed(1)}deg)`;
      }
    }
    sound.update(driving ? phys.forwardSpeed : 0, driving ? inp.throttle : 0, driving);
    if (promptT > 0) { promptT -= dt; if (promptT <= 0) promptEl.hidden = true; }
    else if (!driving && Math.hypot(walker.x - phys.x, walker.z - phys.z) < 3.2) { promptEl.textContent = touch ? 'Tap "get in"' : 'Press E to get in'; promptEl.hidden = false; }
    else promptEl.hidden = true;
    if (camOverride) { // ?debug photo viewpoints
      cam.cam.position.set(camOverride.x, camOverride.y, camOverride.z);
      cam.cam.fov = camOverride.fov; cam.cam.updateProjectionMatrix();
      cam.cam.lookAt(camOverride.lx, camOverride.ly, camOverride.lz);
    }
    const viewX = camOverride ? camOverride.x : player.x, viewZ = camOverride ? camOverride.z : player.z;
    if (topDown) {
      world.update(cam.topView.x, cam.topView.z, true);
      lms.update(phys.x, phys.z, innerWidth / innerHeight, true, cam.topView.halfH);
    } else {
      world.update(viewX, viewZ);
      lms.update(viewX, viewZ, innerWidth / innerHeight);
    }
    crowd.update(traffic, peds, viewX, viewZ, topDown ? 0 : settings.drawDistance);
    crowd.updatePolice(police);
    if (PROF) PROF.mark('crowd');
    const fareMarks = fares.render(dt, phys, topDown ? cam.top : cam.cam);
    hud.update(dt, player, fareMarks);
    if (PROF) PROF.mark('hud');
    scene.fog = topDown ? null : fog;
    env.update(topDown ? cam.top : cam.cam, viewX, viewZ);
    if (!manual || manual.render) renderer.render(scene, topDown ? cam.top : cam.cam);
    if (PROF) PROF.mark('render');
    frames++; fpsT += dt; if (fpsT > 1) { fps = frames / fpsT; frames = 0; fpsT = 0; }
  }
  if (topDown) cam.setTop(0, 0, 600);
  requestAnimationFrame(frame);

  setLoad(1, 'Ready'); clearInterval(tipTimer);
  const loading = document.getElementById('loading');
  loading.classList.add('gone');
  setTimeout(() => loading.remove(), 800);

  if (DEBUG) {
    // Test hooks for tools/verify.mjs (only with ?debug).
    window.__latur = {
      map, layout, world, renderer, scene, cam, THREE, input, menu, hud, get paused() { return paused; },
      get phys() { return phys; }, get veh() { return veh; }, player: person, radio, vehicles, police, takes, get bubble() { return bubble; },
      get challanShown() { return !challanEl.hidden; },
      // put a stopped traffic vehicle of a given type on the road next to (x, z)
      spawnAgentAt(type, x, z) {
        const a = traffic.agents.find((q) => !q.active) || traffic.agents[0];
        let best = null, bd = 1e9;
        // exact nearest point on a road edge (not the nearest vertex)
        for (const e of graph.edges) { if (!e.major && type === 'bus') continue; for (let k = 0; k + 3 < e.pts.length; k += 2) { const ax = e.pts[k], az = e.pts[k + 1], bx = e.pts[k + 2], bz = e.pts[k + 3], L2 = (bx - ax) ** 2 + (bz - az) ** 2; let t = L2 ? ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / L2 : 0; t = Math.max(0, Math.min(1, t)); const d = Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z); if (d < bd) { bd = d; best = { e, s: e.cum[k / 2] + t * Math.sqrt(L2) }; } } }
        const e = best.e, s = Math.min(e.len - 1, Math.max(1, best.s));
        Object.assign(a, { active: true, dead: false, type, T: VTYPES[type], edge: e.i, dir: 1, s, lat: 1.2, latT: 1.2, v: 0, vmax: 0.001, next: null, waitT: 1e6, stuckT: 0, ghostT: 0, pullT: 0, tint: 0.3, phase: 0, yaw: 0, x, z, lastMove: traffic.time });
        const p = edgePose(e, s, 1, a.lat); a.x = p.x; a.z = p.z; a.yaw = Math.atan2(-p.dx, -p.dz);
        return { x: a.x, z: a.z, yaw: a.yaw };
      },
      get fps() { return fps; },
      get model() { return auto; },
      // drive the frame loop by hand: tick(ms) runs one frame ms after the previous one
      manualFrames(on, render = false) { manual = on ? { render } : null; if (!on) last = performance.now(); },
      tick(ms) { frame(last + ms, true); },
      stats: { ...world.stats, colliders: layout.colliders.count, drawCalls: () => renderer.info.render.calls },
      setTopDown(on, x = 0, z = 0, halfH = 600) { topDown = on; if (on) cam.setTop(x, z, halfH); },
      // render now and read back the centre region to check the canvas is not blank
      pixelStats() {
        scene.fog = topDown ? null : fog;
        renderer.render(scene, topDown ? cam.top : cam.cam);
        const gl = renderer.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const seen = new Set(); let sum = 0;
        for (let i = 0; i < px.length; i += 4 * 97) { seen.add((px[i] >> 3) << 10 | (px[i + 1] >> 3) << 5 | (px[i + 2] >> 3)); sum += px[i] + px[i + 1] + px[i + 2]; }
        return { w, h, distinctColours: seen.size, meanBrightness: sum / (px.length / (4 * 97)) / 3 };
      },
      // world point -> screen pixel for the active camera
      project(x, z, y = 0) {
        const c = topDown ? cam.top : cam.cam; c.updateMatrixWorld();
        const v = new THREE.Vector3(x, y, z).project(c);
        return { sx: (v.x + 1) / 2 * innerWidth, sy: (1 - v.y) / 2 * innerHeight };
      },
      landmark(name) { return layout.landmarks.find((l) => l.name === name); },
      env, settings, lms, traffic, peds, walker, graph, sound, roadAt: (x, z) => roadAt(map, x, z, 30),
      get mode() { return mode; }, get hornCount() { return hornCount; }, get punchCount() { return punchCount; }, punchLog, get pop() { return pop; },
      PUNCHED_LINES, GREET_LINES, fares: fares.debugHooks(),
      // one person standing (x, z), facing yaw; returns the ped (punch / greeting tests)
      placePed(x, z, yaw = 0) {
        const p = peds.peds.find((q) => !q.active) || peds.peds[0];
        Object.assign(p, { active: true, kind: 'stand', x, z, yaw, speed: 0, hop: 0, dodgeT: 0, startleT: 0, phase: 0, look: yaw, shirt: 0.31, legs: 0.42, skin: 0.5, tall: 1, edge: -1, resumeT: 0 }, REACT0);
        return p;
      },
      // fill the traffic / people pools around the current camera (photo compares)
      populate() {
        const c = camOverride || { x: phys.x, z: phys.z };
        const info = { x: c.x, z: c.z, h: 0, speed: 0, driving: false, circles: phys.circles([]) };
        traffic.setDensity(MAX.traffic, traffic.despawnR); peds.setDensity(MAX.peds);
        for (const a of traffic.agents) if (a.active && Math.hypot(a.x - c.x, a.z - c.z) > 140) a.active = false;
        for (const p of peds.peds) if (p.active && Math.hypot(p.x - c.x, p.z - c.z) > 110) p.active = false;
        for (let i = 0; i < 600 && traffic.activeCount < MAX.traffic; i++) traffic._spawn(info, 18);
        for (let i = 0; i < 900 && peds.activeCount < MAX.peds; i++) peds._spawn(info, 4);
        return { traffic: traffic.activeCount, peds: peds.activeCount };
      },
      // a group of people standing in front of the auto (for the "never run over" test)
      spawnCrowd(n = 10, dist = 9) {
        const fx = -Math.sin(phys.h), fz = -Math.cos(phys.h), rx = Math.cos(phys.h), rz = -Math.sin(phys.h);
        let k = 0;
        for (const p of peds.peds) {
          if (k >= n) break;
          const x = phys.x + fx * (dist + (k % 3) * 1.1) + rx * ((Math.floor(k / 3) - 1) * 1.0), z = phys.z + fz * (dist + (k % 3) * 1.1) + rz * ((Math.floor(k / 3) - 1) * 1.0);
          if (layout.colliders.blocked(x, z, 0.4)) continue;
          Object.assign(p, { active: true, kind: 'stand', x, z, yaw: 0, speed: 0, hop: 0, dodgeT: 0, startleT: 0, phase: 0, look: 0, shirt: Math.random(), legs: Math.random(), skin: Math.random(), tall: 1, edge: -1, resumeT: 0 }, REACT0);
          k++;
        }
        peds.minClearance = Infinity; peds.pushes = 0;
        return k;
      },
      setLighting(name) { env.apply(name); return env.preset; },
      setCamera(x, y, z, lx, ly, lz, fov = 55) { camOverride = { x, y, z, lx, ly, lz, fov }; document.body.classList.add('photo'); lms.setLabels(false); },
      setQuality(level) { settings.apply(level, false); return settings.level; },
      renderStats() { renderer.render(scene, camOverride || !topDown ? cam.cam : cam.top); const i = renderer.info.render; return { calls: i.calls, triangles: i.triangles, preset: env.preset, quality: settings.level, shadows: renderer.shadowMap.enabled }; },
      // Camera at roughly the viewpoint of reference photo n (1-4). Uses the
      // data: the bearing from the Golai centre to the temple node, and points
      // on the approach roads. Returns the chosen camera for logging.
      photoView(n) {
        if (!n) { camOverride = null; document.body.classList.remove('photo'); lms.setLabels(true); return null; }
        lms.setLabels(false);
        const g = layout.landmarks.find((l) => l.kind === 'golai'), t = layout.landmarks.find((l) => l.kind === 'shrine');
        const tb = g.gateBearing ?? Math.atan2(t.z - g.z, t.x - g.x);
        if (n === 6 || n === 7) {
          // 06: elevated, from a rooftop across the roundabout, opposite the gateway.
          // 07: drone, high above the south-east looking down at the ring.
          const a = n === 6 ? tb + Math.PI + 0.25 : 45 * Math.PI / 180;
          const d = n === 6 ? g.r + 26 : 150, y = n === 6 ? 15 : 105;
          camOverride = { x: g.x + Math.cos(a) * d, y, z: g.z + Math.sin(a) * d, lx: g.x + Math.cos(a) * (n === 6 ? 4 : -12), ly: n === 6 ? 8 : 0, lz: g.z + Math.sin(a) * (n === 6 ? 4 : -12), fov: n === 6 ? 44 : 52 };
          phys.place(g.x + Math.cos(tb) * (g.r + 70), g.z + Math.sin(tb) * (g.r + 70), 0);
          document.body.classList.add('photo');
          return { ...camOverride, road: n === 6 ? 'rooftop across the roundabout' : 'drone above the south-east', distToWall: d - g.r };
        }
        const spec = { 1: { off: 0, along: 46, y: 1.6, fov: 50, ly: 8 }, 2: { off: 0, along: 40, y: 1.5, fov: 46, ly: 14 },
          3: { off: 0.75, along: 22, y: 0.45, fov: 46, ly: 6 }, 4: { off: 0, along: 30, y: 1.5, fov: 60, ly: 9 } }[n];
        // sight samples = points on approach roads (layout.sight); pick by bearing then distance
        let best = null;
        for (const p of layout.sight) {
          if (n !== 3 && !['primary', 'secondary', 'tertiary', 'trunk'].includes(map.roads[p.road].cls)) continue;
          const b = Math.atan2(p.z - g.z, p.x - g.x);
          const db = Math.abs(Math.atan2(Math.sin(b - tb - spec.off), Math.cos(b - tb - spec.off)));
          const score = db * 60 + Math.abs(p.along - spec.along) * 0.5;
          if (!best || score < best.score) best = { ...p, score };
        }
        const gx = g.x + Math.cos(tb) * g.r, gz = g.z + Math.sin(tb) * g.r; // gateway point on the wall
        camOverride = { x: best.x, y: spec.y, z: best.z, lx: n === 3 ? g.x + Math.cos(tb) * g.r * 0.4 : gx, ly: spec.ly, lz: n === 3 ? g.z + Math.sin(tb) * g.r * 0.4 : gz, fov: spec.fov };
        phys.place(best.x - best.dirx * 6, best.z - best.dirz * 6, Math.atan2(-best.dirx, -best.dirz)); // park the auto behind the camera
        document.body.classList.add('photo');
        return { ...camOverride, road: map.roads[best.road].name, distToWall: Math.hypot(best.x - gx, best.z - gz) };
      },
    };
  }
}

start().catch((err) => {
  console.error(err);
  loadMsg.textContent = 'Could not start: ' + (err && err.message ? err.message : String(err));
  loadMsg.classList.add('error'); clearInterval(tipTimer);
  // offer a lighter retry unless we are already on Low
  if (params.get('quality') !== 'low') {
    const retry = document.getElementById('load-retry'); retry.hidden = false;
    retry.addEventListener('click', () => { const q = new URLSearchParams(location.search); q.set('quality', 'low'); location.search = q.toString(); });
  }
});
