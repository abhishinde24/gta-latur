// Headless checks for the Radio panel (game/js/radio.js), using the locally
// installed Google Chrome via puppeteer-core (same launch as verify.mjs).
// Usage (from tools/):  node verify-radio.mjs
// Serves game/ on port 8123 (python3 -m http.server), runs the checks, writes
// screenshots/radio-panel-v2-desktop-yt.png, radio-panel-v2-phone-*.png and
// radio-phone-start.png (panel hidden at start), stops the server.
// Network to YouTube may be blocked in headless, so this asserts the DOM and the
// requested URLs, not actual playback.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import puppeteer from 'puppeteer-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shots = join(root, 'screenshots');
mkdirSync(shots, { recursive: true });
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 8123;
const BASE = `http://127.0.0.1:${PORT}/`;
const LIST = 'PLgObA3pAqvOh87Z03QG8Z4xE-uqlAWSBy';
const YT = /(^|\.)(youtube\.com|youtube-nocookie\.com|ytimg\.com|googlevideo\.com|youtu\.be)$/;

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// A 1 s silent WAV for the "Play my song" check (never leaves this machine).
function silentWav() {
  const sr = 8000, n = sr, buf = Buffer.alloc(44 + n);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr, 28);
  buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34); buf.write('data', 36); buf.writeUInt32LE(n, 40); buf.fill(128, 44);
  const p = join(tmpdir(), 'aapla-radio-test.wav'); writeFileSync(p, buf); return p;
}

const server = spawn('node', [join(root, 'tools', 'serve.mjs'), String(PORT)], { stdio: 'ignore' }); // range-capable (seeking)
let browser;
try {
  let up = false;
  for (let i = 0; i < 50 && !up; i++) { try { up = (await fetch(BASE)).ok; } catch {} if (!up) await sleep(100); }
  if (!up) throw new Error(`server on ${PORT} did not start (port busy?)`);
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required'],
  });

  async function openPage(viewport, { offline = false, br = browser } = {}) {
    const page = await br.newPage();
    const errors = [], yt = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push({ text: m.text(), url: (m.location() || {}).url || '' }); });
    page.on('pageerror', (e) => errors.push({ text: String(e), url: String(e.stack || '') }));
    page.on('request', (r) => { try { if (YT.test(new URL(r.url()).hostname)) yt.push(r.url()); } catch {} });
    await page.setViewport(viewport);
    await page.goto(BASE + '?debug', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__latur && document.getElementById('loading') === null, { timeout: 120000 });
    // record what the YouTube embed itself reports (player state), independent of radio.js bookkeeping
    await page.evaluate(() => {
      window.__ytStates = [];
      window.addEventListener('message', (e) => {
        if (!/youtube/.test(e.origin)) return;
        let d = e.data; try { if (typeof d === 'string') d = JSON.parse(d); } catch { return; }
        const i = d && d.info; const st = d && d.event === 'onStateChange' ? (i && typeof i === 'object' ? i.playerState : i) : (i && i.playerState);
        if (typeof st === 'number') window.__ytStates.push({ st, t: performance.now() });
      });
    });
    if (offline) await page.setOfflineMode(true);
    return { page, errors, yt };
  }
  const rect = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const visible = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return !el.closest('[hidden]') && s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.99 && r.width > 0 && r.height > 0; });
  const radioErrors = (errors) => errors.filter((e) => /radio\.js/.test(e.text + ' ' + e.url));

  const radioState = (page) => page.evaluate(() => {
    const r = window.__latur.radio, c = document.getElementById('radio-chip');
    return { fm: r.fmPlaying, yt: r.ytPlaying, playing: r.playing, open: r.isOpen, idx: r.idx, pos: r.pos, order: r.order.slice(), t: r.fm.currentTime, src: r.fm.src,
      chipOn: c.classList.contains('on'), chipText: c.textContent, song: document.getElementById('radio-song').textContent };
  });

  // ---------- desktop ----------
  console.log('desktop 1280x800');
  const D = await openPage({ width: 1280, height: 800 });
  await sleep(1500);
  check(D.yt.length === 0, `(a) no YouTube / ytimg requests before the first tap (${D.yt.length})`);
  check(await D.page.$('#radio-iframe') === null, '(a) no iframe exists before the first tap');
  check(!(await visible(D.page, '#radio')), 'hidden by default: panel not visible at start (desktop)');
  let st = await radioState(D.page);
  // (this Chrome runs with --autoplay-policy=no-user-gesture-required, so Latur FM may already be
  // playing here; in a real browser play() is blocked until the first gesture, which the kicker handles)
  check(st.chipText.includes('Radio') && st.chipOn === st.playing && st.chipText.includes('♪') === st.playing && !st.open,
    `chip shows Radio and its on / ♪ state matches playback at start, panel closed (${st.chipText}, playing=${st.playing})`);
  // keys typed while a panel form control has focus must not reach the game's window listener
  await D.page.evaluate(() => { window.__keysAtWindow = 0; window.addEventListener('keydown', () => window.__keysAtWindow++); });

  // first gesture anywhere (not the chip): Latur FM starts, panel stays hidden
  await D.page.mouse.click(640, 420);
  await sleep(1500);
  for (let i = 0; i < 16 && !((st = await radioState(D.page)).fm && st.t > 0.3); i++) await sleep(500); // slow disk / busy machine
  check(st.fm && st.t > 0.3 && st.src.includes('/music/'), `first gesture starts Latur FM (${st.song}, t=${st.t.toFixed(1)}s)`);
  check(!st.open && !(await visible(D.page, '#radio')), 'first gesture: panel still hidden');
  check(st.chipOn && st.chipText.includes('♪'), `chip shows playing state while hidden (class on, "${st.chipText}")`);
  check(st.idx === st.order[0] && st.pos === 0, `Latur FM starts at the first song of the shuffled order (idx ${st.idx}, order ${st.order})`);
  check(D.yt.length === 0 && await D.page.$('#radio-iframe') === null, 'Latur FM: still no YouTube requests or iframe');

  // chip shows / hides; hiding keeps FM playing
  await D.page.click('#radio-chip'); await sleep(300);
  check(await visible(D.page, '#radio'), '(b) chip tap shows the panel');
  await D.page.click('#radio-chip'); await sleep(800);
  st = await radioState(D.page);
  check(!(await visible(D.page, '#radio')) && st.fm && st.chipOn, 'second chip tap hides the panel, Latur FM still playing, chip still on');
  await D.page.click('#radio-chip'); await sleep(300);
  check(await visible(D.page, '#radio'), 'chip tap shows it again');
  await D.page.click('#radio-close'); await sleep(800);
  st = await radioState(D.page);
  check(!(await visible(D.page, '#radio')) && st.fm, '✕ hides the panel, Latur FM still playing');
  // keys still drive the game with the panel closed
  await D.page.keyboard.press('KeyW');
  check(await D.page.evaluate(() => window.__keysAtWindow) >= 1, 'with the panel closed, keys reach the game');
  await D.page.click('#radio-chip'); await sleep(300);

  await D.page.click('#radio-next'); await sleep(1500);
  st = await radioState(D.page);
  check(st.idx === st.order[1] && st.pos === 1 && st.fm, `Latur FM: ⏭ plays the next song in the shuffled order (idx ${st.idx})`);
  await D.page.evaluate(() => { const s = document.getElementById('radio-seek'); s.value = 500; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await sleep(1500);
  const fm3 = await D.page.evaluate(() => { const a = window.__latur.radio.fm; return { t: a.currentTime, d: a.duration }; });
  check(fm3.d > 0 && fm3.t > fm3.d * 0.4, `Latur FM: seek to the middle works (${fm3.t.toFixed(0)}/${fm3.d.toFixed(0)}s)`);
  await D.page.click('#radio-prev'); await sleep(500);
  st = await radioState(D.page);
  check(st.idx === st.order[1] && st.t < 3, 'Latur FM: ⏮ more than 5 s in restarts the song');
  await D.page.click('#radio-prev'); await sleep(800);
  st = await radioState(D.page);
  check(st.idx === st.order[0] && st.pos === 0, 'Latur FM: ⏮ again goes back one song in the shuffled order');
  await D.page.click('#radio-play'); await sleep(300);
  st = await radioState(D.page);
  check(!st.fm && !st.chipOn && !st.chipText.includes('♪') && await D.page.$eval('#radio-play', (b) => b.textContent.includes('Play')), 'Latur FM: ⏸ pauses, chip loses on / ♪');

  // ---- shuffle logic (Latur FM), driven directly with playback stubbed out ----
  const sh = await D.page.evaluate(() => {
    const r = window.__latur.radio, n = r.songs.length, saved = { songs: r.songs, started: r.fmStarted, idx: r.idx, order: r.order, pos: r.pos };
    r._fmLoad = function (i) { this.idx = i; };
    const perm = (a) => a.length === n && new Set(a).size === n && a.every((x) => x >= 0 && x < n);
    let cyclesOk = true, repeats = 0, nonIdentity = 0, firsts = new Set(), prevOk = true;
    for (let trial = 0; trial < 30; trial++) {
      r.fmStarted = false; r._reshuffle(-1);
      if (r.order.some((x, i) => x !== i)) nonIdentity++;
      const seq = [];
      r._fmStep(1); seq.push(r.idx); // first play = current pick
      firsts.add(seq[0]);
      for (let k = 1; k < 3 * n; k++) { r._fmStep(1); seq.push(r.idx); }
      for (let c = 0; c < 3; c++) if (!perm(seq.slice(c * n, c * n + n))) cyclesOk = false;
      for (let k = 1; k < seq.length; k++) if (seq[k] === seq[k - 1]) repeats++;
      // prev walks back through the order and wraps without reshuffling
      const ord = r.order.slice(); r.pos = 0; r.idx = ord[0];
      r._fmStep(-1); if (r.idx !== ord[n - 1] || r.pos !== n - 1 || r.order.join() !== ord.join()) prevOk = false;
      r._fmStep(-1); if (n > 1 && r.idx !== ord[n - 2]) prevOk = false;
    }
    // 1 song and 0 songs
    r.songs = [saved.songs[0]]; r.fmStarted = false; r._reshuffle(-1);
    const one = []; for (let k = 0; k < 4; k++) { r._fmStep(1); one.push(r.idx); }
    r._fmStep(-1); one.push(r.idx);
    let zeroOk = true;
    try { r.songs = []; r._reshuffle(-1); r._fmStep(1); r._fmStep(-1); } catch { zeroOk = false; }
    delete r._fmLoad;
    Object.assign(r, { songs: saved.songs, fmStarted: saved.started, idx: saved.idx, order: saved.order, pos: saved.pos });
    return { n, cyclesOk, repeats, nonIdentity, firsts: firsts.size, prevOk, one: one.join(), zeroOk };
  });
  check(sh.n >= 2, `shuffle: playlist has ${sh.n} songs`);
  check(sh.cyclesOk, 'shuffle: every full cycle plays each song exactly once (30 trials x 3 cycles)');
  check(sh.repeats === 0, `shuffle: no immediate repeat, including across reshuffles (${sh.repeats})`);
  check(sh.nonIdentity > 0 && sh.firsts > 1, `shuffle: order is not always 0..n-1 (${sh.nonIdentity}/30 differ; ${sh.firsts} different first songs)`);
  check(sh.prevOk, 'shuffle: ⏮ walks back through the order and wraps without reshuffling');
  check(sh.one === '0,0,0,0,0' && sh.zeroOk, `shuffle: 1 song repeats itself (${sh.one}); 0 songs does not throw`);

  // switch to the YouTube station: only now does the embed load
  await D.page.evaluate(() => { const r = window.__latur.radio, orig = r._post.bind(r); window.__ytLog = []; r._post = (o) => { window.__ytLog.push(o); orig(o); }; });
  await D.page.click('#radio-st-yt');
  await sleep(2500);
  const fr = await rect(D.page, '#radio-iframe');
  check(fr.w >= 200 && fr.h >= 200, `(b) player iframe is at least 200x200 (${fr.w}x${fr.h})`);
  check(await visible(D.page, '#radio-iframe'), '(b) player iframe is visible and fully opaque');
  const src = await D.page.$eval('#radio-iframe', (f) => f.src);
  check(src.startsWith('https://www.youtube-nocookie.com/embed/') && src.includes(`list=${LIST}`) && src.includes('enablejsapi=1') && src.includes('playsinline=1'),
    '(b) iframe src is the youtube-nocookie embed with the list id');
  check(D.yt.some((u) => u.includes(LIST)), `(b) the embed URL with the list id was requested (${D.yt.length} YouTube requests after tap)`);
  // nothing in the panel sits on top of the player: the element at its centre and corners is the iframe
  const covered = await D.page.evaluate(() => {
    const f = document.getElementById('radio-iframe'); const r = f.getBoundingClientRect();
    const pts = [[r.x + r.width / 2, r.y + r.height / 2], [r.x + 4, r.y + 4], [r.right - 4, r.y + 4], [r.x + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]];
    return pts.filter(([x, y]) => document.elementFromPoint(x, y) !== f).length;
  });
  check(covered === 0, '(b) nothing overlays the player');
  check(await D.page.$eval('#radio-hint', (h) => h.textContent), '▶ hint present: ' + await D.page.$eval('#radio-hint', (h) => h.textContent));
  await D.page.screenshot({ path: join(shots, 'radio-panel-v2-desktop-yt.png') });

  // setShuffle is sent once the embed answers, without dropping a queued command
  for (let i = 0; i < 16 && !(await D.page.evaluate(() => window.__latur.radio.ytReady)); i++) await sleep(500);
  const ytLive = await D.page.evaluate(() => window.__latur.radio.ytReady);
  if (!ytLive) {
    // YouTube unreachable from headless: simulate the embed's first answer (with a command queued)
    await D.page.evaluate(() => {
      const r = window.__latur.radio, f = document.getElementById('radio-iframe');
      r._pending = { func: 'playVideo', args: [] };
      window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'initialDelivery', info: {} }), origin: 'https://www.youtube-nocookie.com', source: f.contentWindow }));
    });
  }
  const ylog = await D.page.evaluate(() => window.__ytLog.filter((o) => o.event === 'command').map((o) => o.func + JSON.stringify(o.args)));
  const si = ylog.indexOf('setShuffle[true]');
  check(si >= 0, `YouTube: setShuffle [true] sent when the embed answers (${ytLive ? 'live YouTube' : 'simulated answer, YouTube unreachable'}; commands: ${ylog.slice(0, 4).join(' ')})`);
  if (!ytLive) check(ylog.indexOf('playVideo[]') > si, 'YouTube: the queued command is still sent after setShuffle');

  // Play my song: object URL, plays locally, counts as "playing"
  const [fileInput] = await Promise.all([D.page.$('#radio-file')]);
  await fileInput.uploadFile(silentWav());
  await sleep(800);
  const fileState = await D.page.evaluate(() => ({ src: document.getElementById('radio-audio').src, playing: window.__latur.radio.playing }));
  check(fileState.src.startsWith('blob:'), '"Play my song" uses a local object URL');
  check(fileState.playing === true, 'onPlayingChange/playing is true while the local file plays');
  await D.page.focus('#radio-file');
  const k0 = await D.page.evaluate(() => window.__keysAtWindow);
  await D.page.keyboard.press('KeyW');
  check(await D.page.evaluate(() => window.__keysAtWindow) === k0, 'keys pressed in the panel file input do not reach the game');
  await D.page.focus('canvas#scene').catch(() => {});
  await D.page.evaluate(() => document.activeElement && document.activeElement.blur());

  await D.page.click('#radio-dock');
  await sleep(300);
  const dr = await rect(D.page, '#radio-iframe');
  check(await D.page.$eval('#radio', (p) => p.classList.contains('docked')) && dr.w >= 200 && dr.h >= 200 && await visible(D.page, '#radio-iframe'),
    `docked player still visible and at least 200x200 (${dr.w}x${dr.h})`);

  // hiding with the YouTube station selected: YouTube is paused and stays not playing
  await D.page.evaluate(() => { window.__ytLog.length = 0; });
  await D.page.click('#radio-close');
  await sleep(2000);
  const yh = await D.page.evaluate(() => { const r = window.__latur.radio; return { yt: r.ytPlaying, open: r.isOpen, sent: window.__ytLog.some((o) => o.func === 'pauseVideo') || (r._pending && r._pending.func === 'pauseVideo') }; });
  check(!(await visible(D.page, '#radio')), '(c) ✕ hides the panel (YouTube station)');
  check(!yh.yt && yh.sent, `(c) hiding with the YouTube station selected pauses YouTube (ytPlaying=${yh.yt}, pauseVideo sent=${yh.sent})`);
  // reopening keeps the same player (no second iframe)
  await D.page.click('#radio-chip'); await sleep(200);
  check(await D.page.$$eval('iframe#radio-iframe', (l) => l.length) === 1 && await visible(D.page, '#radio'), 'reopen shows the same single player');
  await D.page.click('#radio-close');
  const re = radioErrors(D.errors);
  check(re.length === 0, `(d) no console errors from radio.js (${re.length})`);
  if (D.errors.length) console.log('   other console errors (not radio.js):', D.errors.map((e) => e.text.slice(0, 120)));
  await D.page.close();

  // ---------- phones ----------
  for (const [label, vp] of [['phone portrait 390x844', { width: 390, height: 844 }], ['phone landscape 844x390', { width: 844, height: 390 }]]) {
    console.log(label);
    const P = await openPage({ ...vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await sleep(800);
    check(P.yt.length === 0, `(a) ${label}: no YouTube requests before the tap`);
    check(!(await visible(P.page, '#radio')), `${label}: hidden by default, panel not visible at start`);
    if (label.startsWith('phone portrait')) await P.page.screenshot({ path: join(shots, 'radio-phone-start.png') });
    const touchBtns = await P.page.$$eval('#touch [data-ctl]', (l) => l.map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.ctl, x: r.x, y: r.y, w: r.width, h: r.height }; }).filter((r) => r.w > 0));
    check(touchBtns.length >= 5, `${label}: touch controls are shown (${touchBtns.length})`);
    // fares HUD (wallet chip, intro card on load) clear of the touch controls and the other HUD
    {
      const fh = [];
      for (const sel of ['#wallet', '#intro']) {
        if (!(await visible(P.page, sel))) { fh.push(sel + ' not shown'); continue; }
        const r = await rect(P.page, sel);
        for (const b of touchBtns) if (overlap(r, b)) fh.push(`${sel}/${b.id}`);
        for (const o of ['#quality-chip', '#mute-chip', '#radio-chip', '#heat', '.minimap-wrap', '#place', '#speedo', '.attribution']) { const q = await rect(P.page, o); if (q.w && overlap(r, q)) fh.push(`${sel}/${o}`); }
      }
      check(fh.length === 0, `${label}: fares wallet chip and intro card clear of touch controls and HUD${fh.length ? ' (' + fh.join(', ') + ')' : ''}`);
    }
    if (label.startsWith('phone portrait')) {
      // first tap on the game (not the chip): FM plays, panel stays hidden
      await P.page.touchscreen.tap(vp.width / 2, vp.height * 0.4);
      await sleep(1500);
      const s1 = await radioState(P.page);
      check(s1.fm && !s1.open && !(await visible(P.page, '#radio')) && s1.chipOn, `${label}: first tap starts Latur FM with the panel hidden, chip on`);
      await P.page.tap('#radio-chip'); await sleep(300);
    } else {
      // first tap on the chip itself: shows the panel and starts FM
      await P.page.tap('#radio-chip'); await sleep(1500);
      check((await radioState(P.page)).fm, `${label}: Latur FM plays on a chip tap as the first gesture`);
    }
    // chip is checked in its widest ("📻 Radio ♪") state
    const chip = await rect(P.page, '#radio-chip');
    check(chip.x >= 0 && chip.y >= 0 && chip.x + chip.w <= vp.width, `${label}: chip with ♪ fully on screen`);
    const hit = touchBtns.filter((b) => overlap(chip, b)).map((b) => b.id);
    check(hit.length === 0, `(e) ${label}: radio chip does not overlap touch controls${hit.length ? ' (hits ' + hit.join(',') + ')' : ''}`);
    const hud = [];
    for (const sel of ['#quality-chip', '#mute-chip', '#heat', '.minimap-wrap', '#wallet']) { const r = await rect(P.page, sel); if (r.w && overlap(chip, r)) hud.push(sel); }
    check(hud.length === 0, `${label}: radio chip (with ♪) does not overlap other HUD${hud.length ? ' (' + hud.join(',') + ')' : ''}`);
    check(await visible(P.page, '#radio'), `${label}: chip tap shows the panel`);
    const pp = await rect(P.page, '#radio');
    const pc = touchBtns.filter((b) => overlap(pp, b)).map((b) => b.id);
    check(pc.length === 0 && pp.y >= 0 && pp.y + pp.h <= vp.height, `${label}: Latur FM panel on screen, clear of touch controls${pc.length ? ' (covers ' + pc.join(',') + ')' : ''}`);
    if (label.startsWith('phone portrait')) await P.page.screenshot({ path: join(shots, 'radio-panel-v2-phone-fm.png') });
    await P.page.tap('#radio-chip'); await sleep(600);
    const s2 = await radioState(P.page);
    check(!(await visible(P.page, '#radio')) && s2.fm, `${label}: second chip tap hides the panel, Latur FM keeps playing`);
    await P.page.tap('#radio-chip'); await sleep(300);
    await P.page.tap('#radio-st-yt');
    await sleep(2500);
    const fr2 = await rect(P.page, '#radio-iframe');
    check(await visible(P.page, '#radio') && fr2.w >= 200 && fr2.h >= 200, `${label}: panel open, player ${fr2.w}x${fr2.h}`);
    const panel = await rect(P.page, '#radio');
    check(fr2.x >= 0 && fr2.y >= 0 && fr2.x + fr2.w <= vp.width && fr2.y + fr2.h <= vp.height, `${label}: player fully on screen`);
    const ph = touchBtns.filter((b) => overlap(panel, b)).map((b) => b.id);
    check(ph.length === 0, `${label}: open panel does not cover touch controls${ph.length ? ' (covers ' + ph.join(',') + ')' : ''}`);
    if (label.startsWith('phone portrait')) await P.page.screenshot({ path: join(shots, 'radio-panel-v2-phone-yt.png') });
    await P.page.tap('#radio-dock'); await sleep(300);
    const dk = await rect(P.page, '#radio'); const dkf = await rect(P.page, '#radio-iframe');
    const dh = touchBtns.filter((b) => overlap(dk, b)).map((b) => b.id);
    check(dkf.w >= 200 && dkf.h >= 200 && dh.length === 0, `${label}: docked player ${dkf.w}x${dkf.h}, clear of touch controls${dh.length ? ' (covers ' + dh.join(',') + ')' : ''}`);
    const everPlayed = await P.page.evaluate(() => window.__ytStates.some((x) => x.st === 1 || x.st === 3));
    await P.page.tap('#radio-close'); await sleep(1500);
    const tHide = await P.page.evaluate(() => performance.now());
    await sleep(2500);
    const after = await P.page.evaluate((t0) => { const l = window.__ytStates; const last = l.length ? l[l.length - 1].st : null; return { last, playingAfter: l.some((x) => x.t > t0 && (x.st === 1 || x.st === 3)) }; }, tHide);
    check(!(await visible(P.page, '#radio')) && !(await radioState(P.page)).yt, `(c) ${label}: ✕ hides the panel, radio reports YouTube not playing`);
    check(!after.playingAfter && after.last !== 1 && after.last !== 3,
      `(c) ${label}: the embed itself reports not playing after hide (embed had played: ${everPlayed}; last state ${after.last})`);
    const re2 = radioErrors(P.errors);
    check(re2.length === 0, `(d) ${label}: no console errors from radio.js (${re2.length})`);
    await P.page.close();
  }

  // ---------- real autoplay policy: audio blocked until a user gesture ----------
  const strict = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=user-gesture-required'],
  });
  try {
    for (const [label, vp, phone] of [['strict autoplay desktop', { width: 1280, height: 800 }, false],
      ['strict autoplay phone portrait', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, true]]) {
      console.log(label);
      const S = await openPage(vp, { br: strict });
      await sleep(1500);
      let s0 = await radioState(S.page);
      check(!s0.open && !s0.playing && !s0.chipOn && !s0.chipText.includes('♪'), `${label}: before any input, panel hidden, nothing playing, chip plain (${s0.chipText})`);
      if (phone) await S.page.touchscreen.tap(vp.width / 2, vp.height * 0.4); else await S.page.mouse.click(640, 420);
      await sleep(1500);
      for (let i = 0; i < 16 && !((s0 = await radioState(S.page)).fm && s0.t > 0.3); i++) await sleep(500);
      check(s0.fm && s0.t > 0.3, `${label}: one ${phone ? 'tap' : 'click'} on the game starts Latur FM (t=${s0.t.toFixed(1)}s)`);
      check(!s0.open && !(await visible(S.page, '#radio')) && s0.chipOn && s0.chipText.includes('♪'), `${label}: panel still hidden, chip on with ♪`);
      check(radioErrors(S.errors).length === 0, `(d) ${label}: no console errors from radio.js`);
      await S.page.close();
    }
  } finally { await strict.close(); }

  // ---------- offline ----------
  console.log('offline');
  const O = await openPage({ width: 1280, height: 800 }, { offline: true });
  await O.page.click('#radio-chip');
  await sleep(1200);
  // (setOfflineMode also cuts the local server, so Latur FM can't stream here; offline the game itself wouldn't load either)
  await O.page.click('#radio-st-yt');
  await sleep(800);
  check(await visible(O.page, '.radio-offline'), 'offline: the friendly offline note is shown');
  const ofr = await rect(O.page, '#radio-iframe');
  check(ofr.w >= 200 && ofr.h >= 200, 'offline: player area keeps its size (note sits below it)');
  check(await O.page.evaluate(() => !!window.__latur.phys), 'offline: game still running');
  check(radioErrors(O.errors).length === 0, '(d) offline: no console errors from radio.js');
  await O.page.close();
} catch (e) {
  console.log('FAIL  ' + (e && e.stack || e)); fails++;
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(fails ? `\n${fails} check(s) FAILED` : '\nall radio checks passed');
process.exit(fails ? 1 : 0);
