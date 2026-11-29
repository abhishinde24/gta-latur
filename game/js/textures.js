// Procedural canvas textures (no image files). Deterministic.
import * as THREE from 'three';
import { rng } from './geom.js';

const cache = new Map();
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}
function once(key, fn) { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }

// speckle + blotch noise over an existing canvas
function grime(ctx, w, h, R, { speck = 0.06, blotches = 14, streaks = 10, dark = 0.18 } = {}) {
  if (speck > 0) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (R() - 0.5) * 255 * speck;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  }
  for (let k = 0; k < blotches; k++) {
    const x = R() * w, y = R() * h, r = (0.05 + R() * 0.2) * w;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(70,60,45,${dark * R()})`); g.addColorStop(1, 'rgba(70,60,45,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  for (let k = 0; k < streaks; k++) { // rain streaks down from ledges
    const x = R() * w, y0 = R() * h * 0.4, len = (0.2 + R() * 0.6) * h, wd = 1 + R() * 4;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, `rgba(60,55,45,${0.25 * R()})`); g.addColorStop(1, 'rgba(60,55,45,0)');
    ctx.fillStyle = g; ctx.fillRect(x, y0, wd, len);
  }
}

// Off-white lime plaster with stains (repeats every ~4 m).
export function plasterTexture() {
  return once('plaster', () => {
    const c = canvas(256, 256), x = c.getContext('2d', { willReadFrequently: true }), R = rng(11);
    x.fillStyle = '#e9e4d8'; x.fillRect(0, 0, 256, 256);
    grime(x, 256, 256, R, { speck: 0.08, blotches: 18, streaks: 16, dark: 0.16 });
    // darker plinth band at the bottom
    const g = x.createLinearGradient(0, 200, 0, 256); g.addColorStop(0, 'rgba(90,80,60,0)'); g.addColorStop(1, 'rgba(90,80,60,0.35)');
    x.fillStyle = g; x.fillRect(0, 200, 256, 56);
    return tex(c);
  });
}

export function concreteTexture() {
  return once('concrete', () => {
    const c = canvas(256, 256), x = c.getContext('2d', { willReadFrequently: true }), R = rng(12);
    x.fillStyle = '#a9a49a'; x.fillRect(0, 0, 256, 256);
    grime(x, 256, 256, R, { speck: 0.16, blotches: 22, streaks: 0, dark: 0.25 });
    return tex(c);
  });
}

// Dusty grey asphalt; v runs across the road (0 = left edge, 1 = right edge),
// with worn, dusty edges.
export function asphaltTexture() {
  return once('asphalt', () => {
    const c = canvas(256, 256), x = c.getContext('2d', { willReadFrequently: true }), R = rng(13);
    x.fillStyle = '#858179'; x.fillRect(0, 0, 256, 256);
    grime(x, 256, 256, R, { speck: 0.16, blotches: 30, streaks: 0, dark: 0.16 });
    for (let k = 0; k < 24; k++) { // patches and cracks
      x.strokeStyle = `rgba(50,48,44,${0.12 + R() * 0.2})`; x.lineWidth = 0.6 + R();
      x.beginPath(); let px = R() * 256, py = R() * 256; x.moveTo(px, py);
      for (let s = 0; s < 6; s++) { px += (R() - 0.5) * 30; py += (R() - 0.5) * 30; x.lineTo(px, py); }
      x.stroke();
    }
    for (const [y0, y1] of [[0, 40], [256, 216]]) { // dusty edges
      const g = x.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, 'rgba(178,160,128,0.95)'); g.addColorStop(1, 'rgba(178,160,128,0)');
      x.fillStyle = g; x.fillRect(0, Math.min(y0, y1), 256, 40);
    }
    return tex(c);
  });
}

export function groundTexture() {
  return once('ground', () => {
    const c = canvas(256, 256), x = c.getContext('2d', { willReadFrequently: true }), R = rng(14);
    x.fillStyle = '#a99677'; x.fillRect(0, 0, 256, 256);
    grime(x, 256, 256, R, { speck: 0.2, blotches: 40, streaks: 0, dark: 0.22 });
    for (let k = 0; k < 300; k++) { x.fillStyle = `rgba(${90 + R() * 60},${80 + R() * 50},${60 + R() * 40},0.5)`; x.fillRect(R() * 256, R() * 256, 1 + R() * 2, 1 + R() * 2); }
    return tex(c);
  });
}

// Painted shop boards with fictional names. Exported so the report can list them.
export const BOARD_NAMES = [
  'अमृत जनरल स्टोअर्स', 'श्री कापड दुकान', 'सावली चहा', 'माऊली भांडी', 'गौरी साडी सेंटर', 'किरण मोबाईल',
  'पवन ज्वेलर्स', 'सुमन किराणा', 'राजू हार्डवेअर', 'आदित्य स्टेशनरी', 'नवीन बूट हाऊस', 'मयूर स्वीट्स',
  'ओम ड्रेसेस', 'साई बांगडी', 'प्रिया फॅन्सी', 'गणेश भांडार',
];
export const BOARD_SUBLINE = 'गंज गोलाई, लातूर';
const BOARD_COLOURS = [['#f4d03f', '#7b1e1e'], ['#1f4e8c', '#fff6e0'], ['#c0262d', '#fff2b0'], ['#f6f1e6', '#1d3c78'],
  ['#2e7d4f', '#fff6e0'], ['#f57c1f', '#2b1636'], ['#fff2b0', '#c0262d'], ['#263238', '#f6c445']];
export const DEVANAGARI_FONT = '"Kohinoor Devanagari", "Noto Sans Devanagari", "Devanagari Sangam MN", "Mangal", "Nirmala UI", sans-serif';

// one painted board with a fictional Marathi name (512 x 128 tile at cx, cy)
function fillerBoard(x, cx, cy, i, W = 512, H = 128) {
  const name = BOARD_NAMES[i % BOARD_NAMES.length];
  const [bg, fg] = BOARD_COLOURS[i % BOARD_COLOURS.length];
  x.fillStyle = bg; x.fillRect(cx, cy, W, H);
  x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 6; x.strokeRect(cx + 3, cy + 3, W - 6, H - 6);
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  fitFont(x, name, W * 0.88, 64, 'bold', DEVANAGARI_FONT);
  x.fillText(name, cx + W / 2, cy + H * 0.42);
  x.font = `500 20px ${DEVANAGARI_FONT}`; x.globalAlpha = 0.85;
  x.fillText(BOARD_SUBLINE, cx + W / 2, cy + H * 0.82); x.globalAlpha = 1;
  boardWear(x, cx, cy, W, H);
}
function fitFont(x, text, maxW, size, weight, family, min = 18) {
  let fs = size; x.font = `${weight} ${fs}px ${family}`;
  while (x.measureText(text).width > maxW && fs > min) { fs -= 2; x.font = `${weight} ${fs}px ${family}`; }
  return fs;
}
function boardWear(x, cx, cy, W, H) { // sun-faded top, dusty bottom
  const g = x.createLinearGradient(cx, cy, cx, cy + H); g.addColorStop(0, 'rgba(255,255,255,0.08)'); g.addColorStop(1, 'rgba(60,50,30,0.2)');
  x.fillStyle = g; x.fillRect(cx, cy, W, H);
}

// 4 x 4 atlas of 512 x 128 boards (fictional names; the Golai ring arcade).
export function boardAtlas() {
  return once('boards', () => {
    const W = 512, H = 128, c = canvas(W * 4, H * 4), x = c.getContext('2d', { willReadFrequently: true });
    BOARD_NAMES.forEach((_, i) => fillerBoard(x, (i % 4) * W, Math.floor(i / 4) * H, i));
    const t = tex(c, { repeat: false }); t.generateMipmaps = true;
    return t;
  });
}

// ---- real shop boards: one tile per real OSM place, drawn per kind (own simple icons, never logos)
// [background, text, accent, Marathi trade line]
export const SHOP_BOARD_STYLE = {
  shop: ['#f4d03f', '#7b1e1e', '#7b1e1e', 'जनरल स्टोअर्स'],
  food: ['#c0262d', '#fff2b0', '#f6c445', 'शुद्ध शाकाहारी भोजन'],
  sweets: ['#f57c1f', '#2b1636', '#fff6e0', 'बेकरी व स्वीट्स'],
  clothes: ['#7a2a6a', '#fff6e0', '#f6c445', 'कापड व रेडिमेड'],
  bank: ['#1f4e8c', '#ffffff', '#f6c445', 'बँक'],
  hotel: ['#2e7d4f', '#fff6e0', '#f6c445', 'लॉजिंग व बोर्डिंग'],
  health: ['#f6f1e6', '#1d3c78', '#d32f2f', 'दवाखाना'],
  pharmacy: ['#1e7a4a', '#ffffff', '#ffffff', 'मेडिकल'],
  cinema: ['#263238', '#f6c445', '#f6c445', 'चित्रपटगृह'],
  office: ['#fff2b0', '#1d3c78', '#1d3c78', 'कार्यालय'],
  fuel: ['#f6f1e6', '#c0262d', '#c0262d', 'पेट्रोल पंप'],
  vehicle: ['#263238', '#ffffff', '#f57c1f', 'ऑटोमोबाईल्स'],
};
export const SHOP_BOARD_TILES = 48; // real-name tiles; the 16 after them are fictional fillers
const LATIN_FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';

function boardIcon(x, kind, cx, cy, r, col) {
  x.save(); x.translate(cx, cy); x.fillStyle = col; x.strokeStyle = col; x.lineWidth = r * 0.16; x.lineCap = x.lineJoin = 'round';
  const P = (pts) => { x.beginPath(); pts.forEach(([a, b], k) => (k ? x.lineTo(a * r, b * r) : x.moveTo(a * r, b * r))); x.closePath(); x.fill(); };
  switch (kind) {
    case 'health': case 'pharmacy':
      x.fillRect(-0.22 * r, -0.7 * r, 0.44 * r, 1.4 * r); x.fillRect(-0.7 * r, -0.22 * r, 1.4 * r, 0.44 * r); break;
    case 'bank':
      P([[-0.8, -0.25], [0, -0.75], [0.8, -0.25]]); x.fillRect(-0.8 * r, 0.55 * r, 1.6 * r, 0.18 * r);
      for (const u of [-0.55, -0.18, 0.18, 0.55]) x.fillRect((u - 0.08) * r, -0.15 * r, 0.16 * r, 0.65 * r); break;
    case 'food':
      x.beginPath(); x.arc(0, 0.05 * r, 0.7 * r, 0, Math.PI); x.closePath(); x.fill();
      for (const u of [-0.3, 0, 0.3]) { x.beginPath(); x.moveTo(u * r, -0.15 * r); x.quadraticCurveTo((u + 0.15) * r, -0.45 * r, u * r, -0.75 * r); x.stroke(); } break;
    case 'sweets':
      x.fillRect(-0.7 * r, -0.05 * r, 1.4 * r, 0.6 * r); x.fillRect(-0.5 * r, -0.45 * r, r, 0.4 * r);
      x.fillRect(-0.04 * r, -0.8 * r, 0.08 * r, 0.35 * r); break;
    case 'clothes':
      P([[-0.35, -0.7], [-0.85, -0.35], [-0.6, 0], [-0.4, -0.15], [-0.4, 0.75], [0.4, 0.75], [0.4, -0.15], [0.6, 0], [0.85, -0.35], [0.35, -0.7], [0, -0.5]]); break;
    case 'hotel':
      x.fillRect(-0.8 * r, -0.1 * r, 1.6 * r, 0.4 * r); x.fillRect(-0.8 * r, -0.6 * r, 0.16 * r, 1.2 * r); x.fillRect(0.64 * r, 0.1 * r, 0.16 * r, 0.5 * r);
      x.beginPath(); x.arc(-0.35 * r, -0.3 * r, 0.18 * r, 0, Math.PI * 2); x.fill(); break;
    case 'cinema':
      x.beginPath(); x.arc(0, 0, 0.75 * r, 0, Math.PI * 2); x.stroke();
      for (let k = 0; k < 5; k++) { const a = k * Math.PI * 0.4; x.beginPath(); x.arc(Math.cos(a) * 0.4 * r, Math.sin(a) * 0.4 * r, 0.14 * r, 0, Math.PI * 2); x.fill(); } break;
    case 'fuel':
      x.fillRect(-0.55 * r, -0.7 * r, 0.75 * r, 1.4 * r); x.beginPath(); x.moveTo(0.2 * r, -0.4 * r); x.lineTo(0.6 * r, -0.2 * r); x.lineTo(0.6 * r, 0.5 * r); x.stroke(); break;
    case 'vehicle':
      x.beginPath(); x.arc(0, 0, 0.72 * r, 0, Math.PI * 2); x.stroke(); x.beginPath(); x.arc(0, 0, 0.18 * r, 0, Math.PI * 2); x.fill();
      for (let k = 0; k < 3; k++) { const a = k * Math.PI * 2 / 3; x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a) * 0.7 * r, Math.sin(a) * 0.7 * r); x.stroke(); } break;
    case 'office':
      x.fillRect(-0.55 * r, -0.75 * r, 1.1 * r, 1.5 * r); x.fillStyle = 'rgba(0,0,0,0.35)';
      for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) x.fillRect((-0.38 + i * 0.46) * r, (-0.55 + j * 0.42) * r, 0.3 * r, 0.26 * r); break;
    default: // shopping bag
      x.fillRect(-0.6 * r, -0.3 * r, 1.2 * r, 1.05 * r); x.beginPath(); x.arc(0, -0.3 * r, 0.32 * r, Math.PI, 0); x.stroke();
  }
  x.restore();
}

function realBoard(x, cx, cy, s, W = 512, H = 128) {
  const [bg, fg, acc, trade] = SHOP_BOARD_STYLE[s.kind] || SHOP_BOARD_STYLE.shop;
  x.fillStyle = bg; x.fillRect(cx, cy, W, H);
  x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 6; x.strokeRect(cx + 3, cy + 3, W - 6, H - 6);
  // icon disc on the left
  x.fillStyle = 'rgba(0,0,0,0.14)'; x.beginPath(); x.arc(cx + 62, cy + H / 2, 46, 0, Math.PI * 2); x.fill();
  boardIcon(x, s.kind, cx + 62, cy + H / 2, 32, acc);
  const tx = cx + 120, tw = W - 136, mid = tx + tw / 2;
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (s.mr) { // bilingual: Marathi on top, English below
    fitFont(x, s.mr, tw, 50, 'bold', DEVANAGARI_FONT);
    x.fillText(s.mr, mid, cy + H * 0.36);
    fitFont(x, s.name.toUpperCase(), tw, 26, '900', LATIN_FONT, 12);
    x.fillText(s.name.toUpperCase(), mid, cy + H * 0.76);
  } else {
    fitFont(x, s.name.toUpperCase(), tw, 46, '900', LATIN_FONT, 14);
    x.fillText(s.name.toUpperCase(), mid, cy + H * 0.4);
    x.font = `600 22px ${DEVANAGARI_FONT}`; x.globalAlpha = 0.9;
    x.fillText(`${trade} · लातूर`, mid, cy + H * 0.8); x.globalAlpha = 1;
  }
  boardWear(x, cx, cy, W, H);
}

// 4 x 16 atlas (2048 x 2048): tiles 0..47 real places (in the given order), 48..63 fictional fillers.
// Returns {map, emissive}; the emissive copy lets the boards glow at night.
export function shopBoardAtlas(shops) {
  const list = shops.slice(0, SHOP_BOARD_TILES);
  return once('shopboards:' + list.map((s) => s.i).join(','), () => {
    const W = 512, H = 128, c = canvas(W * 4, H * 16), x = c.getContext('2d', { willReadFrequently: true });
    for (let i = 0; i < 64; i++) {
      const cx = (i % 4) * W, cy = Math.floor(i / 4) * H;
      if (i < list.length) realBoard(x, cx, cy, list[i]); else fillerBoard(x, cx, cy, (((i - SHOP_BOARD_TILES) % 16) + 16) % 16);
    }
    const t = tex(c, { repeat: false }); t.generateMipmaps = true;
    return { map: t, emissive: t };
  });
}

// Shop fronts seen through the arcade: 4 x 2 atlas (each tile one bay, 256x256).
// Returns {map, emissive}: interiors glow at night through the emissive map.
export function shopAtlas() {
  return once('shops', () => {
    const S = 256, c = canvas(S * 4, S * 2), e = canvas(S * 4, S * 2), x = c.getContext('2d', { willReadFrequently: true }), y = e.getContext('2d', { willReadFrequently: true }), R = rng(16);
    y.fillStyle = '#000'; y.fillRect(0, 0, S * 4, S * 2);
    for (let i = 0; i < 8; i++) {
      const ox = (i % 4) * S, oy = Math.floor(i / 4) * S;
      x.fillStyle = '#d9d3c5'; x.fillRect(ox, oy, S, S);
      const kind = i % 4; // 0 shutter closed, 1 half open, 2 open shop, 3 open cloth shop
      const sx = ox + 18, sw = S - 36, sy = oy + 20, sh = S - 30;
      if (kind === 0 || kind === 1) {
        const top = kind === 1 ? sy + sh * 0.55 : sy + sh;
        if (kind === 1) { interior(x, y, sx, sy + sh * 0.55, sw, sh * 0.45, R); }
        x.fillStyle = '#7d8187'; x.fillRect(sx, sy, sw, top - sy);
        for (let yy = sy; yy < top; yy += 6) { x.fillStyle = 'rgba(30,30,35,0.35)'; x.fillRect(sx, yy, sw, 2); }
        grime(x, S, S, R, { speck: 0, blotches: 0, streaks: 0 });
      } else {
        interior(x, y, sx, sy, sw, sh, R, kind === 3);
      }
      x.strokeStyle = '#5b5148'; x.lineWidth = 4; x.strokeRect(sx, sy, sw, sh);
    }
    return { map: tex(c, { repeat: false }), emissive: tex(e, { repeat: false }) };
  });
}
function interior(x, y, sx, sy, sw, sh, R, cloth = false) {
  x.fillStyle = '#3a2f26'; x.fillRect(sx, sy, sw, sh);
  const cols = ['#9b4a3c', '#c9a64a', '#4f6f8f', '#5f7f55', '#b07a45', '#7a5a7a', '#cfc8bc', '#a8603a', '#6a5a4a', '#8a8070'];
  if (cloth) {
    for (let k = 0; k < 18; k++) { x.fillStyle = cols[Math.floor(R() * cols.length)]; x.fillRect(sx + R() * sw * 0.9, sy + 4, 6 + R() * 10, sh * (0.4 + R() * 0.5)); }
  } else {
    for (let s = 0; s < 4; s++) { // shelves with goods
      const yy = sy + 8 + s * (sh / 4);
      x.fillStyle = '#6b5440'; x.fillRect(sx, yy + sh / 4 - 8, sw, 4);
      for (let k = 0; k < 14; k++) { x.fillStyle = cols[Math.floor(R() * cols.length)]; x.fillRect(sx + 4 + k * (sw / 14), yy + 6 + R() * 8, sw / 18, sh / 4 - 18 - R() * 8); }
    }
  }
  // warm tube-light glow for night
  const g = y.createLinearGradient(0, sy, 0, sy + sh);
  g.addColorStop(0, 'rgba(255,235,190,1)'); g.addColorStop(1, 'rgba(255,200,130,0.55)');
  y.fillStyle = g; y.fillRect(sx, sy, sw, sh);
}

// Peach/saffron dome surface with rib lines (u wraps around, 24 ribs).
export function domeTexture() {
  return once('dome', () => {
    const c = canvas(512, 256), x = c.getContext('2d', { willReadFrequently: true }), R = rng(17);
    const g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#f6d27a'); g.addColorStop(0.6, '#f1bf68'); g.addColorStop(1, '#eaa95a'); // warm yellow-peach
    x.fillStyle = g; x.fillRect(0, 0, 512, 256);
    for (let k = 0; k < 24; k++) { const xx = (k + 0.5) * (512 / 24); x.fillStyle = 'rgba(205,110,40,0.35)'; x.fillRect(xx - 1.5, 0, 3, 256); }
    grime(x, 512, 256, R, { speck: 0.05, blotches: 10, streaks: 12, dark: 0.12 });
    return tex(c);
  });
}

// Facade atlas for attached shop-houses: 4 columns x 4 rows of 256x256 tiles.
// Rows: 0-1 ground floor (shutters / open shops), 2-3 upper floors (windows, balcony doors).
export function facadeAtlas() {
  return once('facade', () => {
    const S = 256, c = canvas(S * 4, S * 4), e = canvas(S * 4, S * 4), x = c.getContext('2d', { willReadFrequently: true }), y = e.getContext('2d', { willReadFrequently: true }), R = rng(18);
    y.fillStyle = '#000'; y.fillRect(0, 0, S * 4, S * 4);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
      const ox = col * S, oy = row * S;
      x.fillStyle = '#ebe6dc'; x.fillRect(ox, oy, S, S);
      if (row < 2) {
        const kind = (row * 4 + col) % 4;
        const sx = ox + 14, sw = S - 28, sy = oy + 30, sh = S - 34;
        if (kind === 0) { x.fillStyle = '#80858b'; x.fillRect(sx, sy, sw, sh); for (let yy = sy; yy < sy + sh; yy += 6) { x.fillStyle = 'rgba(30,30,35,0.35)'; x.fillRect(sx, yy, sw, 2); } }
        else if (kind === 1) { interior(x, y, sx, sy + sh * 0.5, sw, sh * 0.5, R); x.fillStyle = '#6f757c'; x.fillRect(sx, sy, sw, sh * 0.5); for (let yy = sy; yy < sy + sh * 0.5; yy += 6) { x.fillStyle = 'rgba(30,30,35,0.35)'; x.fillRect(sx, yy, sw, 2); } }
        else interior(x, y, sx, sy, sw, sh, R, kind === 3);
        x.fillStyle = 'rgba(70,60,50,0.5)'; x.fillRect(ox, oy + 12, S, 10); // lintel
      } else {
        const kind = (row * 4 + col) % 4;
        if (kind === 0 || kind === 2) { // two windows with grilles
          for (const wx of [0.12, 0.56]) win(x, y, ox + S * wx, oy + S * 0.25, S * 0.32, S * 0.42, R);
        } else { // balcony door + window
          win(x, y, ox + S * 0.1, oy + S * 0.12, S * 0.36, S * 0.72, R, true);
          win(x, y, ox + S * 0.58, oy + S * 0.25, S * 0.3, S * 0.4, R);
        }
        x.fillStyle = 'rgba(70,60,50,0.35)'; x.fillRect(ox, oy + S - 18, S, 18); // slab edge
      }
    }
    grime(x, S * 4, S * 4, R, { speck: 0.07, blotches: 60, streaks: 70, dark: 0.2 });
    return { map: tex(c, { repeat: false }), emissive: tex(e, { repeat: false }) };
  });
}
function win(x, y, wx, wy, ww, wh, R, door = false) {
  x.fillStyle = '#2e3a40'; x.fillRect(wx, wy, ww, wh);
  const shutter = ['#3d7a5c', '#5a6b73', '#8a6d3b', '#4f6d8f'][Math.floor(R() * 4)];
  if (R() < 0.6) { x.fillStyle = shutter; x.fillRect(wx, wy, ww * 0.48, wh); }
  x.strokeStyle = '#2a2a2a'; x.lineWidth = 2;
  for (let k = 1; k < 5; k++) { x.beginPath(); x.moveTo(wx + (k * ww) / 5, wy); x.lineTo(wx + (k * ww) / 5, wy + wh); x.stroke(); }
  x.strokeStyle = '#d8d2c4'; x.lineWidth = 6; x.strokeRect(wx, wy, ww, wh);
  // projecting chajja (sunshade) above the window: bright top edge, dark underside
  if (!door) {
    const cj = x.createLinearGradient(0, wy - 20, 0, wy - 2);
    cj.addColorStop(0, 'rgba(236,232,219,1)'); cj.addColorStop(0.55, 'rgba(205,199,184,1)'); cj.addColorStop(1, 'rgba(110,103,89,1)');
    x.fillStyle = cj; x.fillRect(wx - 11, wy - 20, ww + 22, 18);
    x.fillStyle = 'rgba(38,33,26,0.42)'; x.fillRect(wx - 9, wy - 3, ww + 18, 5); // shadow cast by the chajja
  }
  // thicker, projecting sill with a shadow line beneath it
  if (!door) {
    x.fillStyle = '#d4cdbb'; x.fillRect(wx - 9, wy + wh, ww + 18, 10);
    x.fillStyle = 'rgba(45,38,30,0.28)'; x.fillRect(wx - 9, wy + wh + 10, ww + 18, 4);
  }
  if (R() < 0.55) { y.fillStyle = `rgba(255,${200 + R() * 40},${120 + R() * 60},0.9)`; y.fillRect(wx + 3, wy + 3, ww - 6, wh - 6); }
}

// Corrugated tin for awnings and sheds.
export function tinTexture() {
  return once('tin', () => {
    const c = canvas(128, 128), x = c.getContext('2d', { willReadFrequently: true }), R = rng(19);
    x.fillStyle = '#8e9aa3'; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i += 8) { const g = x.createLinearGradient(i, 0, i + 8, 0); g.addColorStop(0, 'rgba(255,255,255,0.25)'); g.addColorStop(0.5, 'rgba(0,0,0,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0.25)'); x.fillStyle = g; x.fillRect(i, 0, 8, 128); }
    grime(x, 128, 128, R, { speck: 0.1, blotches: 10, streaks: 6, dark: 0.4 });
    return tex(c);
  });
}

// Generic text board (temple name boards etc.).
export function textBoard(text, bg, fg, w = 1024, h = 192, glow = false) {
  const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  if (!glow) { x.strokeStyle = 'rgba(0,0,0,0.4)'; x.lineWidth = 8; x.strokeRect(4, 4, w - 8, h - 8); }
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  let fs = h * 0.62; x.font = `bold ${fs}px ${DEVANAGARI_FONT}`;
  while (x.measureText(text).width > w * 0.9 && fs > 12) { fs -= 2; x.font = `bold ${fs}px ${DEVANAGARI_FONT}`; }
  if (glow) { x.shadowColor = fg; x.shadowBlur = 18; }
  x.fillText(text, w / 2, h * 0.54);
  return tex(c, { repeat: false });
}

// Balcony grille (alpha-tested).
export function grilleTexture() {
  return once('grille', () => {
    const c = canvas(256, 64), x = c.getContext('2d', { willReadFrequently: true });
    x.clearRect(0, 0, 256, 64);
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 256, 6); x.fillRect(0, 58, 256, 6); x.fillRect(0, 30, 256, 3);
    for (let i = 0; i < 256; i += 12) x.fillRect(i, 0, 3, 64);
    const t = tex(c); return t;
  });
}

// Roof hoardings (2 x 2 atlas) with fictional adverts.
export const HOARDING_TEXT = ['महा सेल', 'क्लासेस', 'नवीन मोबाईल', 'सोने चांदी', 'दिवाळी ऑफर', 'नवीन कलेक्शन', 'शुद्ध मिठाई', 'साडी महोत्सव'];
export function hoardingAtlas() {
  return once('hoard', () => {
    const W = 512, H = 256, c = canvas(W * 4, H * 2), x = c.getContext('2d', { willReadFrequently: true }), R = rng(21);
    const bgs = [['#c0262d', '#f4d03f'], ['#1f4e8c', '#ffffff'], ['#2e7d4f', '#fff2b0'], ['#f57c1f', '#2b1636'], ['#7b1fa2', '#ffd54f'], ['#00838f', '#ffffff'], ['#d84315', '#fff8e1'], ['#ad1457', '#fff2b0']];
    HOARDING_TEXT.forEach((t, i) => {
      const ox = (i % 4) * W, oy = Math.floor(i / 4) * H, [bg, fg] = bgs[i];
      const g = x.createLinearGradient(ox, oy, ox + W, oy + H); g.addColorStop(0, bg); g.addColorStop(1, '#222');
      x.fillStyle = g; x.fillRect(ox, oy, W, H);
      for (let k = 0; k < 6; k++) { x.fillStyle = `rgba(255,255,255,${0.05 + R() * 0.1})`; x.beginPath(); x.arc(ox + R() * W, oy + R() * H, 20 + R() * 60, 0, 7); x.fill(); }
      x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = `bold 92px ${DEVANAGARI_FONT}`; x.fillText(t, ox + W / 2, oy + H * 0.45);
      x.font = `500 30px ${DEVANAGARI_FONT}`; x.fillText(BOARD_SUBLINE, ox + W / 2, oy + H * 0.8);
      x.strokeStyle = '#ddd'; x.lineWidth = 8; x.strokeRect(ox + 4, oy + 4, W - 8, H - 8);
    });
    return tex(c, { repeat: false });
  });
}

// Lit temple entrance hall seen through the gateway arches: warm walls, string
// bulbs, marigold torans and a small shrine at the back (used as map + emissive).
export function templeHallTexture() {
  return once('hall', () => {
    const W = 1024, H = 360, c = canvas(W, H), x = c.getContext('2d'), R = rng(31);
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#f2c27a'); g.addColorStop(1, '#a8643a');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // shrine niche at the centre
    x.fillStyle = '#7a1d12'; x.fillRect(W / 2 - 90, 90, 180, H - 90);
    x.fillStyle = '#f6c445'; x.beginPath(); x.moveTo(W / 2 - 70, H - 40); x.lineTo(W / 2 - 70, 150); x.quadraticCurveTo(W / 2, 70, W / 2 + 70, 150); x.lineTo(W / 2 + 70, H - 40); x.fill();
    x.fillStyle = '#e0561c'; x.beginPath(); x.ellipse(W / 2, 220, 34, 44, 0, 0, Math.PI * 2); x.fill(); // draped idol silhouette (abstract)
    x.fillStyle = '#ffe9a8'; x.beginPath(); x.arc(W / 2, 190, 12, 0, Math.PI * 2); x.fill();
    // marigold torans
    for (let k = 0; k < 9; k++) {
      const x0 = (k / 9) * W, x1 = ((k + 1) / 9) * W;
      for (let t = 0; t <= 1; t += 0.04) { const xx = x0 + (x1 - x0) * t, yy = 18 + Math.sin(t * Math.PI) * 34; x.fillStyle = t * 25 % 2 < 1 ? '#f39c12' : '#e8590c'; x.beginPath(); x.arc(xx, yy, 7, 0, 7); x.fill(); }
      x.fillStyle = '#2e8b3e'; x.beginPath(); x.moveTo((x0 + x1) / 2 - 8, 52); x.lineTo((x0 + x1) / 2 + 8, 52); x.lineTo((x0 + x1) / 2, 72); x.fill();
    }
    // string bulbs
    for (let row = 0; row < 3; row++) for (let k = 0; k < 60; k++) {
      const xx = (k + 0.5) * (W / 60), yy = 100 + row * 26 + Math.sin(k * 0.6 + row) * 6;
      x.fillStyle = ['#fff6c8', '#ffd27a', '#ff9a5a', '#fff'][Math.floor(R() * 4)]; x.beginPath(); x.arc(xx, yy, 3.2, 0, 7); x.fill();
    }
    // floor glow
    const f = x.createLinearGradient(0, H - 80, 0, H); f.addColorStop(0, 'rgba(255,230,180,0)'); f.addColorStop(1, 'rgba(255,230,180,0.6)');
    x.fillStyle = f; x.fillRect(0, H - 80, W, 80);
    return tex(c, { repeat: false });
  });
}

// Festive flex banner (fictional, no people): saffron/pink with rangoli circles and diyas.
export const BANNER_TEXT = ['नवरात्र उत्सव', 'हार्दिक शुभेच्छा'];
export function festiveBannerTexture() {
  return once('banner', () => {
    const W = 1024, H = 404, c = canvas(W, H), x = c.getContext('2d'), R = rng(33);
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#ff8f1f'); g.addColorStop(0.55, '#e8417a'); g.addColorStop(1, '#7b1fa2');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    for (const [cx, cy, r] of [[110, 200, 120], [W - 110, 200, 120]]) { // rangoli
      for (let k = 0; k < 5; k++) { x.strokeStyle = ['#fff2b0', '#ffd54f', '#ffffff', '#ffe082', '#fff'][k]; x.lineWidth = 6; x.beginPath(); x.arc(cx, cy, r - k * 22, 0, 7); x.stroke(); }
      for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; x.fillStyle = '#fff6c8'; x.beginPath(); x.ellipse(cx + Math.cos(a) * 60, cy + Math.sin(a) * 60, 16, 8, a, 0, 7); x.fill(); }
    }
    for (let k = 0; k < 7; k++) { // diyas along the bottom
      const dx = 260 + k * 84, dy = H - 50;
      x.fillStyle = '#b5651d'; x.beginPath(); x.ellipse(dx, dy, 26, 12, 0, 0, Math.PI); x.fill();
      x.fillStyle = '#ffd54f'; x.beginPath(); x.ellipse(dx, dy - 16, 7, 16, 0, 0, 7); x.fill();
    }
    for (let k = 0; k < 40; k++) { x.fillStyle = `rgba(255,255,255,${0.2 + R() * 0.4})`; x.beginPath(); x.arc(R() * W, R() * H * 0.5, 2 + R() * 3, 0, 7); x.fill(); }
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff8e1'; x.strokeStyle = '#6a1b2a'; x.lineWidth = 8;
    x.font = `bold 120px ${DEVANAGARI_FONT}`; x.strokeText(BANNER_TEXT[0], W / 2, 150); x.fillText(BANNER_TEXT[0], W / 2, 150);
    x.font = `bold 72px ${DEVANAGARI_FONT}`; x.fillStyle = '#ffeb3b'; x.strokeText(BANNER_TEXT[1], W / 2, 270); x.fillText(BANNER_TEXT[1], W / 2, 270);
    x.strokeStyle = '#fff'; x.lineWidth = 10; x.strokeRect(5, 5, W - 10, H - 10);
    return tex(c, { repeat: false });
  });
}

// Yellow temple drum with rows of small arched niches (u repeats around the drum).
export function drumTexture() {
  return once('drum', () => {
    const c = canvas(128, 256), x = c.getContext('2d'), R = rng(41);
    x.fillStyle = '#f2c544'; x.fillRect(0, 0, 128, 256);
    for (const [y0, h] of [[40, 70], [150, 70]]) {
      x.fillStyle = '#c9602a'; x.beginPath(); x.moveTo(34, y0 + h); x.lineTo(34, y0 + 26); x.arc(64, y0 + 26, 30, Math.PI, 0); x.lineTo(94, y0 + h); x.fill();
      x.fillStyle = '#5a2a12'; x.beginPath(); x.moveTo(42, y0 + h); x.lineTo(42, y0 + 28); x.arc(64, y0 + 28, 22, Math.PI, 0); x.lineTo(86, y0 + h); x.fill();
    }
    x.fillStyle = '#e07a22'; x.fillRect(0, 124, 128, 12); x.fillRect(0, 0, 128, 8);
    grime(x, 128, 256, R, { speck: 0.05, blotches: 4, streaks: 6, dark: 0.12 });
    return tex(c);
  });
}

// Rusty corrugated tin cladding (old shops, photo 01).
export function rustTinTexture() {
  return once('rusttin', () => {
    const c = canvas(128, 128), x = c.getContext('2d'), R = rng(51);
    x.fillStyle = '#8a7a6a'; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i += 8) { const g = x.createLinearGradient(i, 0, i + 8, 0); g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(0.5, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0.18)'); x.fillStyle = g; x.fillRect(i, 0, 8, 128); }
    for (let k = 0; k < 40; k++) { x.fillStyle = `rgba(${120 + R() * 60},${55 + R() * 30},${25 + R() * 20},${0.25 + R() * 0.35})`; x.beginPath(); x.ellipse(R() * 128, R() * 128, 4 + R() * 16, 3 + R() * 22, 0, 0, 7); x.fill(); }
    return tex(c);
  });
}
// Modern block: [glass shop front with lit interior | ACP panels + glass band], each tile = 1 storey x 4 m.
export function modernFacadeTexture() {
  return once('modern', () => {
    const c = canvas(512, 256), e = canvas(512, 256), x = c.getContext('2d'), y = e.getContext('2d'), R = rng(52);
    y.fillStyle = '#000'; y.fillRect(0, 0, 512, 256);
    // ground: aluminium frame, glass, bright interior
    x.fillStyle = '#b8bcc0'; x.fillRect(0, 0, 256, 256);
    x.fillStyle = '#e9f1f4'; x.fillRect(10, 70, 236, 180);
    for (let k = 0; k < 16; k++) { x.fillStyle = ['#c0392b', '#2e86c1', '#f4d03f', '#7f8c8d', '#27ae60'][k % 5]; x.fillRect(20 + k * 14, 150 + R() * 40, 9, 40 + R() * 40); }
    x.fillStyle = 'rgba(160,200,215,0.35)'; x.fillRect(10, 70, 236, 180);
    x.fillStyle = '#7d8388'; for (const xx of [10, 128, 244]) x.fillRect(xx - 3, 70, 6, 186);
    y.fillStyle = 'rgba(255,250,235,1)'; y.fillRect(10, 70, 236, 180);
    // upper: grey/blue ACP panels with a dark glass band
    x.fillStyle = '#9aa7b3'; x.fillRect(256, 0, 256, 256);
    x.strokeStyle = '#7d8a96'; x.lineWidth = 3; for (let k = 0; k < 4; k++) x.strokeRect(258 + k * 64, 2, 60, 252);
    x.fillStyle = '#26323c'; x.fillRect(256, 90, 256, 100); x.fillStyle = 'rgba(140,180,200,0.35)'; x.fillRect(256, 95, 256, 30);
    y.fillStyle = 'rgba(255,240,200,0.6)'; y.fillRect(256, 100, 256, 80);
    return { map: tex(c, { repeat: false }), emissive: tex(e, { repeat: false }) };
  });
}
// Garments hanging at a stall under a tarp (alpha tested).
export function garmentTexture() {
  return once('garment', () => {
    const c = canvas(256, 128), x = c.getContext('2d'), R = rng(53);
    x.clearRect(0, 0, 256, 128);
    x.fillStyle = '#555'; x.fillRect(0, 4, 256, 4);
    const cols = ['#c0392b', '#e84393', '#2e86c1', '#f4d03f', '#16a085', '#8e44ad', '#f39c12', '#ecf0f1'];
    for (let k = 0; k < 18; k++) { const w = 10 + R() * 6, xx = k * 14 + R() * 3; x.fillStyle = cols[Math.floor(R() * cols.length)]; x.fillRect(xx, 8, w, 60 + R() * 60); }
    return tex(c, { repeat: false });
  });
}
// LED-lit sign band of the modern block (fictional name).
export const LED_SIGN_TEXT = 'स्टार मोबाईल शॉपी';
export function ledSignTexture() {
  return once('led', () => textBoard(LED_SIGN_TEXT, '#0d1b2a', '#f8f8ff', 1024, 154, true));
}
// Tall vertical flex hoardings bolted to the facade (2 designs).
export const VFLEX_TEXT = ['ॲडमिशन चालू', 'महा सेल'];
export function verticalFlexAtlas() {
  return once('vflex', () => {
    const W = 192, H = 680, c = canvas(W * 2, H), x = c.getContext('2d');
    const bg = [['#1f4e8c', '#ffd54f'], ['#c62828', '#fff8e1']];
    VFLEX_TEXT.forEach((t, i) => {
      const ox = i * W; const g = x.createLinearGradient(ox, 0, ox, H); g.addColorStop(0, bg[i][0]); g.addColorStop(1, '#222');
      x.fillStyle = g; x.fillRect(ox, 0, W, H);
      x.save(); x.translate(ox + W / 2, H / 2); x.rotate(-Math.PI / 2); x.fillStyle = bg[i][1]; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = `bold 80px ${DEVANAGARI_FONT}`; x.fillText(t, 0, 0); x.restore();
      x.strokeStyle = '#eee'; x.lineWidth = 6; x.strokeRect(ox + 3, 3, W - 6, H - 6);
    });
    return tex(c, { repeat: false });
  });
}
