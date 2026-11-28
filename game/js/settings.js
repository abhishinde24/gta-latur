// One settings object controls density and rendering cost.
// The Low / Medium / High toggle in the HUD switches presets and is
// remembered in localStorage (wrapped in try/catch: storage can be blocked).

export const QUALITY = {
  // shadow = shadow-map size (0 = off). traffic/peds are for the paused milestone-2 modules.
  low: { label: 'Low', traffic: 10, peds: 16, drawDistance: 480, pixelRatio: 1.0, shadow: 0 },
  medium: { label: 'Medium', traffic: 22, peds: 36, drawDistance: 560, pixelRatio: 1.5, shadow: 1024 },
  high: { label: 'High', traffic: 40, peds: 70, drawDistance: 900, pixelRatio: 2.0, shadow: 2048 },
};
export const LEVELS = ['low', 'medium', 'high'];
export const MAX = { traffic: QUALITY.high.traffic, peds: QUALITY.high.peds };
const KEY = 'aaplaLatur.quality';

function stored() {
  try { const v = localStorage.getItem(KEY); return LEVELS.includes(v) ? v : null; } catch { return null; }
}
function defaultLevel(touch) {
  if (!touch) return 'high';
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
  return cores >= 6 ? 'medium' : 'low';
}

export const settings = {
  level: 'medium',
  ...QUALITY.medium,
  listeners: [],
  init(touch, forced) {
    const lv = LEVELS.includes(forced) ? forced : stored() || defaultLevel(touch);
    this.apply(lv, false);
  },
  apply(level, save = true) {
    if (!LEVELS.includes(level)) return;
    Object.assign(this, QUALITY[level]);
    this.level = level;
    if (save) { try { localStorage.setItem(KEY, level); } catch { /* storage unavailable */ } }
    for (const fn of this.listeners) fn(this);
  },
  cycle() { this.apply(LEVELS[(LEVELS.indexOf(this.level) + 1) % LEVELS.length]); },
  onChange(fn) { this.listeners.push(fn); },
};
