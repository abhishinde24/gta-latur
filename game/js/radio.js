// Radio with two stations, plus "Play my song" from a local file.
// The panel is hidden by default on every device; the Radio chip shows / hides
// it (so does the close button). Hiding the panel does NOT stop Latur FM or "Play my song" -
// the Pause button does. The chip gets class "on" and a ♪ while anything plays.
// - "Latur FM" (default): the game's own songs in game/music/ (listed in
//   music/playlist.json), streamed by an <audio> element from our own host, in a
//   shuffled order (reshuffled after each full pass, never repeating a song back to
//   back). It starts on the player's first tap / key, with the panel still hidden.
// - "YouTube playlist": YouTube's own embedded player. Nothing is loaded from
//   YouTube until the player picks that station. While it plays the player stays
//   visible (>= 200x200); we never cover, fade or shrink it, and never extract
//   audio. Hiding the panel pauses it first, and it is never allowed to play while
//   hidden. Our Play / Prev / Next buttons drive it via the embed's postMessage
//   API (enablejsapi=1), so the player itself never has to be clicked; it is put
//   in shuffle mode (setShuffle) once it answers.
// - "Play my song": a local file played via an object URL; it never leaves the device.
// Only one source plays at a time. onPlayingChange(true|false) ducks the engine.
export const PLAYLIST = 'PLgObA3pAqvOh87Z03QG8Z4xE-uqlAWSBy';
const MUSIC_DIR = 'music/';
const YT_ORIGIN = 'https://www.youtube-nocookie.com';
const YT_RE = /^https:\/\/(www\.)?youtube(-nocookie)?\.com$/;
const ID = 'aapla-latur-radio';
const OFFLINE_MS = 12000; // no word from the YouTube player in this long -> offline note
import { setLabel, setIcon } from './ui.js';

const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export class Radio {
  constructor({ onPlayingChange } = {}) {
    this.onPlayingChange = onPlayingChange || (() => {});
    const $ = (id) => document.getElementById(id);
    this.panel = $('radio');
    this.slot = $('radio-player');
    this.hint = $('radio-hint');
    this.audio = $('radio-audio');     // "Play my song"
    this.file = $('radio-file');
    this.playBtn = $('radio-play');
    this.songEl = $('radio-song');
    this.seekEl = $('radio-seek');
    this.timeEl = $('radio-time');
    this.stFm = $('radio-st-fm');
    this.stYt = $('radio-st-yt');
    this.offline = document.createElement('div');
    this.offline.className = 'radio-offline';
    this.offline.hidden = true;
    this.offline.textContent = 'YouTube needs the internet. Offline? Latur FM and "Play my song" still work.';
    this.slot.appendChild(this.offline); // under the player, never over it

    this.station = 'fm';
    this.iframe = null;
    this.ytReady = false; this.ytPlaying = false; this.ytTitle = '';
    this.filePlaying = false;
    this.fmPlaying = false; this.fmStarted = false;
    this.songs = []; this.idx = 0;
    this.order = []; this.pos = 0; // shuffled play order (indices into songs) and where we are in it
    this.chip = $('radio-chip');   // may be absent
    this._lastNotified = false;

    // Latur FM: one <audio> that streams our own files.
    this.fm = new Audio();
    this.fm.preload = 'none';
    for (const ev of ['play', 'playing']) this.fm.addEventListener(ev, () => {
      this.fmPlaying = true;
      this._removeKicker();
      if (this.ytPlaying) this._command('pauseVideo');
      if (!this.audio.paused) this.audio.pause();
      this._sync();
    });
    for (const ev of ['pause', 'emptied']) this.fm.addEventListener(ev, () => { this.fmPlaying = false; this._sync(); });
    this.fm.addEventListener('ended', () => this._fmStep(1));
    this.fm.addEventListener('error', () => {
      if (!this.fm.src) return;
      this.fmPlaying = false;
      this.songEl.textContent = 'Could not load this song'; this._songErr = true;
      this._sync();
    });
    this.fm.addEventListener('timeupdate', () => this._syncSeek());
    this.fm.addEventListener('loadedmetadata', () => this._syncSeek());
    this._seeking = false;
    this.seekEl.addEventListener('input', () => {
      this._seeking = true;
      if (this.station === 'fm' && this.fm.duration) this.timeEl.textContent = fmtTime(this.fm.duration * this.seekEl.value / 1000);
    });
    this.seekEl.addEventListener('change', () => {
      this._seeking = false;
      if (this.station === 'fm' && this.fm.duration) this.fm.currentTime = this.fm.duration * this.seekEl.value / 1000;
      else if (this.station === 'yt' && this._ytDur) this._command('seekTo', [this._ytDur * this.seekEl.value / 1000, true]);
    });
    // The song list is a local file; load it up front so a tap can start playback synchronously.
    this._songsReady = fetch(MUSIC_DIR + 'playlist.json')
      .then((r) => r.ok ? r.json() : { songs: [] })
      .then((j) => {
        this.songs = (j.songs || []).filter((s) => s && s.file);
        this._reshuffle(-1);
        if (this.autoStart && this.station === 'fm' && !this.fmStarted && this.songs.length) { this.fmStarted = true; this._fmLoad(this.idx, true); }
        this._sync();
      })
      .catch(() => { this.songs = []; });

    $('radio-close').addEventListener('click', () => this.close());
    $('radio-dock').addEventListener('click', () => this.dock());
    this.playBtn.addEventListener('click', () => this.playPause());
    $('radio-next').addEventListener('click', () => this.next());
    $('radio-prev').addEventListener('click', () => this.prev());
    this.stFm.addEventListener('click', () => this.setStation('fm', true));
    this.stYt.addEventListener('click', () => this.setStation('yt', true));
    // A focused button would "click" again on Space (handbrake); drop focus after use.
    this.panel.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });
    // Keys typed into a form control in the panel never reach the driving input.
    for (const t of ['keydown', 'keyup']) {
      this.panel.addEventListener(t, (e) => { if (e.target.closest('input, textarea, select')) e.stopPropagation(); });
    }
    this.file.addEventListener('change', () => this._playFile());
    for (const ev of ['play', 'playing']) this.audio.addEventListener(ev, () => {
      this.filePlaying = true;
      if (this.ytPlaying) this._command('pauseVideo'); // one source at a time
      if (!this.fm.paused) this.fm.pause();
      this._sync();
    });
    for (const ev of ['pause', 'ended', 'emptied']) this.audio.addEventListener(ev, () => { this.filePlaying = false; this._sync(); });
    window.addEventListener('message', (e) => this._onMessage(e));

    this.autoStart = false;
    this._kickerOn = false;
    this._kick = () => this._resumeIfIdle();
  }

  get playing() { return this.fmPlaying || this.ytPlaying || this.filePlaying; }
  get isOpen() { return !this.panel.hidden; }
  toggle() { if (this.isOpen) this.close(); else this.open(); }

  // Start with Latur FM on but the panel hidden. Browsers block audio until a
  // user gesture, so playback actually begins on the first key/tap (the kicker).
  startDefault() {
    this.autoStart = true;
    this._sync();
    if (!this._kickerOn) {
      this._kickerOn = true;
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, this._kick, { passive: true });
    }
  }
  _removeKicker() {
    if (!this._kickerOn) return;
    this._kickerOn = false;
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(ev, this._kick);
  }
  _resumeIfIdle() {
    if (!this.autoStart || this.station !== 'fm' || this.fmPlaying || !this.songs.length) return;
    if (!this.fmStarted) { this.fmStarted = true; this._fmLoad(this.idx, true); }
    else if (this.fm.paused) this.fm.play().catch(() => {});
  }

  open() {
    this.panel.hidden = false;
    this.panel.classList.remove('docked');
    if (this.station === 'yt') { if (!this.iframe) this._createPlayer(); }
    else if (!this.fmStarted && this.songs.length) { this.fmStarted = true; this._fmLoad(this.idx, true); }
    this._sync();
  }
  // Hide the panel. Latur FM / "Play my song" keep playing; the YouTube player
  // must never play while hidden, so it is paused.
  close() {
    this.panel.hidden = true;
    if (this.station === 'yt' || this.ytPlaying) {
      this._command('pauseVideo');
      this.ytPlaying = false; // don't wait for the player's reply to un-duck the engine
    }
    this._sync();
  }
  // Keep it visible but tucked into a corner (the YouTube player stays >= 200x200).
  dock() { this.panel.classList.toggle('docked'); }

  setStation(st, play) {
    if (st === this.station) return;
    this.station = st;
    this.stFm.classList.toggle('on', st === 'fm');
    this.stYt.classList.toggle('on', st === 'yt');
    this.slot.hidden = st !== 'yt';
    if (st === 'yt') {
      this.fm.pause();
      if (!this.iframe) this._createPlayer(); // autoplay=1: starts from this tap
      else if (play) this._command('playVideo');
    } else {
      this._command('pauseVideo');
      this.ytPlaying = false;
      if (play && this.songs.length) { if (!this.fmStarted) { this.fmStarted = true; this._fmLoad(this.idx, true); } else this.fm.play().catch(() => {}); }
    }
    this._sync();
  }
  playPause() {
    if (this.station === 'yt') {
      if (!this.iframe) this._createPlayer();
      else if (this.ytPlaying) this._command('pauseVideo');
      else { this.fm.pause(); this.audio.pause(); this._command('playVideo'); }
      return;
    }
    if (!this.songs.length) return;
    if (!this.fmStarted) { this.fmStarted = true; this._fmLoad(this.idx, true); }
    else if (this.fm.paused) this.fm.play().catch(() => this._sync());
    else this.fm.pause();
  }
  next() { if (this.station === 'yt') this._command('nextVideo'); else this._fmStep(1); }
  prev() {
    if (this.station === 'yt') { this._command('previousVideo'); return; }
    if (this.fm.currentTime > 5) { this.fm.currentTime = 0; return; } // like a car stereo: first press restarts
    this._fmStep(-1);
  }

  // ---- Latur FM ----
  // New shuffled order (Fisher-Yates); with >= 2 songs it never starts with `avoid`.
  _reshuffle(avoid) {
    const n = this.songs.length;
    const o = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
    if (n >= 2 && o[0] === avoid) { const j = 1 + Math.floor(Math.random() * (n - 1)); [o[0], o[j]] = [o[j], o[0]]; }
    this.order = o; this.pos = 0;
    if (n) this.idx = o[0];
  }
  // Walk the shuffled order: forward past the end reshuffles, back past the start wraps.
  _fmStep(d) {
    const n = this.songs.length;
    if (!n) return;
    if (this.order.length !== n) this._reshuffle(this.idx);
    else if (!this.fmStarted && d > 0) { /* nothing played yet: play the current pick */ }
    else {
      this.pos += d;
      if (this.pos >= n) this._reshuffle(this.idx);
      else if (this.pos < 0) this.pos = n - 1;
    }
    this.fmStarted = true;
    this._fmLoad(this.order[this.pos], true);
  }
  _fmLoad(i, play) {
    this.idx = i;
    const s = this.songs[i];
    this.fm.src = MUSIC_DIR + encodeURIComponent(s.file);
    this.seekEl.value = 0; this.timeEl.textContent = '0:00';
    if (play) this.fm.play().catch(() => this._sync()); // blocked -> the Play button stays "▶ Play"
    this._sync();
  }
  _syncSeek() {
    if (this._seeking) return;
    if (this.station === 'fm') {
      const d = this.fm.duration, t = this.fm.currentTime;
      this.seekEl.value = d ? Math.round(1000 * t / d) : 0;
      this.timeEl.textContent = fmtTime(t);
    } else {
      this.seekEl.value = this._ytDur ? Math.round(1000 * (this._ytTime || 0) / this._ytDur) : 0;
      this.timeEl.textContent = fmtTime(this._ytTime);
    }
  }
  _songLabel() {
    if (this.station === 'yt') return this.ytTitle || 'YouTube playlist';
    const s = this.songs[this.idx];
    if (!s) return 'Latur FM (no songs)';
    return `${s.title || s.file}${s.artist ? ' – ' + s.artist : ''}`;
  }
  _sync() {
    const on = this.station === 'yt' ? this.ytPlaying : this.fmPlaying;
    setLabel(this.playBtn, on ? 'Pause' : 'Play'); setIcon(this.playBtn, on ? 'i-pause' : 'i-play');
    this.hint.hidden = this.playing;
    if (!this._songErr || on) { this._songErr = false; this.songEl.textContent = this._songLabel(); }
    this.songEl.title = this.songEl.textContent;
    this._syncSeek();
    this._notify();
  }
  _syncChip() {
    if (!this.chip) return;
    const p = this.playing;
    this.chip.classList.toggle('on', p);
    setLabel(this.chip, p ? 'Radio ♪' : 'Radio');
  }

  // ---- YouTube station ----
  _createPlayer() {
    const f = document.createElement('iframe');
    f.id = 'radio-iframe';
    f.title = 'YouTube Music playlist';
    f.width = '320'; f.height = '200';
    f.allow = 'autoplay; encrypted-media; picture-in-picture';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.addEventListener('load', () => this._startListening());
    f.addEventListener('error', () => this._showOffline());
    f.src = `${YT_ORIGIN}/embed/videoseries?list=${PLAYLIST}&listType=playlist&autoplay=1&enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}`;
    this.slot.prepend(f);
    this.iframe = f;
    if (navigator.onLine === false) this._showOffline();
    this._offlineTimer = setTimeout(() => { if (!this.ytReady) this._showOffline(); }, OFFLINE_MS);
  }
  _showOffline() { if (!this.ytReady) this.offline.hidden = false; }
  // Embed postMessage protocol: keep saying "listening" until the player answers,
  // then it streams infoDelivery / onStateChange events back to us.
  _post(obj) { if (this.iframe && this.iframe.contentWindow) this.iframe.contentWindow.postMessage(JSON.stringify(obj), YT_ORIGIN); }
  _startListening() {
    clearInterval(this._listenTimer);
    let n = 0;
    const ping = () => {
      if (this.ytReady || ++n > 40) { clearInterval(this._listenTimer); return; }
      this._post({ event: 'listening', id: ID, channel: 'widget' });
    };
    ping();
    this._listenTimer = setInterval(ping, 250);
  }
  // Commands sent before the player answers are queued (only the latest matters).
  _command(func, args = []) {
    if (this.ytReady) this._post({ event: 'command', func, args, id: ID, channel: 'widget' });
    else if (this.iframe) this._pending = { func, args };
  }
  _onMessage(e) {
    if (!YT_RE.test(e.origin) || !this.iframe || e.source !== this.iframe.contentWindow) return;
    let d = e.data;
    try { if (typeof d === 'string') d = JSON.parse(d); } catch { return; }
    if (!d || typeof d !== 'object') return;
    if (!this.ytReady) {
      this.ytReady = true;
      this.offline.hidden = true;
      clearTimeout(this._offlineTimer); clearInterval(this._listenTimer);
      const c = this._pending; this._pending = null;
      this._command('setShuffle', [true]); // YouTube station plays shuffled too
      if (c) this._command(c.func, c.args);
    }
    const info = d.info && typeof d.info === 'object' ? d.info : null;
    if (info) {
      if (info.videoData && info.videoData.title) this.ytTitle = info.videoData.title + (info.videoData.author ? ' – ' + info.videoData.author.replace(/ - Topic$/, '') : '');
      if (typeof info.duration === 'number') this._ytDur = info.duration;
      if (typeof info.currentTime === 'number') this._ytTime = info.currentTime;
      if (this.station === 'yt') { this.songEl.textContent = this._songLabel(); this._syncSeek(); }
    }
    let st;
    if (d.event === 'onStateChange') st = info ? info.playerState : d.info;
    else if (info) st = info.playerState;
    if (typeof st !== 'number') return;
    // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
    const on = st === 1 || st === 3;
    if (on === this.ytPlaying) return;
    this.ytPlaying = on;
    if (on) {
      if (this.station !== 'yt' || !this.isOpen) { this._command('pauseVideo'); this.ytPlaying = false; return; } // stray resume / hidden
      if (!this.audio.paused) this.audio.pause();
      if (!this.fm.paused) this.fm.pause();
    }
    this._sync();
  }

  // ---- Play my song ----
  _playFile() {
    const f = this.file.files && this.file.files[0];
    if (!f) return;
    this._command('pauseVideo'); // one source at a time
    this.fm.pause();
    if (this._url) URL.revokeObjectURL(this._url);
    this._url = URL.createObjectURL(f); // stays on the device
    this.audio.src = this._url;
    document.getElementById('radio-file-name').textContent = f.name;
    this.audio.play().catch(() => { /* the user can press play on the audio controls */ });
  }
  _notify() {
    this._syncChip();
    const p = this.playing;
    if (p === this._lastNotified) return;
    this._lastNotified = p;
    this.onPlayingChange(p);
  }
}
