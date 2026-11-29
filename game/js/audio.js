// Procedural WebAudio: auto-rickshaw engine putter and a two-tone horn.
// The AudioContext is only created on the first user gesture. Mute is
// remembered in localStorage (try/catch).
const KEY = 'aaplaLatur.muted';
const VOL_KEY = 'aaplaLatur.volume';
const BASE_GAIN = 0.6;

export class Sound {
  constructor() {
    this.ctx = null;
    try { this.muted = localStorage.getItem(KEY) === '1'; } catch { this.muted = false; }
    this.volume = 1;
    try { const v = parseFloat(localStorage.getItem(VOL_KEY)); if (Number.isFinite(v) && v >= 0 && v <= 1) this.volume = v; } catch { /* storage blocked */ }
    this.started = false;
    const unlock = () => { this._start(); };
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlock, { once: false, passive: true });
    this._unlock = unlock;
  }
  _start() {
    if (this.started) { if (this.ctx && this.ctx.state === 'suspended' && !this.paused) this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.started = true;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this._gain(); this.master.connect(ctx.destination);
    // engine: sawtooth through a low-pass, amplitude-modulated by a "putter" LFO
    this.osc = ctx.createOscillator(); this.osc.type = 'sawtooth'; this.osc.frequency.value = 45;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 520;
    this.eng = ctx.createGain(); this.eng.gain.value = 0;
    this.am = ctx.createGain(); this.am.gain.value = 0.5;
    this.lfo = ctx.createOscillator(); this.lfo.type = 'square'; this.lfo.frequency.value = 11;
    this.lfoG = ctx.createGain(); this.lfoG.gain.value = 0.45;
    this.lfo.connect(this.lfoG); this.lfoG.connect(this.am.gain);
    this.osc.connect(this.lp); this.lp.connect(this.am); this.am.connect(this.eng); this.eng.connect(this.master);
    this.osc.start(); this.lfo.start();
  }
  setMuted(m) {
    this.muted = m;
    try { localStorage.setItem(KEY, m ? '1' : '0'); } catch { /* storage blocked */ }
    if (this.master) this.master.gain.value = this._gain();
  }
  _gain() { return this.muted ? 0 : BASE_GAIN * this.volume; }
  // master volume 0..1 (menu slider), remembered
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(VOL_KEY, String(this.volume)); } catch { /* storage blocked */ }
    if (this.master) this.master.gain.value = this._gain();
  }
  // the menu pauses the game: silence the engine and effects (the radio is separate and keeps playing)
  setPaused(p) {
    this.paused = p;
    if (!this.ctx) return;
    if (p) this.ctx.suspend(); else this.ctx.resume();
  }
  // speed in m/s, throttle 0..1, driving: engine on
  update(speed, throttle, driving) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = Math.abs(speed);
    this.osc.frequency.setTargetAtTime(40 + s * 2.6 + throttle * 12, t, 0.08);
    this.lfo.frequency.setTargetAtTime(9 + s * 1.2 + throttle * 4, t, 0.08);
    this.eng.gain.setTargetAtTime((driving ? 0.12 + throttle * 0.1 : 0.03) * (this.duck || 1), t, 0.15); // ducked while the radio plays
  }
  // police whistle: two shrill trilled blasts
  whistle() {
    this._start(); if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0; g.connect(this.master);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 2900;
    const tr = ctx.createOscillator(); tr.frequency.value = 22; const trg = ctx.createGain(); trg.gain.value = 260; tr.connect(trg); trg.connect(o.frequency);
    o.connect(g); o.start(t); tr.start(t); o.stop(t + 1.0); tr.stop(t + 1.0);
    for (const [a, b] of [[0, 0.35], [0.5, 0.95]]) { g.gain.setValueAtTime(0, t + a); g.gain.linearRampToValueAtTime(0.18, t + a + 0.03); g.gain.setValueAtTime(0.18, t + b - 0.04); g.gain.linearRampToValueAtTime(0, t + b); }
  }
  // police jeep hooter: one up-down sweep
  hooter() {
    this._start(); if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0.08; g.connect(this.master);
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(620, t); o.frequency.linearRampToValueAtTime(940, t + 0.6); o.frequency.linearRampToValueAtTime(620, t + 1.2);
    const lp = ctx.createBiquadFilter(); lp.frequency.value = 1800; o.connect(lp); lp.connect(g); o.start(t); o.stop(t + 1.2);
    g.gain.setValueAtTime(0.08, t + 1.0); g.gain.linearRampToValueAtTime(0, t + 1.2);
  }
  // a jab through the air: a short filtered-noise swish
  whoosh() {
    this._start(); if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, n = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4; bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2200, t + 0.18);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.07); g.gain.linearRampToValueAtTime(0, t + 0.22);
    src.connect(bp); bp.connect(g); g.connect(this.master); src.start(t); src.stop(t + 0.23);
  }
  // cartoon punch: a low thump with a dropping pitch and a slap of noise on top
  thump() {
    this._start(); if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.2);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.26);
    const n = Math.floor(ctx.sampleRate * 0.06), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ctx.createBufferSource(); src.buffer = buf; const lp = ctx.createBiquadFilter(); lp.frequency.value = 1500;
    const g2 = ctx.createGain(); g2.gain.value = 0.35; src.connect(lp); lp.connect(g2); g2.connect(this.master); src.start(t);
  }
  // fare paid: two bright coin pings
  coin() {
    this._start(); if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [f, a] of [[988, 0], [1319, 0.09]]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t + a); g.gain.linearRampToValueAtTime(0.22, t + a + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + a + 0.35);
      o.connect(g); g.connect(this.master); o.start(t + a); o.stop(t + a + 0.36);
    }
  }
  horn() {
    this._start();
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0; g.connect(this.master);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.8; bp.connect(g);
    for (const f of [415, 498]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(bp); o.start(t); o.stop(t + 0.5); }
    // "pom-pom": two short blasts
    for (const [a, b] of [[0, 0.17], [0.24, 0.45]]) { g.gain.setValueAtTime(0, t + a); g.gain.linearRampToValueAtTime(0.35, t + a + 0.02); g.gain.setValueAtTime(0.35, t + b - 0.02); g.gain.linearRampToValueAtTime(0, t + b); }
  }
}
