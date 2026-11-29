// Headless browser verification of the game using the locally installed
// Google Chrome (puppeteer-core, no browser download).
// Usage (from tools/):  node verify.mjs
// Starts `python3 -m http.server` on the PROJECT ROOT (so the game is tested
// from the /game/ sub-path), runs the checks, writes screenshots/, stops the server.
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { fareFor } from '../game/js/fares.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shots = join(root, 'screenshots');
mkdirSync(join(shots, 'golai'), { recursive: true }); // some checks save into golai/ before photoViews() runs
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 8100 + Math.floor(Math.random() * 800); // avoids the common 8000/8080
const BASE = `http://127.0.0.1:${PORT}/game/`;

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch {} await sleep(100); }
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check'],
  });

  async function openPage(viewport, url = BASE + '?debug') {
    const page = await browser.newPage();
    const errors = [], external = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('requestfailed', (r) => errors.push('request failed: ' + r.url()));
    page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(r.url()); });
    await page.setViewport(viewport);
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__latur && document.getElementById('loading') === null, { timeout: 120000 });
    console.log(`   loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    // fares off unless a section turns them on (other sections stop next to people, which would start trips)
    await page.evaluate(FARE_HELPERS);
    return { page, errors, external };
  }
  // Screenshots at the viewpoint of each reference photo, plus side-by-side composites.
  async function photoViews(label = '') {
    const dir = join(shots, 'golai'); mkdirSync(dir, { recursive: true });
    const sfx = (process.argv.find((a) => a.startsWith('--suffix=')) || '').slice(9); // e.g. --suffix=-v2 (new names dodge image-viewer caches)
    const refDir = join(root, 'reference', 'ganj-golai');
    const refs = { 1: '01-street-view-day.jpg', 2: '02-temple-gate-closeup.jpg', 3: '03-night-arcade.jpg', 4: '04-dome-silhouette.jpg', 6: '../surroundings/06-aerial-ring-and-rooftops.jpg', 7: '../surroundings/07-drone-aerial-from-owner.png' };
    const views = [[1, 'day', 1280, 960], [2, 'day', 960, 1280], [3, 'night', 1280, 853], [4, 'dusk', 960, 1280], [6, 'day', 1280, 854], [7, 'day', 1000, 969]];
    const P = await openPage({ width: 1280, height: 960 });
    for (const [n, light, w, h] of views) {
      await P.page.setViewport({ width: w, height: h });
      const camInfo = await P.page.evaluate((n, light) => { const L = window.__latur; if (L.setLighting) L.setLighting(light); const c = L.photoView(n); L.populate(); return c; }, n, light);
      await sleep(2500);
      const game = join(dir, `game-0${n}-${light}.png`);
      await P.page.screenshot({ path: game });
      console.log(`   photo ${n} (${light}): camera on ${camInfo.road || 'unnamed lane'}, ${camInfo.distToWall.toFixed(0)} m from the gateway wall`);
      const c = await browser.newPage();
      const W = 1400, Hh = Math.round(W / 2 * Math.max(h / w, 960 / 1280));
      await c.setViewport({ width: W, height: Hh + 40 });
      const img = (f, mime) => `data:${mime};base64,${readFileSync(f).toString('base64')}`;
      await c.setContent(`<html><body style="margin:0;background:#222;color:#eee;font:14px sans-serif;display:flex">
        <div style="width:50%;text-align:center"><div style="height:30px;line-height:30px">reference photo ${n} (look reference only, not shipped)</div><img src="${img(join(refDir, refs[n]), refs[n].endsWith('.png') ? 'image/png' : 'image/jpeg')}" style="max-width:100%;max-height:${Hh}px"></div>
        <div style="width:50%;text-align:center"><div style="height:30px;line-height:30px">game, ${light}</div><img src="${img(game, 'image/png')}" style="max-width:100%;max-height:${Hh}px"></div></body></html>`);
      await sleep(300);
      await c.screenshot({ path: join(dir, `compare-0${n}${sfx}.png`) });
      await c.close();
    }
    // busy street (day) and night with traffic: chase camera on the photo-01 street, pools filled around it
    if (sfx) {
      await P.page.setViewport({ width: 1280, height: 800 });
      for (const [light, name] of [['day', 'busy-street'], ['night', 'night-traffic']]) {
        await P.page.evaluate((light) => { const L = window.__latur, s = L.layout.spawn; L.photoView(0); L.setLighting(light); L.phys.place(s.x, s.z, s.heading); L.cam.snap(); L.populate(); }, light);
        await sleep(3000);
        await P.page.screenshot({ path: join(dir, `${name}${sfx}.png`) });
      }
      await P.page.evaluate(() => window.__latur.setLighting('day'));
    }
    // night, ordinary chase camera on Main Road (street-light pools, lit arcade)
    await P.page.setViewport({ width: 1280, height: 800 });
    await P.page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.photoView(0); L.setLighting('night'); L.phys.place(s.x - 25 * Math.sin(-s.heading) * 0, s.z, s.heading); L.cam.snap(); });
    await sleep(2500);
    await P.page.screenshot({ path: join(dir, 'night-chase.png') });
    // close-up of the painted shop boards on the ring (check the Devanagari rendering)
    await P.page.setViewport({ width: 1280, height: 720 });
    await P.page.evaluate(() => {
      const L = window.__latur, g = L.landmark('Ganj Golai'), a = (g.gateBearing ?? 0) + 0.55;
      const ux = Math.cos(a), uz = Math.sin(a);
      L.setLighting('day');
      L.setCamera(g.x + ux * (g.r + 7), 3.2, g.z + uz * (g.r + 7), g.x + ux * g.r, 3.9, g.z + uz * g.r, 50);
    });
    await sleep(2000);
    await P.page.screenshot({ path: join(dir, 'boards-closeup.png') });
    await P.page.evaluate(() => { const L = window.__latur; L.setLighting('night'); });
    await sleep(1500);
    await P.page.screenshot({ path: join(dir, 'arcade-night-closeup.png') });
    await P.page.evaluate(() => { window.__latur.setLighting('day'); window.__latur.photoView(0); });
    check(P.errors.length === 0, `no console errors in photo views${P.errors.length ? ': ' + P.errors.slice(0, 3).join(' | ') : ''}`);
    await P.page.close();
  }
  // Draw calls / triangles at the Golai per quality level, day and night.
  async function budget() {
    const pg = (await openPage({ width: 1280, height: 800 })).page;
    const rows = [];
    for (const q of ['low', 'medium', 'high']) for (const light of ['day', 'night']) {
      const r = await pg.evaluate((q, light) => { const L = window.__latur; L.setQuality(q); L.setLighting(light); L.photoView(1); return null; }, q, light);
      void r; await sleep(1500);
      const st2 = await pg.evaluate(() => window.__latur.renderStats());
      rows.push({ q, light, ...st2 });
      console.log(`   budget ${q.padEnd(6)} ${light.padEnd(5)}: ${st2.calls} draw calls, ${st2.triangles} triangles, shadows ${st2.shadows ? 'on' : 'off'}`);
    }
    // the real chase camera: at the spawn and on the roundabout, turning through 8 headings; keep the worst case
    for (const q of ['low', 'medium', 'high']) {
      const worst = await pg.evaluate(async (q) => {
        const L = window.__latur; L.setQuality(q); L.setLighting('night'); L.photoView(0);
        L.fares.debugShow(true); // the fares loop at its heaviest: a passenger aboard and the drop marker in view
        // include the police: full heat, units brought in close (stepped)
        const P = L.police; P.spawnT = 0; P.setHeat(2.9);
        for (let i = 0; i < 30 * 40; i++) P.update(1 / 30, { x: L.phys.x, z: L.phys.z, h: L.phys.h, speed: 6, circles: L.phys.circles([]) }, L.peds.peds);
        const g = L.landmark('Ganj Golai'), s = L.layout.spawn; let w = { calls: 0, triangles: 0 };
        for (const [x, z] of [[s.x, s.z], [g.x + 38, g.z + 2], [g.x - 30, g.z - 24]]) for (let k = 0; k < 8; k++) {
          L.phys.place(x, z, (k / 8) * Math.PI * 2); L.cam.snap();
          for (let f = 0; f < 3; f++) await new Promise((r) => requestAnimationFrame(r));
          const r = L.renderStats(); if (r.triangles > w.triangles) w = { calls: r.calls, triangles: r.triangles }; if (r.calls > w.calls) w.calls = r.calls;
        }
        L.setLighting('day'); P.setHeat(0); for (const u of P.units) u.active = false; L.fares.debugShow(false);
        return w;
      }, q);
      rows.push({ q, light: 'chase-worst', ...worst });
      console.log(`   budget ${q.padEnd(6)} chase camera worst case (night, spawn + roundabout, 8 headings): ${worst.calls} draw calls, ${worst.triangles} triangles`);
    }
    const med = rows.filter((r) => r.q === 'medium');
    check(med.every((r) => r.calls <= 300 && r.triangles <= 450000), `medium quality at the Golai with traffic + people within budget (<=300 calls, <=450k triangles): ${med.map((r) => `${r.light} ${r.calls}/${r.triangles}`).join(', ')}`);
    await pg.close();
  }
  // page-side helpers for the fares sections: game frames driven by hand (100 ms of game time each,
  // no rendering), so they wait on game state, not wall time (SwiftShader can run at 1-2 fps)
  function FARE_HELPERS() {
    const L = window.__latur; L.fares.enabled = false;
    window.__fx = {
      async run(cond, n = 600) { L.manualFrames(true); for (let i = 0; i < n; i++) { L.tick(100); if (cond()) return i + 1; if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0)); } return 0; },
      calmPolice() { const P = L.police; P.setHeat(0); P.sus = 0; P.state = 'idle'; P.slowT = 0; P.caughtT = 0; P.spawnT = 1e9; P.setPatrols(0); for (const u of P.units) u.active = false; },
      // someone standing at a reachable spot by the road `ahead` m in front of the auto (the open side), others nearby cleared
      placeHailer(ahead = 22) {
        const ph = L.phys, fx = -Math.sin(ph.h), fz = -Math.cos(ph.h), lx = -Math.cos(ph.h), lz = Math.sin(ph.h);
        for (const p of L.peds.peds) if (p.active && (p.hail || (p.kind === 'stand' && Math.hypot(p.x - ph.x, p.z - ph.z) < 70))) p.active = false;
        const r = L.roadAt(ph.x + fx * ahead, ph.z + fz * ahead);
        for (const side of [-1, 1]) for (let w = r.road.hw + 0.4; w > 1.2; w -= 0.25) {
          const x = r.x + side * lx * w, z = r.z + side * lz * w;
          if (!L.layout.colliders.blocked(x, z, 0.45) && L.fares.spot({ x, z }).spot) { const p = L.placePed(x, z, ph.h); L.fares.rescan(); return p.i; }
        }
        return -1;
      },
      // stop the auto 2.6 m from that person, towards the road
      stopBeside(i) { const p = L.peds.peds[i], r = L.roadAt(p.x, p.z), dx = r.x - p.x, dz = r.z - p.z, d = Math.hypot(dx, dz) || 1; L.phys.place(p.x + dx / d * 2.6, p.z + dz / d * 2.6, L.phys.h); L.phys.vx = L.phys.vz = 0; },
      async pickup(ahead = 22) {
        const i = this.placeHailer(ahead); if (i < 0) return { i, err: 'no spot' };
        const hailed = await this.run(() => (L.fares.hailers.includes(i) && L.peds.peds[i].hail), 300);
        const look = { shirt: L.peds.peds[i].shirt, legs: L.peds.peds[i].legs, skin: L.peds.peds[i].skin };
        this.stopBeside(i);
        const took = await this.run(() => L.fares.state === 'carrying', 100);
        return { i, hailed, took, look };
      },
    };
  }
  const st = (page) => page.evaluate(() => { const p = window.__latur.phys; return { x: p.x, z: p.z, h: p.h, v: p.forwardSpeed }; });
  async function holdUntil(page, keys, cond, timeout = 30000) {
    for (const k of keys) await page.keyboard.down(k);
    const t0 = Date.now(); let s;
    while (Date.now() - t0 < timeout) { s = await st(page); if (cond(s)) break; await sleep(100); }
    for (const k of keys) await page.keyboard.up(k);
    return s;
  }

  if (process.argv.includes('--photos')) { if (process.argv.includes('--budget')) await budget(); await photoViews(); } else {
  // ------------------------------------------------------------ desktop
  console.log('Desktop 1280x800');
  const { page, errors, external } = await openPage({ width: 1280, height: 800 });
  const info = await page.evaluate(() => ({ stats: { ...window.__latur.stats, drawCalls: undefined }, spawn: window.__latur.layout.spawn }));
  console.log('   world', JSON.stringify(info.stats));
  await sleep(1500);
  const px = await page.evaluate(() => window.__latur.pixelStats());
  check(px.distinctColours > 40 && px.meanBrightness > 20 && px.meanBrightness < 250, `canvas not blank (${px.distinctColours} colour buckets, mean ${px.meanBrightness.toFixed(0)})`);
  console.log('   draw calls (chase view):', await page.evaluate(() => window.__latur.renderer.info.render.calls));
  const spawnBlocked = await page.evaluate(() => { const l = window.__latur.layout, s = l.spawn; return l.colliders.blocked(s.x, s.z, 1.5); });
  check(!spawnBlocked, 'spawn point is not inside a collider');
  await page.screenshot({ path: join(shots, '01-spawn-chase.png') });

  // W moves forward along the heading
  const s0 = await st(page);
  const s1 = await holdUntil(page, ['KeyW'], (s) => Math.hypot(s.x - s0.x, s.z - s0.z) > 25, 90000);
  const dx = s1.x - s0.x, dz = s1.z - s0.z;
  const fwdDot = dx * -Math.sin(s0.h) + dz * -Math.cos(s0.h);
  check(Math.hypot(dx, dz) > 25 && fwdDot > 0, `W drives forward: moved ${Math.hypot(dx, dz).toFixed(1)} m, along-heading ${fwdDot.toFixed(1)} m, top speed seen ${(s1.v * 3.6).toFixed(0)} km/h`);
  await page.screenshot({ path: join(shots, '02-driving.png') });

  // Heading 0 is north: W must decrease z. Use the spawn road, pointing north
  await page.evaluate(() => { const L = window.__latur; const s = L.layout.spawn; L.phys.place(s.x, s.z, 0); });
  const n0 = await st(page);
  const n1 = await holdUntil(page, ['KeyW'], (s) => Math.hypot(s.x - n0.x, s.z - n0.z) > 4, 10000);
  check(n1.z < n0.z - 2 && Math.abs(n1.x - n0.x) < Math.abs(n1.z - n0.z), `heading 0 + W goes north (dz = ${(n1.z - n0.z).toFixed(1)}, dx = ${(n1.x - n0.x).toFixed(1)})`);

  // ArrowLeft veers left
  await page.evaluate(() => { const L = window.__latur; const s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); });
  await holdUntil(page, ['ArrowUp'], (s) => s.v > 5, 10000);
  await page.keyboard.down('ArrowUp');
  const l0 = await st(page);
  const l1 = await holdUntil(page, ['ArrowLeft'], (s) => Math.abs(s.h - l0.h) > 0.5, 10000);
  await page.keyboard.up('ArrowUp');
  const ldx = l1.x - l0.x, ldz = l1.z - l0.z;
  const leftDot = ldx * -Math.cos(l0.h) + ldz * Math.sin(l0.h);
  check(l1.h > l0.h && leftDot > 0, `ArrowLeft turns left (heading +${(l1.h - l0.h).toFixed(2)} rad, lateral ${leftDot.toFixed(1)} m to the left)`);

  // Brake / reverse
  await page.keyboard.down('ArrowUp'); await sleep(800); await page.keyboard.up('ArrowUp');
  const rv = await holdUntil(page, ['KeyS'], (s) => s.v < -0.5, 15000);
  check(rv.v < -0.5, `S brakes then reverses (v = ${(rv.v * 3.6).toFixed(1)} km/h)`);

  // R resets to nearest road
  await page.evaluate(() => { const L = window.__latur; L.phys.place(L.phys.x + 25, L.phys.z + 25, 1); });
  await page.keyboard.press('KeyR'); await sleep(300);
  const onRoad = await page.evaluate(() => { const L = window.__latur; const g = L.map.roadGrid; const n = g.nearest(L.phys.x, L.phys.z, 50); return n ? n.dist : 999; });
  check(onRoad < 0.5, `R puts the auto back on a road (distance to centre line ${onRoad.toFixed(2)} m)`);

  // Wall collision: drive into the Ganj Golai ring and check we never enter it
  const g = await page.evaluate(() => window.__latur.landmark('Ganj Golai'));
  // pick an approach bearing whose last 12 m to the ring wall are free (the east
  // side has the temple gateway and the apron has street clutter)
  const approach = await page.evaluate((gx, gz, gr) => {
    const L = window.__latur, C = L.layout.colliders, P = L.police;
    // isolation: earlier sections may legitimately have raised the police heat (bumps, footpath);
    // start this one with the police calm and away, so no havaldar pulls the auto over mid-test
    P.setHeat(0); P.state = 'idle'; P.slowT = 0; P.caughtT = 0; P.spawnT = 1e9; for (const u of P.units) u.active = false;
    for (const deg of [180, 200, 160, 220, 140, 240, 120, 260, 100, 280, 300, 320, 340, 60, 40]) {
      const a = deg * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a);
      let ok = true;
      for (let d = gr + 2.2; d <= gr + 12; d += 0.5) if (C.blocked(gx + ux * d, gz + uz * d, 1.0)) { ok = false; break; }
      if (!ok) continue;
      const x = gx + ux * (gr + 12), z = gz + uz * (gr + 12);
      // forward (-sin h, -cos h) must point at the centre: (-ux, -uz)
      L.phys.place(x, z, Math.atan2(ux, uz)); L.cam.snap();
      return deg;
    }
    return null;
  }, g.x, g.z, g.r);
  check(approach !== null, `found a free approach to the Golai wall (bearing ${approach} deg)`);
  let minD = 1e9;
  await page.evaluate(() => { window.__rf = 0; if (!window.__rfOn) { window.__rfOn = 1; const f = () => { window.__rf++; requestAnimationFrame(f); }; requestAnimationFrame(f); } });
  await page.keyboard.down('KeyW');
  // deadlines are generous: under SwiftShader on a busy machine the game can run at a few fps
  const ringDiag = [];
  for (const tEnd = Date.now() + 90000; Date.now() < tEnd;) {
    const s = await st(page); minD = Math.min(minD, Math.hypot(s.x - g.x, s.z - g.z));
    if (minD < g.r + 3) break;
    if (ringDiag.length < 400) ringDiag.push(await page.evaluate(() => { const L = window.__latur, ph = L.phys; let np = 99, na = 99;
      for (const p of L.peds.peds) if (p.active) np = Math.min(np, Math.hypot(p.x - ph.x, p.z - ph.z));
      for (const a of L.traffic.agents) if (a.active) na = Math.min(na, Math.hypot(a.x - ph.x, a.z - ph.z));
      return { v: +ph.forwardSpeed.toFixed(2), w: L.input.down.has('KeyW'), mode: L.mode, rf: window.__rf, ped: +np.toFixed(1), veh: +na.toFixed(1), pol: L.police.state, hits: ph.hits || 0 }; }));
    await sleep(100);
  }
  await sleep(1500); // keep pushing against the wall
  { const s = await st(page); minD = Math.min(minD, Math.hypot(s.x - g.x, s.z - g.z)); }
  await page.keyboard.up('KeyW');
  await page.evaluate(() => { window.__latur.police.spawnT = 0; });
  if (!(minD > g.r && minD < g.r + 3)) { console.log('   ring diagnostics (every ~10th sample):'); ringDiag.filter((_, i) => i % 10 === 0).forEach((q) => console.log('     ', JSON.stringify(q))); }
  check(minD > g.r && minD < g.r + 3, `solid collision: drove into the ring and stopped at its wall; closest approach to Ganj Golai centre ${minD.toFixed(1)} m (ring radius ${g.r} m)`);

  // Slide along a wall: from the spawn road, aim 30 deg into the shop fronts
  // lining it and hold W; the auto must scrape along them, not stop.
  await page.evaluate(() => { const L = window.__latur; const s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading - 30 * Math.PI / 180); L.cam.snap(); });
  await page.keyboard.down('KeyW');
  let touched = false, travelAfter = 0, prev = null, inside = false;
  for (const tEnd = Date.now() + 120000; Date.now() < tEnd;) {
    const s = await page.evaluate(() => { const P = window.__latur.phys; return { x: P.x, z: P.z, bump: P.bump, blocked: window.__latur.layout.colliders.blocked(P.x, P.z, 0.3) }; });
    if (s.bump > 0.05) touched = true;
    if (s.blocked) inside = true;
    if (touched && prev) travelAfter += Math.hypot(s.x - prev.x, s.z - prev.z);
    prev = s;
    if (travelAfter > 15) break;
    await sleep(100);
  }
  await page.keyboard.up('KeyW');
  check(touched && travelAfter > 15 && !inside, `slides along building fronts at a 30 deg angle: kept moving ${travelAfter.toFixed(1)} m after first contact, never inside a building`);
  await page.screenshot({ path: join(shots, '10-wall-slide.png') });

  // Off-road speed cap: find bare ground away from roads and colliders
  // open ground: no road within 25 m along a clear 70 m northward run
  const offPt = await page.evaluate(() => {
    const L = window.__latur, g = L.map.roadGrid, B = L.map.bounds, C = L.layout.colliders;
    for (let z = B.maxZ - 30; z > B.minZ + 100; z -= 23) for (let x = B.minX + 30; x < B.maxX - 30; x += 23) {
      let ok = true;
      for (let k = 0; k <= 70 && ok; k += 3) { if (g.nearest(x, z - k, 25) || C.blocked(x, z - k, 2)) ok = false; }
      if (ok) return { x, z };
    }
    return null;
  });
  if (offPt) {
    await page.evaluate((p) => window.__latur.phys.place(p.x, p.z, 0), offPt);
    let vmax = 0;
    await page.keyboard.down('KeyW');
    const t0 = Date.now(); let s;
    while (Date.now() - t0 < 60000) { s = await st(page); vmax = Math.max(vmax, s.v); if (Math.abs(s.z - offPt.z) > 60) break; await sleep(100); }
    await page.keyboard.up('KeyW');
    const onRoad = await page.evaluate(() => window.__latur.phys.onRoad);
    check(!onRoad && vmax <= 8.5 * 1.02 && vmax > 4, `off-road top speed capped: ${(vmax * 3.6).toFixed(1)} km/h (cap 30.6 km/h)`);
  } else check(false, 'could not find an off-road test area');

  // Handbrake: at speed, Space + steer gives a sideways slide
  // done on the open ground found above (no walls to run into), facing north
  await page.evaluate((p) => window.__latur.phys.place(p.x, p.z, 0), offPt);
  await holdUntil(page, ['KeyW'], (s) => s.v > 5, 90000);
  const sampleSlip = async (ms) => {
    let maxSlip = 0, vmin = 1e9; const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const q = await page.evaluate(() => { const P = window.__latur.phys; return { side: P.vx * Math.cos(P.h) - P.vz * Math.sin(P.h), v: P.forwardSpeed }; });
      maxSlip = Math.max(maxSlip, Math.abs(q.side)); vmin = Math.min(vmin, q.v);
      await sleep(50);
    }
    return maxSlip;
  };
  await page.keyboard.down('KeyW');
  const slipNo = await sampleSlip(1500);
  await page.keyboard.down('Space'); await page.keyboard.down('KeyA');
  const slipHb = await sampleSlip(2500);
  await page.keyboard.up('Space'); await page.keyboard.up('KeyA'); await page.keyboard.up('KeyW');
  check(slipHb > 0.8 && slipHb > slipNo * 2, `handbrake slide: sideways speed ${slipHb.toFixed(2)} m/s with Space+A vs ${slipNo.toFixed(2)} m/s straight`);

  // Performance counters (SwiftShader; not representative of a phone GPU)
  await page.evaluate(() => { const L = window.__latur; const s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.cam.snap(); });
  await sleep(1500);
  const perf = await page.evaluate(() => { const L = window.__latur; L.renderer.render(L.scene, L.cam.cam); const i = L.renderer.info.render; return { calls: i.calls, triangles: i.triangles, fps: L.fps }; });
  console.log(`   at spawn: ${perf.calls} draw calls, ${perf.triangles} triangles, ${perf.fps.toFixed(1)} fps under SwiftShader`);

  // Landmark views
  for (const [name, file, off] of [['Ganj Golai', '07-ganj-golai.png', 55], ['Gul Market', '08-gul-market.png', 40], ['Latur Bus Stand', '09-bus-stand.png', 45]]) {
    await page.evaluate((name, off) => {
      const L = window.__latur; const lm = L.landmark(name);
      const p = L.layout.colliders; let best = null;
      for (let a = 0; a < 24 && !best; a++) {
        const ang = (a / 24) * Math.PI * 2, x = lm.x + Math.cos(ang) * off, z = lm.z + Math.sin(ang) * off;
        if (!p.blocked(x, z, 1.5)) best = { x, z, h: Math.atan2(x - lm.x, z - lm.z) };
      }
      if (best) { L.phys.place(best.x, best.z, best.h); L.cam.snap(); }
    }, name, off);
    await sleep(1200);
    await page.screenshot({ path: join(shots, file) });
  }

  // ------------------------------------------------------------ city life (traffic, people, horn, walking, quality)
  {
    await page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.cam.snap(); });
    await sleep(4000);
    const tr = await page.evaluate(() => {
      const L = window.__latur; let n = 0, off = 0, right = 0;
      for (const a of L.traffic.agents) { if (!a.active) continue; n++; const r = L.roadAt(a.x, a.z); if (!r || r.edgeDist > 0.05) off++; if (!L.graph.edges[a.edge].oneway && a.lat < 0.3) right++; }
      const log = L.traffic.spawnLog; const bad = log.filter((e) => e.blocked || e.dPlayer < 25).length;
      return { n, off, right, spawns: log.length, bad, peds: L.peds.activeCount, pedBad: L.peds.spawnLog.filter((e) => e.blocked).length, types: [...new Set(L.traffic.agents.filter((a) => a.active).map((a) => a.type))] };
    });
    check(tr.n > 5 && tr.off === 0 && tr.right === 0, `traffic: ${tr.n} vehicles (${tr.types.join(', ')}), all on roads and keeping left`);
    check(tr.bad === 0 && tr.pedBad === 0, `no vehicle (${tr.spawns}) or person spawned inside a collider or on top of the player`);
    check(tr.peds > 10, `${tr.peds} pedestrians around`);
    // horn
    await page.evaluate(() => window.__latur.spawnCrowd(6, 9)); // people within earshot
    await page.keyboard.press('KeyH'); await sleep(150);
    const hr = await page.evaluate(() => { const L = window.__latur; return { horns: L.hornCount, pulled: L.traffic.agents.filter((a) => a.active && a.pullT > 0).length, startled: L.peds.peds.filter((p) => p.active && p.startleT > 0).length }; });
    check(hr.horns === 1 && hr.pulled + hr.startled > 0, `horn (H): ${hr.pulled} vehicles pull over, ${hr.startled} people react`);
    // drive into a crowd standing in the road towards the gateway
    const placed = await page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.phys.vx = L.phys.vz = 0; return L.spawnCrowd(12, 10); });
    await page.keyboard.down('KeyW');
    for (const tEnd = Date.now() + 9000; Date.now() < tEnd;) await sleep(200);
    await page.keyboard.up('KeyW');
    const cr = await page.evaluate(() => ({ min: window.__latur.peds.minClearance }));
    check(placed >= 8 && cr.min >= -0.001, `drove into a crowd of ${placed}: nobody ever overlapped by the auto (min clearance ${cr.min.toFixed(3)} m)`);
    await page.screenshot({ path: join(shots, 'golai', 'crowd-test.png') });
    // get out (E), walk, get back in (E)
    await page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.phys.vx = L.phys.vz = 0; });
    await sleep(300);
    await page.keyboard.press('KeyE'); await sleep(300);
    const m1 = await page.evaluate(() => window.__latur.mode);
    const w0 = await page.evaluate(() => ({ x: window.__latur.walker.x, z: window.__latur.walker.z }));
    await page.keyboard.down('KeyW');
    let w1 = w0;
    for (const tEnd = Date.now() + 20000; Date.now() < tEnd;) { w1 = await page.evaluate(() => ({ x: window.__latur.walker.x, z: window.__latur.walker.z })); if (Math.hypot(w1.x - w0.x, w1.z - w0.z) > 2) break; await sleep(150); }
    await page.keyboard.up('KeyW');
    await page.evaluate(() => { const L = window.__latur; L.walker.place(L.phys.x + 1.5, L.phys.z, 0); });
    await page.keyboard.press('KeyE'); await sleep(300);
    const m2 = await page.evaluate(() => window.__latur.mode);
    check(m1 === 'foot' && Math.hypot(w1.x - w0.x, w1.z - w0.z) > 1.5 && m2 === 'drive', `E gets out (${m1}), walking moves ${Math.hypot(w1.x - w0.x, w1.z - w0.z).toFixed(1)} m, E near the auto gets back in (${m2})`);
    // on foot through the gateway passage into the courtyard
    const intoCourt = await page.evaluate(() => {
      const L = window.__latur, g = L.landmark('Ganj Golai'), gb = g.gateBearing;
      L.input.onDoor(); // out of the auto
      const x = g.x + Math.cos(gb) * (g.r + 4), z = g.z + Math.sin(gb) * (g.r + 4);
      L.walker.place(x, z, Math.atan2(Math.cos(gb), Math.sin(gb))); // facing the centre
      return { rIn: g.rIn, r: g.r };
    });
    await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW');
    let dC = 99;
    for (const tEnd = Date.now() + 40000; Date.now() < tEnd;) {
      dC = await page.evaluate(() => { const L = window.__latur, g = L.landmark('Ganj Golai'); return Math.hypot(L.walker.x - g.x, L.walker.z - g.z); });
      if (dC < intoCourt.rIn - 1.5) break; await sleep(150);
    }
    await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
    check(dC < intoCourt.rIn - 1.0, `on foot through the gateway passage into the courtyard (distance from centre ${dC.toFixed(1)} m, courtyard wall ${intoCourt.rIn} m)`);
    await page.evaluate(() => { const L = window.__latur, g = L.landmark('Ganj Golai'); L.walker.place(g.x + Math.cos(g.gateBearing + 0.6) * 15, g.z + Math.sin(g.gateBearing + 0.6) * 15, Math.atan2(Math.cos(g.gateBearing + 0.6), Math.sin(g.gateBearing + 0.6))); L.cam.snap(); });
    await sleep(2000);
    await page.screenshot({ path: join(shots, 'golai', 'onfoot-courtyard.png') });
    await page.evaluate(() => { const L = window.__latur; L.walker.place(L.phys.x + 1.5, L.phys.z, 0); L.input.onDoor(); });
    // quality toggle
    const q = await page.evaluate(async () => {
      const L = window.__latur, before = { level: L.settings.level, t: L.traffic.target, p: L.peds.target };
      document.getElementById('quality-chip').click(); await new Promise((r) => setTimeout(r, 200));
      const after = { level: L.settings.level, t: L.traffic.target, p: L.peds.target, label: document.getElementById('quality-chip').textContent };
      let saved = null; try { saved = localStorage.getItem('aaplaLatur.quality'); } catch {}
      L.setQuality(before.level);
      return { before, after, saved };
    });
    check(q.before.level !== q.after.level && q.before.t !== q.after.t && q.saved === q.after.level, `quality chip: ${q.before.level} (${q.before.t} vehicles / ${q.before.p} people) -> ${q.after.level} (${q.after.t} / ${q.after.p}), saved to localStorage as "${q.saved}"`);
    // night with traffic
    await page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.setLighting('night'); L.phys.place(s.x, s.z, s.heading); L.cam.snap(); });
    await sleep(3000);
    await page.screenshot({ path: join(shots, 'golai', 'night-traffic.png') });
    await page.evaluate(() => window.__latur.setLighting('day'));
  }

  // ------------------------------------------------------------ take any vehicle + traffic police
  {
    const v8 = join(shots, 'golai'); const S8 = '-v8';
    const takeType = async (type, k) => page.evaluate((type, k) => {
      const L = window.__latur, s = L.layout.spawn;
      if (L.mode === 'drive') { L.phys.vx = L.phys.vz = 0; L.input.onDoor(); }
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading);
      const tx = s.x + fx * (22 + k * 24), tz = s.z + fz * (22 + k * 24);
      for (const q of L.traffic.agents) if (q.active && Math.hypot(q.x - tx, q.z - tz) < 20) q.active = false; // clear the spot
      const a = L.spawnAgentAt(type, tx, tz);
      const rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
      L.walker.place(a.x + rx * 2.2, a.z + rz * 2.2, a.yaw);
      return a;
    }, type, k);
    const types = ['bus', 'bike', 'auto', 'car', 'tractor']; // the long bus first, on a clear stretch
    const res = [];
    for (let k = 0; k < types.length; k++) {
      await takeType(types[k], k);
      await page.keyboard.press('KeyE'); await sleep(250);
      const r = await page.evaluate(() => { const L = window.__latur; const b = L.bubble; return { mode: L.mode, type: L.veh.type, bubble: b ? b.text : null, driverActive: !!(b && b.ped.active), owned: L.vehicles.length }; });
      res.push(r);
      if (types[k] === 'bike') { await sleep(400); await page.screenshot({ path: join(v8, `take-bike${S8}.png`) }); }
    }
    const okAll = res.every((r, i) => r.mode === 'drive' && r.type === types[i] && r.bubble && r.driverActive);
    check(okAll, `E takes each vehicle type (${res.map((r) => r.type).join(', ')}); the driver hops out shouting ("${res.map((r) => r.bubble).join('" / "')}")`);
    // the first auto stays where it was left
    const autoStill = await page.evaluate(() => { const L = window.__latur, v = L.vehicles[0]; return v.own && v.phys.forwardSpeed === 0; });
    check(autoStill, 'your own auto stays parked where you left it');
    // parked bike from the street clutter
    const parked = await page.evaluate(() => {
      const L = window.__latur; if (L.mode === 'drive') { L.phys.vx = L.phys.vz = 0; L.input.onDoor(); }
      const b = L.layout.clutter.bikes.find((q) => !q.taken); L.walker.place(b.x + 1.0, b.z, 0); L.input.onDoor();
      return { mode: L.mode, type: L.veh.type, taken: L.layout.clutter.bikes.some((q) => q.taken), last: L.takes[L.takes.length - 1] };
    });
    check(parked.mode === 'drive' && parked.type === 'bike' && parked.taken, `a parked motorbike can be taken too (${parked.last})`);
    // bumping a vehicle in front of a havaldar raises the heat (he stands 10 m behind, looking up the street)
    const bump = await page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.police.setHeat(0); L.police.sus = 0; L.police.state = 'idle'; L.police.slowT = 0; L.police.spawnT = 1e9; L.police.setPatrols(0); for (const u of L.police.units) u.active = false; L.phys.place(s.x, s.z, s.heading); const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading); L.spawnAgentAt('car', s.x + fx * 9, s.z + fz * 9); L.police.placeUnit(s.x - fx * 10, s.z - fz * 10, s.heading); return L.police.heat; });
    await page.keyboard.down('KeyW');
    let heatB = 0, hits0 = await page.evaluate(() => window.__latur.phys.hits || 0), hits = hits0;
    for (const tEnd = Date.now() + 40000; Date.now() < tEnd;) { [heatB, hits] = await page.evaluate(() => [window.__latur.police.heat, window.__latur.phys.hits || 0]); if (hits > hits0 && heatB > 0.1) break; await sleep(200); }
    await page.keyboard.up('KeyW');
    check(bump === 0 && hits > hits0 && heatB > 0.1, `bumping a vehicle raises the police heat (0 -> ${heatB.toFixed(2)}, ${hits - hits0} bump(s))`);
    // police chase + caught -> challan (police sim stepped from the test for speed)
    const caught = await page.evaluate(async () => {
      const L = window.__latur, P = L.police, s = L.layout.spawn;
      // isolation: whatever earlier sections did (a challan already written, units around), start clean
      P.state = 'idle'; P.caughtT = 0; P.slowT = 0; for (const u of P.units) u.active = false; const c0 = P.challans;
      L.phys.place(s.x, s.z, s.heading); L.phys.vx = L.phys.vz = 0; L.cam.snap(); P.spawnT = 0; P.setHeat(1.6);
      const info = () => ({ x: L.phys.x, z: L.phys.z, h: L.phys.h, speed: 0, circles: L.phys.circles([]) });
      let maxUnits = 0, minD = 1e9;
      for (let i = 0; i < 30 * 120 && P.challans === c0; i++) { P.update(1 / 30, info(), L.peds.peds); maxUnits = Math.max(maxUnits, P.activeCount); for (const u of P.units) if (u.active) minD = Math.min(minD, Math.hypot(u.x - L.phys.x, u.z - L.phys.z)); if (i % 60 === 0) await new Promise((r) => setTimeout(r, 0)); }
      return { challans: P.challans - c0, fine: P.lastFine, maxUnits, minD, shown: L.challanShown, text: document.getElementById('challan-amt').textContent };
    });
    await sleep(600);
    await page.screenshot({ path: join(v8, `challan${S8}.png`) });
    const after = await page.evaluate(() => { const P = window.__latur.police; for (let i = 0; i < 30 * 6; i++) P.update(1 / 30, { x: window.__latur.phys.x, z: window.__latur.phys.z, h: 0, speed: 0, circles: [] }, []); return P.heat; });
    check(caught.challans === 1 && caught.shown && /₹/.test(caught.text) && after === 0, `police chase a stopped player (${caught.maxUnits} units, closest ${caught.minD.toFixed(1)} m) and write a challan (${caught.text}); heat resets to ${after}`);
    // a police chase shot: high heat, let the units close in (stepped), then render
    await page.evaluate(() => {
      const L = window.__latur, P = L.police, s = L.layout.spawn;
      document.getElementById('challan').hidden = true;
      for (const u of P.units) u.active = false;
      P.state = 'idle'; P.spawnT = 0; P.setHeat(2.9); L.phys.place(s.x, s.z, s.heading); L.cam.snap();
      for (let i = 0; i < 30 * 40; i++) { P.update(1 / 30, { x: L.phys.x, z: L.phys.z, h: L.phys.h, speed: 6, circles: L.phys.circles([]) }, L.peds.peds); if (P.units.filter((u) => u.active && Math.hypot(u.x - L.phys.x, u.z - L.phys.z) < 14).length >= 2) break; }
    });
    await sleep(1500);
    await page.screenshot({ path: join(v8, `police-chase${S8}.png`) });
    const ren = await page.evaluate(() => window.__latur.scene.children.filter((o) => o.isInstancedMesh && o.count > 0 && o.geometry.attributes.position.count > 200).length);
    // escape: far away and out of sight for long enough
    const esc = await page.evaluate(async () => {
      const L = window.__latur, P = L.police, s = L.layout.spawn;
      const far = { x: s.x - 380, z: s.z + 260, h: 0, speed: 9, circles: [] };
      for (let i = 0; i < 30 * 40 && P.heat > 0; i++) { P.update(1 / 30, far, []); if (i % 60 === 0) await new Promise((r) => setTimeout(r, 0)); }
      return { heat: P.heat, escapes: P.escapes };
    });
    check(esc.heat === 0 && esc.escapes >= 1, `escaping out of sight: the police give up, heat ${esc.heat}`);
    check(ren > 0, 'police units are rendered');
    await page.evaluate(() => { const L = window.__latur; L.police.setHeat(0); L.police.spawnT = 0; for (const u of L.police.units) u.active = false; L.input.onDoor(); const v = L.vehicles[0]; L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor(); });
  }

  // ------------------------------------------------------------ on foot: punch (slapstick) and a greeting
  {
    const v8 = join(shots, 'golai');
    // on foot on the spawn street, nobody within 3 m, police calm and kept away for this section
    const spot = await page.evaluate(() => {
      const L = window.__latur, s = L.layout.spawn, P = L.police;
      P.setHeat(0); P.state = 'idle'; P.slowT = 0; P.spawnT = 1e9; for (const u of P.units) u.active = false;
      if (L.mode === 'drive') { L.phys.vx = L.phys.vz = 0; L.phys.place(s.x, s.z, s.heading); L.input.onDoor(); }
      const h = s.heading, fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      const x = s.x + fx * 6 + rx * 2.5, z = s.z + fz * 6 + rz * 2.5; // beside the auto, on the street
      L.walker.place(x, z, h); L.cam.snap();
      for (const p of L.peds.peds) if (p.active && Math.hypot(p.x - x, p.z - z) < 3) p.active = false;
      return { mode: L.mode, x, z, h, label: document.querySelector('[data-ctl=horn]').textContent };
    });
    // the game clock gates punching (0.45 s climbing out, 0.5 s cooldown): wait on game state, not wall time
    const until = (fn, ms = 60000) => page.waitForFunction(fn, { timeout: ms, polling: 100 });
    await until(() => window.__latur.player.seatedWeight === 0 && !window.__latur.player.jabbing);
    const lab = await page.evaluate(() => document.querySelector('[data-ctl=horn]').textContent);
    // a miss: nobody in reach -> the jab plays, no heat
    const miss = await page.evaluate(async () => {
      const L = window.__latur, n0 = L.punchCount, h0 = L.hornCount, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let k = 0; k < 300 && L.punchCount === n0; k++) { L.input.onHorn(); await wait(100); }
      while (L.player.jabbing) await wait(100); // past the strike, when a hit would have landed
      return { punched: L.punchCount - n0, horns: L.hornCount - h0, heat: L.police.heat, hit: L.punchLog[L.punchLog.length - 1].hit };
    });
    check(spot.mode === 'foot' && miss.punched === 1 && miss.horns === 0 && !miss.hit && miss.heat === 0, `on foot H throws a punch, not the horn; a miss (nobody in reach) raises no heat (${miss.heat})`);
    // a person standing 1 m in front, facing the player: punched with the key (H)
    const vi = await page.evaluate((sp) => {
      const L = window.__latur, fx = -Math.sin(sp.h), fz = -Math.cos(sp.h);
      L.walker.place(sp.x, sp.z, sp.h);
      const p = L.placePed(sp.x + fx * 1.0, sp.z + fz * 1.0, sp.h + Math.PI); L.__victim = p;
      // a havaldar watching from 12 m behind (only a punch he sees counts)
      const P = L.police; P.setPatrols(0); P.spawnT = 1e9; for (const u of P.units) u.active = false; P.placeUnit(sp.x - fx * 12, sp.z - fz * 12, sp.h);
      return p.i;
    }, spot);
    await page.evaluate(() => { window.__latur.n0 = window.__latur.punchCount; });
    for (let k = 0; k < 300 && await page.evaluate(() => window.__latur.punchCount === window.__latur.n0); k++) { await page.keyboard.press('KeyH'); await sleep(150); } // until the cooldown lets it through
    const seq = { kinds: [], down: false, flee: false, d0: null, dFlee: 0, pop: null, line: null, heat: 0 };
    for (const tEnd = Date.now() + 180000; Date.now() < tEnd;) { // generous: a few fps under SwiftShader on a busy machine
      const q = await page.evaluate(() => { const L = window.__latur, p = L.__victim, W = L.walker; return { k: p.kind, d: Math.hypot(p.x - W.x, p.z - W.z), pop: L.pop ? L.pop.text : null, line: L.bubble && L.bubble.ped === p ? L.bubble.text : null, heat: L.police.heat, fleeT: p.fleeT, active: p.active }; });
      if (seq.kinds[seq.kinds.length - 1] !== q.k) seq.kinds.push(q.k);
      if (q.k === 'down') { if (!seq.down) await page.screenshot({ path: join(v8, 'punch-down.png') }); seq.down = true; if (seq.d0 === null) seq.d0 = q.d; }
      seq.pop ||= q.pop; seq.line ||= q.line; seq.heat = Math.max(seq.heat, q.heat);
      if (q.k === 'flee') { seq.flee = true; seq.dFlee = q.d; if (q.fleeT < 4.5) break; }
      await sleep(100);
    }
    const lines = await page.evaluate(() => window.__latur.PUNCHED_LINES);
    check(seq.down && seq.flee && seq.dFlee > (seq.d0 ?? 9) + 2, `punched person goes down then runs off (${seq.kinds.join(' -> ')}; ${seq.d0?.toFixed(1)} m -> ${seq.dFlee.toFixed(1)} m from the player)`);
    check(!!seq.pop && lines.includes(seq.line) && seq.heat >= 0.25, `hit pop "${seq.pop}", he shouts "${seq.line}", police heat rose to ${seq.heat.toFixed(2)} (a havaldar saw it)`);
    // greeting: stand still in front of a calm person for a second
    const gr = await page.evaluate(async (sp) => {
      const L = window.__latur, fx = -Math.sin(sp.h), fz = -Math.cos(sp.h), rx = Math.cos(sp.h), rz = -Math.sin(sp.h);
      const x = sp.x + fx * 8, z = sp.z + fz * 8; L.walker.place(x, z, sp.h); void rx; void rz;
      const p = L.placePed(x + fx * 1.2, z + fz * 1.2, sp.h); // his back to the player
      for (const t0 = performance.now(); performance.now() - t0 < 120000;) { await new Promise((r) => setTimeout(r, 100)); const b = L.bubble; if (b && b.ped === p) return { text: b.text, faced: Math.abs(Math.atan2(Math.sin(p.yaw - sp.h - Math.PI), Math.cos(p.yaw - sp.h - Math.PI))) < 0.3, ok: L.GREET_LINES.includes(b.text) }; }
      return { text: null };
    }, spot);
    check(gr.ok && gr.faced, `standing still in front of someone: he turns round and says "${gr.text}"`);
    // in a vehicle the same key is the horn again, and the touch button says so
    const drv = await page.evaluate(async () => {
      const L = window.__latur, v = L.vehicles[0];
      // the havaldar who saw the punch may have caught us meanwhile (a challan blocks the door): clear the police first
      const P = L.police; P.setHeat(0); P.sus = 0; P.state = 'idle'; P.slowT = 0; P.caughtT = 0; P.setPatrols(0); for (const u of P.units) u.active = false;
      L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor();
      const btn = document.querySelector('[data-ctl=horn]'); // the label follows the mode on the next frame
      for (const t0 = performance.now(); btn.textContent !== 'horn' && performance.now() - t0 < 30000;) await new Promise((r) => setTimeout(r, 100));
      const n0 = L.punchCount, h0 = L.hornCount; L.input.onHorn(); await new Promise((r) => setTimeout(r, 300));
      return { mode: L.mode, punched: L.punchCount - n0, horns: L.hornCount - h0, label: document.querySelector('[data-ctl=horn]').textContent };
    });
    check(lab === 'punch' && drv.mode === 'drive' && drv.punched === 0 && drv.horns === 1 && drv.label === 'horn', `touch horn button reads "${lab}" on foot and "${drv.label}" in a vehicle; driving, H honks (${drv.horns}) and never punches`);
    // leave the police clean for what follows
    await page.evaluate(() => { const P = window.__latur.police; P.setHeat(0); P.state = 'idle'; P.slowT = 0; P.spawnT = 0; for (const u of P.units) u.active = false; });
  }

  // ------------------------------------------------------------ fares: hail, pickup, drop, losing a fare, the wallet, challans
  {
    const v8 = join(shots, 'golai');
    const names = await page.evaluate(() => { const L = window.__latur; return [...new Set([...L.layout.landmarks.map((l) => l.name), ...L.map.roads.map((r) => r.name).filter(Boolean)])]; });
    // start: in the own auto at the spawn, police calm, fares on, nothing aboard
    const w0 = await page.evaluate(async () => {
      const L = window.__latur, s = L.layout.spawn, F = window.__fx; F.calmPolice();
      if (L.mode !== 'drive') { const v = L.vehicles[0]; L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor(); }
      if (L.veh !== L.vehicles[0]) { L.input.onDoor(); const v = L.vehicles[0]; L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor(); }
      L.phys.place(s.x, s.z, s.heading); L.cam.snap(); L.fares.enabled = true; L.fares.cooldown(0);
      return { rupees: L.fares.wallet.rupees, mode: L.mode, type: L.veh.type };
    });
    // no hailers on foot
    const foot = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx;
      await F.run(() => L.fares.hailers.length > 0, 60); const before = L.fares.hailers.length;
      L.input.onDoor(); await F.run(() => false, 15);
      const r = { before, mode: L.mode, hailers: L.fares.hailers.length, waving: L.peds.peds.filter((p) => p.active && p.hail).length, state: L.fares.state };
      const v = L.vehicles[0]; L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor(); L.manualFrames(false); return r;
    });
    check(foot.mode === 'foot' && foot.hailers === 0 && foot.waving === 0 && foot.state === 'idle', `fares: on foot nobody hails (${foot.hailers} hailers, ${foot.waving} waving; ${foot.before} were waving at the auto)`);
    // hailers near the auto: someone by the road 22 m ahead starts waving (one arm up, facing the road, a pin over the head)
    const hail = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx, s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.cam.snap();
      const i = F.placeHailer(22); const n = await F.run(() => (L.fares.hailers.includes(i) && L.peds.peds[i].hail), 300);
      const hs = L.fares.hailers.map((j) => L.peds.peds[j]);
      return { i, n, count: hs.length, ok: hs.every((p) => p.active && p.hail && p.kind === 'stand' && !p.nohail && !p.punches && Math.hypot(p.x - L.phys.x, p.z - L.phys.z) <= 190),
        pins: [...document.querySelectorAll('.hail-pin')].filter((e) => !e.hidden).map((e) => e.textContent), state: L.fares.state };
    });
    await page.evaluate(() => window.__latur.manualFrames(false));
    await page.waitForFunction(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))), { timeout: 60000 });
    await page.screenshot({ path: join(v8, 'fares-hailer.png') });
    check(hail.i >= 0 && hail.n > 0 && hail.count >= 1 && hail.count <= 3 && hail.ok && hail.pins.length >= 1 && hail.pins[0] === 'रिक्षा!' && hail.state === 'hailing',
      `fares: ${hail.count} people wave the auto down (the one placed 22 m ahead after ${hail.n} frames), all standing, calm, in range; ${hail.pins.length} "${hail.pins[0]}" pin(s) on screen`);
    // pickup: stop next to him -> he leaves the street, a passenger sits on the rear seat, the trip card names a real place
    const pk = await page.evaluate(async (i) => {
      const L = window.__latur, F = window.__fx, p = L.peds.peds[i], look = { shirt: p.shirt, legs: p.legs, skin: p.skin };
      F.stopBeside(i); const n = await F.run(() => L.fares.state === 'carrying', 100); await F.run(() => false, 3);
      const T = L.fares.trip;
      return { n, look, pedActive: L.peds.peds.some((q) => q.active && q.shirt === look.shirt && q.legs === look.legs && q.skin === look.skin), // (his slot may already hold someone new)
         pax: L.fares.passenger, dest: T && T.dest.name, dist: T && T.dist, card: document.getElementById('trip-dest').textContent, cardShown: !document.getElementById('trip').hidden,
        fare: document.getElementById('trip-fare').textContent, bubble: L.bubble && L.bubble.text, marker: L.fares.markerVisible };
    }, hail.i);
    await page.evaluate(() => window.__latur.manualFrames(false));
    await sleep(1200);
    await page.screenshot({ path: join(v8, 'fares-trip.png') });
    check(pk.n > 0 && !pk.pedActive && pk.pax && pk.pax.visible && names.includes(pk.dest) && pk.dist >= 150 && pk.cardShown && pk.card.startsWith(pk.dest) && /₹\d+/.test(pk.fare) && pk.bubble && pk.bubble.includes(pk.dest) && pk.marker,
      `fares: stopped beside him -> passenger aboard (seated figure on the ${pk.pax && pk.pax.parent}), "${pk.bubble}"; trip card "${pk.card}" / "${pk.fare}"; drop marker shown`);
    // drop: put the auto at the drop point and stop -> paid fareFor(distance, time, bumps), wallet up by that, saved, he gets out and walks off
    const dr = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx, T = L.fares.trip, w1 = L.fares.wallet.rupees, d = T.dest;
      const r = L.roadAt(d.x, d.z); L.phys.place(r.x, r.z, L.phys.h); L.phys.vx = L.phys.vz = 0;
      const n = await F.run(() => L.fares.state === 'dropped', 60);
      const last = L.fares.last;
      let saved = null; try { saved = JSON.parse(localStorage.getItem('aaplaLatur.wallet.v1')); } catch {}
      return { n, w1, w2: L.fares.wallet.rupees, dist: last.dist, t: last.t, bumps: last.bumps, total: last.fare.total, saved, pop: L.pop && L.pop.text, x: L.phys.x, z: L.phys.z,
        out: L.peds.peds.filter((p) => p.active && p.nohail && Math.hypot(p.x - L.phys.x, p.z - L.phys.z) < 8).map((p) => ({ shirt: p.shirt, legs: p.legs, skin: p.skin, kind: p.kind,
          clear: Math.min(...L.phys.circles([]).map((c) => Math.hypot(p.x - c.x, p.z - c.z) - c.r - 0.32)) })), bubble: L.bubble && L.bubble.text, thanks: L.fares.TEXT.thanks, pax: L.fares.passenger };
    });
    await page.evaluate(() => window.__latur.manualFrames(false));
    await sleep(400);
    await page.screenshot({ path: join(v8, 'fares-paid.png') });
    const exp = fareFor(dr.dist, dr.t, dr.bumps);
    const back = dr.out.find((q) => q.shirt === pk.look.shirt && q.legs === pk.look.legs && q.skin === pk.look.skin);
    check(dr.n > 0 && dr.total === exp.total && dr.w2 - dr.w1 === exp.total && dr.saved && dr.saved.v === 1 && dr.saved.rupees === dr.w2 && dr.pop === `+₹${exp.total}` && dr.thanks.includes(dr.bubble) && !dr.pax,
      `fares: stopped at the drop point -> paid ₹${dr.total} (expected fareFor(${dr.dist.toFixed(0)} m, ${dr.t.toFixed(1)} s, ${dr.bumps} bumps) = ₹${exp.total}); wallet ₹${dr.w1} -> ₹${dr.w2}, saved (${JSON.stringify(dr.saved)}); "${dr.pop}", "${dr.bubble}"`);
    check(!!back && back.clear > 0, `fares: the passenger reappears beside the auto with the same look and walks off (${back ? back.kind : 'not found'}, ${back ? back.clear.toFixed(2) : '-'} m clear of the auto)`);
    // losing a fare: a new passenger, then getting out of the auto -> he gets out complaining, nothing paid
    const lost = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx; L.fares.cooldown(0);
      const p = await F.pickup(22); const w = L.fares.wallet.rupees;
      L.phys.vx = L.phys.vz = 0; L.input.onDoor(); await F.run(() => false, 3);
      const q = L.fares.lastLost;
      return { p, mode: L.mode, state: L.fares.state, w0: w, w1: L.fares.wallet.rupees, reason: q && q.reason, back: q && q.ped >= 0 && L.peds.peds[q.ped].active, bubble: L.bubble && L.bubble.text, complaint: L.fares.TEXT.complaint, pax: L.fares.passenger };
    });
    check(lost.p.took > 0 && lost.mode === 'foot' && lost.state === 'dropped' && lost.reason === 'door' && lost.w1 === lost.w0 && lost.back && lost.complaint.includes(lost.bubble) && !lost.pax,
      `fares: getting out with a passenger aboard loses the fare (wallet stays ₹${lost.w1}); he gets out: "${lost.bubble}"`);
    // no hailers on a motorbike (taken from traffic)
    const bike = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx, s = L.layout.spawn, fx = -Math.sin(s.heading), fz = -Math.cos(s.heading);
      for (const q of L.traffic.agents) if (q.active && Math.hypot(q.x - (s.x + fx * 30), q.z - (s.z + fz * 30)) < 20) q.active = false;
      const a = L.spawnAgentAt('bike', s.x + fx * 30, s.z + fz * 30); L.walker.place(a.x + Math.cos(a.yaw) * 2, a.z - Math.sin(a.yaw) * 2, 0); L.input.onDoor();
      L.fares.cooldown(0); F.placeHailer(22); await F.run(() => false, 30);
      const r = { mode: L.mode, type: L.veh.type, hailers: L.fares.hailers.length, waving: L.peds.peds.filter((p) => p.active && p.hail).length };
      L.phys.vx = L.phys.vz = 0; L.input.onDoor(); const v = L.vehicles[0]; L.walker.place(v.phys.x + 1.5, v.phys.z, 0); L.input.onDoor(); // back into the own auto
      return r;
    });
    check(bike.mode === 'drive' && bike.type === 'bike' && bike.hailers === 0 && bike.waving === 0, `fares: on a motorbike nobody hails (${bike.hailers})`);
    // a challan is paid from the wallet (and a passenger aboard gets out)
    const ch = await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx, P = L.police, s = L.layout.spawn;
      L.phys.place(s.x, s.z, s.heading); L.fares.cooldown(0);
      F.calmPolice(); const p = await F.pickup(22); L.fares.setWallet(300); document.getElementById('challan-wallet').textContent = '';
      L.phys.place(s.x, s.z, s.heading); L.cam.snap(); // where the police test above catches a stopped player (the passenger stays aboard)
      P.state = 'idle'; P.caughtT = 0; P.slowT = 0; for (const u of P.units) u.active = false; const c0 = P.challans;
      L.phys.vx = L.phys.vz = 0; P.spawnT = 0; P.setHeat(1.6);
      const info = () => ({ x: L.phys.x, z: L.phys.z, h: L.phys.h, speed: 0, circles: L.phys.circles([]) });
      // (the police sim sometimes leaves its units stuck on the way; then start the chase once more)
      for (let k = 0; k < 2 && P.challans === c0; k++) {
        if (k) { P.state = 'idle'; P.caughtT = 0; P.slowT = 0; for (const u of P.units) u.active = false; P.spawnT = 0; P.setHeat(1.6); }
        for (let i = 0; i < 30 * 120 && P.challans === c0; i++) { P.update(1 / 30, info(), L.peds.peds); if (i % 60 === 0) await new Promise((r) => setTimeout(r, 0)); }
      }
      const q = L.fares.lastLost;
      let saved = null; try { saved = JSON.parse(localStorage.getItem('aaplaLatur.wallet.v1')).rupees; } catch {}
      return { took: p.took, challans: P.challans - c0, fine: P.lastFine, rupees: L.fares.wallet.rupees, saved, line: document.getElementById('challan-wallet').textContent, state: L.fares.state, reason: q && q.reason, pax: L.fares.passenger };
    });
    await sleep(500);
    await page.screenshot({ path: join(v8, 'fares-challan.png') });
    check(ch.challans === 1 && ch.rupees === Math.max(0, 300 - ch.fine) && ch.saved === ch.rupees && ch.line.includes(String(Math.min(300, ch.fine))) && ch.took > 0 && ch.reason === 'challan' && !ch.pax,
      `fares: (${ch.challans} challan) a ₹${ch.fine} challan is paid from the wallet (₹300 -> ₹${ch.rupees}, floored at ₹0; card: "${ch.line}"); the passenger aboard got out unpaid`);
    // leave police and fares clean for what follows
    await page.evaluate(async () => {
      const L = window.__latur, F = window.__fx; for (let i = 0; i < 30 * 6; i++) L.police.update(1 / 30, { x: L.phys.x, z: L.phys.z, h: 0, speed: 0, circles: [] }, []);
      F.calmPolice(); L.police.spawnT = 0; document.getElementById('challan').hidden = true; L.fares.enabled = false; L.manualFrames(false);
    });
    void w0;
  }

  // ------------------------------------------------------------ top-down orientation (small map)
  const raw = JSON.parse(readFileSync(join(root, 'osm-raw', 'latur.json'), 'utf8'));
  const rawNodes = new Map(); for (const e of raw.elements) if (e.type === 'node') rawNodes.set(e.id, e);
  const rawPos = (nm) => { // node position, or mean of a way's nodes, straight from lat/lon
    const e = raw.elements.find((q) => q.tags && q.tags.name === nm && (q.type === 'node' || q.type === 'way'));
    if (e.type === 'node') return { lat: e.lat, lon: e.lon };
    const ns = e.nodes.map((id) => rawNodes.get(id)).filter(Boolean);
    return { lat: ns.reduce((a, n) => a + n.lat, 0) / ns.length, lon: ns.reduce((a, n) => a + n.lon, 0) / ns.length };
  };
  {
    await page.setViewport({ width: 1000, height: 1000 });
    await sleep(400);
    const half = await page.evaluate(() => { const L = window.__latur, g = L.landmark('Ganj Golai'); L.setTopDown(true, g.x, g.z, 720); return 720; });
    await sleep(2500);
    await page.screenshot({ path: join(shots, '03-topdown-small-map.png') });
    // node landmarks only (area landmarks use polygon centroids, not comparable to a vertex mean)
    const names = { 'Ambedkar Chowk': 'Ambedkar Chowk', 'Fruit Market': 'Fruit Market', 'Jagdamba Temple Golai': 'Jagdamba Temple Golai' };
    const pr = await page.evaluate((ns) => { const L = window.__latur, o = {}; for (const n of ns) { const l = L.landmark(n); o[n] = L.project(l.x, l.z); } o['Ganj Golai'] = L.project(0, 0); return o; }, Object.keys(names));
    const gmNode = raw.elements.find((q) => q.type === 'node' && q.tags && q.tags.name === 'Ganj Golai' && q.tags.amenity === 'marketplace');
    const gm = { lat: gmNode.lat, lon: gmNode.lon }; // the projection origin (game 0,0)
    const mPerDegLat = 111195, mPerDegLon = 111195 * Math.cos(gm.lat * Math.PI / 180);
    let maxErr = 0; const dirs = [];
    for (const [game, osm] of Object.entries(names)) {
      const p = rawPos(osm);
      const ex = 500 + ((p.lon - gm.lon) * mPerDegLon) / half * 500;     // east -> right
      const ey = 500 - ((p.lat - gm.lat) * mPerDegLat) / half * 500;     // north -> up
      const sx = pr[game].sx - pr['Ganj Golai'].sx + 500, sy = pr[game].sy - pr['Ganj Golai'].sy + 500;
      maxErr = Math.max(maxErr, Math.hypot(sx - ex, sy - ey));
      dirs.push(`${game} ${sx > 500 ? 'E' : 'W'}${sy < 500 ? 'N' : 'S'}`);
    }
    check(maxErr < 3, `small-map top-down matches raw lat/lon north-up, unmirrored (max error ${maxErr.toFixed(1)} px of 1000; ${dirs.join(', ')})`);
    await page.evaluate(() => { const L = window.__latur, g = L.landmark('Ganj Golai'); L.setTopDown(true, g.x, g.z, 120); });
    await sleep(1500);
    await page.screenshot({ path: join(shots, '04-topdown-ganj-golai.png') });
    await page.evaluate(() => window.__latur.setTopDown(false));
  }

  check(errors.length === 0, `no console errors on desktop${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
  check(external.length === 0, `no requests to external origins${external.length ? ': ' + external.slice(0, 3).join(', ') : ''}`);
  await page.close();

  await budget();

  // ------------------------------------------------------------ photo viewpoints (small map)
  await photoViews();

  // ------------------------------------------------------------ full city (?map=full)
  {
    console.log('Desktop full city (?map=full)');
    const F = await openPage({ width: 1280, height: 800 }, BASE + '?debug&map=full');
    const page = F.page;
    await sleep(1500);
    const pxF = await page.evaluate(() => window.__latur.pixelStats());
    check(pxF.distinctColours > 40, `full city: canvas not blank (${pxF.distinctColours} colour buckets)`);
    const g = await page.evaluate(() => window.__latur.landmark('Ganj Golai'));
  const B = await page.evaluate(() => window.__latur.map.bounds);
  const W = 1200, H = Math.round(W * (B.maxZ - B.minZ) / (B.maxX - B.minX));
  await page.setViewport({ width: W, height: H });
  await sleep(400);
  await page.evaluate((B) => window.__latur.setTopDown(true, (B.minX + B.maxX) / 2, (B.minZ + B.maxZ) / 2, (B.maxZ - B.minZ) / 2), B);
  await sleep(2500);
  await page.screenshot({ path: join(shots, '03-topdown-full-game.png') });
  const proj = await page.evaluate(() => {
    const L = window.__latur; const out = {};
    for (const n of ['Ganj Golai', 'Latur Railway Station', 'Vivekanand Chowk', 'Basveshwar Chowk', 'Rajiv Gandhi Chowk', 'Siddheshwar Ratneshwar Mandir']) { const l = L.landmark(n); out[n] = L.project(l.x, l.z); }
    return out;
  });
  const G = proj['Ganj Golai'];
  const rel = (n) => ({ dx: proj[n].sx - G.sx, dy: proj[n].sy - G.sy });
  const rs = rel('Latur Railway Station'), vc = rel('Vivekanand Chowk'), bc = rel('Basveshwar Chowk'), sm = rel('Siddheshwar Ratneshwar Mandir');
  check(rs.dx < 0 && rs.dy < 0, `top-down: Railway Station is up-left (NW) of Ganj Golai on screen (${rs.dx.toFixed(0)}, ${rs.dy.toFixed(0)} px)`);
  check(vc.dx > 0 && vc.dy < 0, `top-down: Vivekanand Chowk is up-right (NE) (${vc.dx.toFixed(0)}, ${vc.dy.toFixed(0)} px)`);
  check(bc.dy > 0, `top-down: Basveshwar Chowk is below (S) (${bc.dx.toFixed(0)}, ${bc.dy.toFixed(0)} px)`);
  check(sm.dy < 0 && sm.dx > 0, `top-down: Siddheshwar Mandir is N/NE (${sm.dx.toFixed(0)}, ${sm.dy.toFixed(0)} px)`);
  // Compare with the raw lat/lon reference: normalised screen positions must agree.
  const named = (nm) => raw.elements.find((e) => e.type === 'node' && e.tags && e.tags.name === nm);
  const lon0 = 76.535, lon1 = 76.615, lat0 = 18.370, lat1 = 18.430;
  let maxErr = 0;
  for (const nm of ['Latur Railway Station', 'Vivekanand Chowk', 'Basveshwar Chowk', 'Rajiv Gandhi Chowk', 'Siddheshwar Ratneshwar Mandir']) {
    const n = named(nm); const ux = (n.lon - lon0) / (lon1 - lon0), uy = (lat1 - n.lat) / (lat1 - lat0);
    const gx = proj[nm].sx / W, gy = proj[nm].sy / H;
    maxErr = Math.max(maxErr, Math.abs(ux - gx), Math.abs(uy - gy));
  }
  check(maxErr < 0.02, `top-down landmark positions match raw lat/lon (north-up, unmirrored) within ${(maxErr * 100).toFixed(2)}% of the frame`);
  await page.evaluate((x, z) => window.__latur.setTopDown(true, x, z, 260), g.x, g.z);
  await sleep(1500);
  await page.screenshot({ path: join(shots, '04b-topdown-ganj-golai-full.png') });

    const ref = await browser.newPage();
    await ref.setViewport({ width: 1000, height: Math.round(1000 * H / W) });
    await ref.setContent(`<html><body style="margin:0">${readFileSync(join(shots, 'reference-osm-northup.svg'), 'utf8')}</body></html>`);
    await ref.screenshot({ path: join(shots, '03b-reference-osm-northup.png') });
    await ref.close();
    // fares on the full city: a pickup at the spawn names a place from this map, and the drop pays
    {
      await page.setViewport({ width: 1280, height: 800 });
      const fc = await page.evaluate(async () => {
        const L = window.__latur, Fx = window.__fx, s = L.layout.spawn; L.setTopDown(false); Fx.calmPolice(); L.fares.enabled = true;
        L.phys.place(s.x, s.z, s.heading); L.cam.snap();
        const p = await Fx.pickup(22), T = L.fares.trip;
        const names = new Set([...L.layout.landmarks.map((l) => l.name), ...L.map.roads.map((r) => r.name).filter(Boolean)]);
        const out = { took: p.took, dest: T && T.dest.name, known: !!T && names.has(T.dest.name), dist: T && T.dist };
        if (T) { const w = L.fares.wallet.rupees, r = L.roadAt(T.dest.x, T.dest.z); L.phys.place(r.x, r.z, L.phys.h); await Fx.run(() => L.fares.state === 'dropped', 60); out.paid = L.fares.wallet.rupees - w; out.total = L.fares.last && L.fares.last.fare.total; }
        L.fares.enabled = false; L.manualFrames(false); return out;
      });
      check(fc.took > 0 && fc.known && fc.dist >= 150 && fc.paid > 0 && fc.paid === fc.total, `full city fares: picked up, to "${fc.dest}" (${(fc.dist || 0).toFixed(0)} m, a name from this map), paid ₹${fc.paid}`);
    }
    check(F.errors.length === 0, `no console errors on the full city${F.errors.length ? ': ' + F.errors.slice(0, 5).join(' | ') : ''}`);
    check(F.external.length === 0, 'no external requests on the full city');
    await page.close();
  }

  // ------------------------------------------------------------ phones
  for (const [label, vp, file] of [
    ['Phone portrait 390x844', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, '05-phone-portrait.png'],
    ['Phone landscape 844x390', { width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, '06-phone-landscape.png'],
  ]) {
    console.log(label);
    const P = await openPage(vp);
    const lay = await P.page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e || e.hidden || e.offsetParent === null && getComputedStyle(e).position !== 'fixed') return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
      return { touchShown: !document.getElementById('touch').hidden, gas: r('[data-ctl=gas]'), left: r('[data-ctl=left]'), right: r('[data-ctl=right]'), brake: r('[data-ctl=brake]'), reset: r('[data-ctl=reset]'), horn: r('[data-ctl=horn]'), door: r('[data-ctl=door]'), menuchip: r('#menu-chip'), heat: r('#heat'),
        mm: r('.minimap-wrap'), attr: r('.attribution'), speedo: r('#speedo'), place: r('#place'), title: r('.title-card'), rchip: r('#radio-chip'), wallet: r('#wallet'), intro: r('#intro') };
    });
    check(lay.touchShown, 'touch controls shown on touch device');
    const ov = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const btns = ['gas', 'left', 'right', 'brake', 'reset', 'horn', 'door', 'menuchip', 'rchip', 'heat']; // quality / sound sit in the menu on phones
    const hits = [];
    for (const k of btns) for (const o of ['mm', 'attr', 'speedo', 'place', 'title']) if (ov(lay[k], lay[o])) hits.push(`${k}/${o}`);
    for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) if (ov(lay[btns[i]], lay[btns[j]])) hits.push(`${btns[i]}/${btns[j]}`);
    check(hits.length === 0, `touch buttons do not cover minimap, attribution, speed or labels${hits.length ? ': ' + hits.join(', ') : ''}`);
    // fares HUD: wallet chip and intro card (on load), and the trip card while carrying a passenger
    {
      const others = ['gas', 'left', 'right', 'brake', 'reset', 'horn', 'door', 'menuchip', 'rchip', 'heat', 'mm', 'attr', 'speedo', 'place', 'title'];
      const fh = [];
      for (const k of ['wallet', 'intro']) for (const o of others) if (ov(lay[k], lay[o])) fh.push(`${k}/${o}`);
      const trip = await P.page.evaluate(async () => {
        const L = window.__latur, F = window.__fx; F.calmPolice(); L.fares.enabled = true; L.fares.cooldown(0);
        const p = await F.pickup(22); await F.run(() => false, 3);
        const r = (s) => { const e = document.querySelector(s); if (!e || e.closest('[hidden]')) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
        const out = { took: p.took, trip: r('#trip'), wallet: r('#wallet'), rchip: r('#radio-chip'), dest: L.fares.trip && L.fares.trip.dest.name };
        L.manualFrames(false); return out;
      });
      for (const o of others) if (ov(trip.trip, lay[o]) || (o === 'rchip' && ov(trip.trip, trip.rchip))) fh.push(`trip/${o}`);
      if (ov(trip.trip, trip.wallet)) fh.push('trip/wallet');
      const inV = (b) => b && b.x >= 0 && b.y >= 0 && b.x + b.w <= vp.width + 0.5 && b.y + b.h <= vp.height + 0.5;
      check(lay.wallet && lay.intro && trip.took > 0 && trip.trip && fh.length === 0 && inV(lay.wallet) && inV(lay.intro) && inV(trip.trip),
        `fares HUD: wallet chip, intro card and trip card ("${trip.dest}") on screen, clear of the minimap, heat meter, chips, place card, speed dial and touch controls${fh.length ? ': ' + fh.join(', ') : ''}`);
      await P.page.screenshot({ path: join(shots, 'golai', `fares-${file.replace('.png', '')}.png`) });
      await P.page.evaluate(async () => { const L = window.__latur, F = window.__fx; L.input.onDoor(); await F.run(() => false, 2); L.input.onDoor(); L.fares.enabled = false; L.manualFrames(false); const s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.cam.snap(); });
    }
    const inView = (b) => b && b.x >= 0 && b.y >= 0 && b.x + b.w <= vp.width + 0.5 && b.y + b.h <= vp.height + 0.5;
    check(btns.every((k) => inView(lay[k])) && inView(lay.attr) && inView(lay.mm), 'all controls, minimap and attribution are inside the viewport');
    const a0 = await st(P.page);
    const gx = lay.gas.x + lay.gas.w / 2, gy = lay.gas.y + lay.gas.h / 2;
    await P.page.touchscreen.touchStart(gx, gy);
    const t0 = Date.now(); let a1 = a0;
    while (Date.now() - t0 < 15000) { a1 = await st(P.page); if (Math.hypot(a1.x - a0.x, a1.z - a0.z) > 6) break; await sleep(100); }
    await P.page.screenshot({ path: join(shots, file) });
    check(Math.hypot(a1.x - a0.x, a1.z - a0.z) > 6, `touch on GO drives the auto (${Math.hypot(a1.x - a0.x, a1.z - a0.z).toFixed(1)} m)`);
    await P.page.touchscreen.touchEnd();
    // two fingers: GO + LEFT together (multi-touch steer)
    const cdp = await P.page.createCDPSession();
    const tp = (b, id) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, id });
    const h0 = (await st(P.page)).h;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(lay.gas, 0), tp(lay.left, 1)] });
    let h1 = h0; const t1 = Date.now();
    while (Date.now() - t1 < 10000) { h1 = (await st(P.page)).h; if (h1 - h0 > 0.3) break; await sleep(100); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(h1 - h0 > 0.3, `multi-touch GO + LEFT steers left (heading +${(h1 - h0).toFixed(2)} rad)`);
    // brake button slows the auto down
    const v0 = (await st(P.page)).v;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(lay.brake, 2)] });
    let v1 = v0; const t2 = Date.now();
    while (Date.now() - t2 < 8000) { v1 = (await st(P.page)).v; if (v1 < 0.5) break; await sleep(100); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(v0 > 1 && v1 < 0.5, `touch BRAKE slows from ${(v0 * 3.6).toFixed(0)} to ${(v1 * 3.6).toFixed(0)} km/h`);

    // touch: door button gets out and back in, horn button honks
    {
      const cdp2 = await P.page.createCDPSession();
      const tap = async (b) => { const t = [{ x: b.x + b.w / 2, y: b.y + b.h / 2, id: 7 }]; await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: t }); await sleep(80); await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(250); };
      await P.page.evaluate(() => { const L = window.__latur, s = L.layout.spawn; L.phys.place(s.x, s.z, s.heading); L.phys.vx = L.phys.vz = 0; });
      await sleep(300);
      await tap(lay.door); const m1 = await P.page.evaluate(() => window.__latur.mode);
      await tap(lay.door); const m2 = await P.page.evaluate(() => window.__latur.mode);
      const h0 = await P.page.evaluate(() => window.__latur.hornCount); await tap(lay.horn); const h1 = await P.page.evaluate(() => window.__latur.hornCount);
      check(m1 === 'foot' && m2 === 'drive' && h1 === h0 + 1, `touch: door button gets out (${m1}) and back in (${m2}); horn button honks`);
      // touch: take a motorbike from traffic with the door button
      await tap(lay.door);
      await P.page.evaluate(() => { const L = window.__latur, s = L.layout.spawn, fx = -Math.sin(s.heading), fz = -Math.cos(s.heading); for (const q of L.traffic.agents) if (q.active && Math.hypot(q.x - (s.x + fx * 30), q.z - (s.z + fz * 30)) < 20) q.active = false; const a = L.spawnAgentAt('bike', s.x + fx * 30, s.z + fz * 30); L.walker.place(a.x + Math.cos(a.yaw) * 2, a.z - Math.sin(a.yaw) * 2, 0); });
      await tap(lay.door);
      const tk = await P.page.evaluate(() => ({ mode: window.__latur.mode, type: window.__latur.veh.type }));
      check(tk.mode === 'drive' && tk.type === 'bike', `touch: the door button takes a traffic motorbike (${tk.type})`);
      if (file.includes('portrait')) await P.page.screenshot({ path: join(shots, 'golai', 'phone-portrait-life.png') });
    }
    check(P.errors.length === 0, `no console errors (${label})${P.errors.length ? ': ' + P.errors.slice(0, 3).join(' | ') : ''}`);
    await P.page.close();
  }
  }
} catch (e) {
  console.error(e); fails++;
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll checks passed');
process.exit(fails ? 1 : 0);
