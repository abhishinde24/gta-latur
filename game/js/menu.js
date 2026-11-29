// Pause / settings sheet: Esc or the Menu chip opens it, Esc / Resume / the close
// button / a tap on the dimmed backdrop closes it. While open the game is paused
// (onPause) and keyboard focus stays inside the sheet.
import { setLabel, setIcon } from './ui.js';

export class Menu {
  // settings: quality presets; sound: Sound; env: lighting environment (apply / preset);
  // onPause(bool); onRadio(): show the radio panel; onSound(): mute state changed
  constructor({ settings, sound, env, onPause, onRadio, onSound }) {
    const $ = (id) => document.getElementById(id);
    this.scrim = $('menu'); this.sheet = this.scrim.querySelector('.menu');
    this.settings = settings; this.sound = sound; this.env = env;
    this.onPause = onPause || (() => {}); this.onRadio = onRadio || (() => {}); this.onSound = onSound || (() => {});
    this.quality = $('menu-quality'); this.light = $('menu-light');
    this.volume = $('menu-volume'); this.muteBtn = $('menu-mute');
    this.returnFocus = null;

    $('menu-chip').addEventListener('click', (e) => { e.currentTarget.blur(); this.toggle(); });
    $('menu-close').addEventListener('click', () => this.close());
    $('menu-resume').addEventListener('click', () => this.close());
    $('menu-radio').addEventListener('click', () => { this.close(); this.onRadio(); });
    this.scrim.addEventListener('pointerdown', (e) => { if (e.target === this.scrim) this.close(); });
    for (const t of this.scrim.querySelectorAll('.menu-tab')) t.addEventListener('click', () => this.tab(t.dataset.tab));
    this.quality.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) settings.apply(b.dataset.v); this.sync(); });
    this.light.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) env.apply(b.dataset.v); this.sync(); });
    this.volume.value = String(Math.round(sound.volume * 100));
    this.volume.addEventListener('input', () => sound.setVolume(+this.volume.value / 100));
    this.muteBtn.addEventListener('click', () => { sound.setMuted(!sound.muted); this.sync(); this.onSound(); });
    settings.onChange(() => this.sync());
    // Esc toggles; Tab / Shift+Tab stay inside the sheet; game keys do nothing while it is open
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat) { e.preventDefault(); this.toggle(); return; }
      if (!this.isOpen) return;
      if (e.code === 'Tab') this._trap(e);
      e.stopImmediatePropagation();
    }, true);
    this.sync();
  }
  get isOpen() { return !this.scrim.hidden; }
  toggle() { if (this.isOpen) this.close(); else this.open(); }
  open() {
    if (this.isOpen) return;
    this.returnFocus = document.activeElement;
    this.sync();
    this.scrim.hidden = false;
    this.onPause(true);
    const first = this.scrim.querySelector('.menu-tab.on');
    if (first) first.focus({ preventScroll: true });
  }
  close() {
    if (!this.isOpen) return;
    this.scrim.hidden = true;
    this.onPause(false);
    if (this.returnFocus && this.returnFocus.focus && this.returnFocus !== document.body) this.returnFocus.blur();
    this.returnFocus = null;
  }
  tab(name) {
    for (const t of this.scrim.querySelectorAll('.menu-tab')) { const on = t.dataset.tab === name; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); }
    for (const p of this.scrim.querySelectorAll('.menu-pane')) p.hidden = p.dataset.pane !== name;
  }
  sync() {
    for (const b of this.quality.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === this.settings.level));
    for (const b of this.light.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === this.env.preset));
    setLabel(this.muteBtn, this.sound.muted ? 'Sound off' : 'Sound on');
    setIcon(this.muteBtn, this.sound.muted ? 'i-mute' : 'i-sound');
  }
  _trap(e) {
    const f = [...this.sheet.querySelectorAll('button, input, a[href], [tabindex]:not([tabindex="-1"])')].filter((el) => !el.closest('[hidden]') && !el.disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); }
  }
}
