// HUD: speed, current road / nearest landmark, minimap, place toasts. DOM text is
// always set with textContent (never innerHTML).
import { Minimap } from './minimap.js';
import { roadAt } from './mapdata.js';
import { SHOP_BOARD_STYLE } from './textures.js';

const CLASS_LABEL = {
  trunk: 'Highway', primary: 'Main road', secondary: 'Main road', tertiary: 'Road',
  unclassified: 'Road', residential: 'Lane', service: 'Side lane', track: 'Dirt track', path: 'Path',
};
// Marathi line for a landmark toast (the English name goes underneath)
const LANDMARK_MR = {
  golai: 'गंज गोलाई', shrine: 'मंदिर', temple: 'मंदिर', busstand: 'बस स्थानक', station: 'रेल्वे स्थानक', chowk: 'चौक',
  park: 'उद्यान', stadium: 'क्रीडांगण', college: 'महाविद्यालय', market: 'बाजार', mosque: 'मशीद', osmbuilding: 'लातूर',
};
const KIND_MR = { edu: 'शिक्षण संस्था', worship: 'प्रार्थनास्थळ' };
const SPEEDO_MAX = 80; // km/h at the end of the 270-degree ring
const TOAST_R = 40, TOAST_SHOW = 3.2, TOAST_AGAIN = 90; // m, s, s before the same place toasts again

export class Hud {
  constructor(map, landmarks) {
    this.map = map;
    this.landmarks = landmarks;
    const $ = (id) => document.getElementById(id);
    this.el = $('hud');
    this.speed = $('speed');
    this.ring = $('speedo-ring');
    this.vehIcon = $('speedo-veh');
    this.road = $('place-road');
    this.near = $('place-near');
    this.hint = $('hint');
    this.toast = { el: $('toast'), mr: $('toast-mr'), en: $('toast-en'), queue: [], t: 0, seen: new Map(), last: null };
    this.blockers = [$('challan'), $('goal-card'), $('intro')]; // no toasts while one of these is up
    this.minimap = new Minimap($('minimap'), map);
    this._t = 0; this._lastKmh = -1; this._time = 0;
    this._buildTicks();
    this.setVehicle('auto', 15.5);
    this.el.hidden = false;
    setTimeout(() => this.hint.classList.add('gone'), 7000);
  }
  _buildTicks() {
    const g = document.querySelector('.speedo-ticks g'); if (!g) return;
    while (g.firstChild) g.removeChild(g.firstChild);
    const NS = 'http://www.w3.org/2000/svg';
    for (let k = 0; k <= SPEEDO_MAX / 10; k++) { // a tick every 10 km/h, longer every 20
      const a = (225 + k * 270 / (SPEEDO_MAX / 10)) * Math.PI / 180, r0 = k % 2 ? 46 : 44, r1 = 49;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', `M${(50 + r0 * Math.sin(a)).toFixed(1)} ${(50 - r0 * Math.cos(a)).toFixed(1)}L${(50 + r1 * Math.sin(a)).toFixed(1)} ${(50 - r1 * Math.cos(a)).toFixed(1)}`);
      g.appendChild(p);
    }
  }
  // the vehicle being driven ('auto' | 'bike' | 'car' | 'bus' | 'tractor' | 'foot') and its top speed in m/s
  setVehicle(type, topMs) {
    const id = { auto: 'v-auto', autoTarp: 'v-auto', bike: 'v-bike', bike2: 'v-bike', car: 'v-car', bus: 'v-bus', tractor: 'v-tractor', foot: 'v-foot' }[type] || 'v-auto';
    const use = this.vehIcon && this.vehIcon.querySelector('use');
    if (use && use.getAttribute('href') !== '#' + id) use.setAttribute('href', '#' + id);
    const red = type === 'foot' ? 270 : Math.min(270, (topMs * 3.6 * 0.92 / SPEEDO_MAX) * 270); // red zone near the top speed
    this.ring.style.setProperty('--red', `${red.toFixed(1)}deg`);
  }
  resize() {
    const css = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mm')) || 150;
    this.minimap.resize(css, Math.min(window.devicePixelRatio || 1, 2));
  }
  _placeToast(dt, best, bd) {
    const T = this.toast;
    T.t -= dt;
    if (best && bd < TOAST_R && best !== T.last) {
      T.last = best;
      const seenAt = T.seen.get(best);
      if (seenAt === undefined || this._time - seenAt > TOAST_AGAIN) {
        T.seen.set(best, this._time);
        const style = best.kind && SHOP_BOARD_STYLE[best.kind];
        const mr = best.mr || (style ? style[3] : LANDMARK_MR[best.kind] || KIND_MR[best.kind] || 'लातूर');
        if (!T.queue.some((q) => q.en === best.name)) T.queue.push({ mr, en: best.name });
        if (T.queue.length > 3) T.queue.shift();
      }
    } else if (!best || bd > TOAST_R * 1.5) T.last = null;
    const blocked = this.blockers.some((b) => b && !b.hidden);
    if (T.t <= 0 && !T.el.hidden) { T.el.classList.add('out'); if (T.t < -0.2) T.el.hidden = true; }
    if (T.el.hidden && T.queue.length && !blocked) {
      const q = T.queue.shift();
      T.mr.textContent = q.mr; T.en.textContent = q.en;
      T.el.classList.remove('out'); T.el.hidden = false; T.t = TOAST_SHOW;
    }
  }
  // marks: fare / mission marks for the minimap; shops: nearby named places drawn as dots
  update(dt, phys, marks = null) {
    this._time += dt;
    const kmh = Math.round(Math.abs(phys.forwardSpeed) * 3.6);
    if (kmh !== this._lastKmh) {
      this.speed.textContent = String(kmh);
      this.ring.style.setProperty('--deg', `${Math.min(270, (kmh / SPEEDO_MAX) * 270)}deg`);
      this._lastKmh = kmh;
    }
    this._t -= dt;
    if (this._t <= 0) {
      const step = 0.25 - this._t; this._t = 0.25;
      const r = roadAt(this.map, phys.x, phys.z, 45);
      let roadText = 'Off road';
      if (r && r.edgeDist < 6) roadText = r.road.name || CLASS_LABEL[r.road.cls] || 'Road';
      this.road.textContent = roadText;
      let best = null, bd = Infinity;
      for (const L of this.landmarks) {
        const d = Math.hypot(L.x - phys.x, L.z - phys.z);
        if (d < bd) { bd = d; best = L; }
      }
      // a real named place close by (OSM shops, banks, hotels...) beats a far landmark
      for (const S of this.map.shops || []) {
        const d = Math.hypot(S.x - phys.x, S.z - phys.z);
        if (d < 60 && d < bd) { bd = d; best = S; }
      }
      this.near.textContent = !best || bd >= 900 ? '' : bd < 15 ? `at ${best.name}` : `near ${best.name} · ${Math.round(bd / 10) * 10} m`;
      this._placeToast(step, best, bd);
    }
    this.minimap.draw(phys.x, phys.z, phys.h, this.landmarks, marks, this.map.shops);
  }
}
