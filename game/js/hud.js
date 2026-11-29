// HUD: speed, current road / nearest landmark, minimap. DOM text is always
// set with textContent (never innerHTML).
import { Minimap } from './minimap.js';
import { roadAt } from './mapdata.js';

const CLASS_LABEL = {
  trunk: 'Highway', primary: 'Main road', secondary: 'Main road', tertiary: 'Road',
  unclassified: 'Road', residential: 'Lane', service: 'Side lane', track: 'Dirt track', path: 'Path',
};

export class Hud {
  constructor(map, landmarks) {
    this.map = map;
    this.landmarks = landmarks;
    this.el = document.getElementById('hud');
    this.speed = document.getElementById('speed');
    this.ring = document.getElementById('speedo-ring');
    this.road = document.getElementById('place-road');
    this.near = document.getElementById('place-near');
    this.hint = document.getElementById('hint');
    this.minimap = new Minimap(document.getElementById('minimap'), map);
    this._t = 0; this._lastKmh = -1;
    this.el.hidden = false;
    setTimeout(() => this.hint.classList.add('gone'), 7000);
  }
  resize() {
    const css = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mm')) || 150;
    this.minimap.resize(css, Math.min(window.devicePixelRatio || 1, 2));
  }
  update(dt, phys, marks = null) {
    const kmh = Math.round(Math.abs(phys.forwardSpeed) * 3.6);
    if (kmh !== this._lastKmh) {
      this.speed.textContent = String(kmh);
      this.ring.style.setProperty('--deg', `${Math.min(270, (kmh / 80) * 270)}deg`);
      this._lastKmh = kmh;
    }
    this._t -= dt;
    if (this._t <= 0) {
      this._t = 0.25;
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
    }
    this.minimap.draw(phys.x, phys.z, phys.h, this.landmarks, marks);
  }
}
