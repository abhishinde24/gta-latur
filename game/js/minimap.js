// North-up minimap. The whole map is rendered once into an offscreen canvas
// (canvas x = world x, canvas y = world z, so north is up and nothing is
// mirrored); each frame a window around the player is blitted.
import { MAJOR_CLASSES } from './mapdata.js';

const MPP = 4; // metres per offscreen pixel

export class Minimap {
  constructor(canvas, map) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.map = map;
    this.range = 420; // metres from centre to edge
    this.bake();
  }
  bake() {
    const B = this.map.bounds;
    const w = Math.ceil((B.maxX - B.minX) / MPP), h = Math.ceil((B.maxZ - B.minZ) / MPP);
    const off = document.createElement('canvas'); off.width = w; off.height = h;
    const c = off.getContext('2d');
    const X = (x) => (x - B.minX) / MPP, Y = (z) => (z - B.minZ) / MPP;
    c.fillStyle = '#efe2c4'; c.fillRect(0, 0, w, h);
    const poly = (pts, fill) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, X(pts[i]), Y(pts[i + 1]));
      c.closePath(); c.fillStyle = fill; c.fill();
    };
    const line = (pts, width, stroke) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, X(pts[i]), Y(pts[i + 1]));
      c.lineWidth = width; c.strokeStyle = stroke; c.stroke();
    };
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const p of this.map.parks) poly(p.pts, '#a9d07a');
    for (const wa of this.map.water) poly(wa.pts, '#7cc0e0');
    for (const ww of this.map.waterways) line(ww.pts, Math.max(1, ww.width / MPP), '#7cc0e0');
    for (const b of this.map.buildings) poly(b.pts, '#d9c4a3');
    const minor = this.map.roads.filter((r) => !MAJOR_CLASSES.has(r.cls));
    const major = this.map.roads.filter((r) => MAJOR_CLASSES.has(r.cls));
    for (const r of minor) line(r.pts, Math.max(1.2, r.width / MPP), r.cls === 'track' || r.cls === 'path' ? '#cbb08a' : '#ffffff');
    for (const r of major) line(r.pts, Math.max(2.5, r.width / MPP) + 1.6, '#b4532a');
    for (const r of major) line(r.pts, Math.max(2.5, r.width / MPP), '#f6b13c');
    for (const r of this.map.rail) { c.setLineDash([4, 3]); line(r.pts, 2, '#4a4a4a'); c.setLineDash([]); }
    this.off = off; this.X = X; this.Y = Y;
  }
  resize(cssSize, dpr) {
    this.canvas.width = Math.round(cssSize * dpr); this.canvas.height = Math.round(cssSize * dpr);
    this.canvas.style.width = this.canvas.style.height = cssSize + 'px';
  }
  // marks (fares): [{ x, z, kind: 'hail' | 'dest' }]; the destination stays pinned to the rim when out of range
  draw(px, pz, heading, landmarks, marks = null, shops = null) {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
    const scale = W / (this.range * 2); // canvas px per metre
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - 1, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#e7d7b4'; ctx.fillRect(0, 0, W, H);
    const srcW = (this.range * 2) / MPP;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.off, this.X(px) - srcW / 2, this.Y(pz) - srcW / 2, srcW, srcW, 0, 0, W, H);
    // real named places (OSM shops, banks, clinics...): small teal dots
    if (shops) {
      const lim = this.range * 0.95;
      ctx.fillStyle = '#1f9e8f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = W * 0.006;
      for (const S of shops) {
        const dx = S.x - px, dz = S.z - pz;
        if (dx > lim || dx < -lim || dz > lim || dz < -lim) continue;
        ctx.beginPath(); ctx.arc(W / 2 + dx * scale, H / 2 + dz * scale, W * 0.014, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    // landmarks
    for (const L of landmarks) {
      const sx = W / 2 + (L.x - px) * scale, sy = H / 2 + (L.z - pz) * scale;
      if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
      ctx.beginPath(); ctx.arc(sx, sy, W * 0.028, 0, Math.PI * 2);
      ctx.fillStyle = L.kind === 'temple' || L.kind === 'shrine' ? '#ff7a1a' : L.kind === 'golai' ? '#d6336c' : '#7048e8';
      ctx.fill(); ctx.lineWidth = W * 0.008; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    if (marks) for (const m of marks) {
      let sx = (m.x - px) * scale, sy = (m.z - pz) * scale; const r = Math.hypot(sx, sy), rim = W / 2 - W * 0.07;
      if (r > rim) { if (m.kind !== 'dest') continue; sx *= rim / r; sy *= rim / r; }
      sx += W / 2; sy += H / 2;
      ctx.beginPath();
      if (m.kind === 'dest') { // marigold pin
        const s = W * 0.05; ctx.moveTo(sx, sy); ctx.arc(sx, sy - s * 1.25, s * 0.75, Math.PI * 0.8, Math.PI * 2.2); ctx.closePath();
        ctx.fillStyle = '#f6a623'; ctx.fill(); ctx.lineWidth = W * 0.012; ctx.strokeStyle = '#3b1f4a'; ctx.stroke();
      } else { ctx.arc(sx, sy, W * 0.034, 0, Math.PI * 2); ctx.fillStyle = '#ffd23f'; ctx.fill(); ctx.lineWidth = W * 0.012; ctx.strokeStyle = '#c0262d'; ctx.stroke(); }
    }
    // player arrow: forward = (-sin h, -cos h) in x/z == canvas (x, y)
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-heading);
    const s = W * 0.06;
    ctx.beginPath(); ctx.moveTo(0, -s * 1.3); ctx.lineTo(s * 0.85, s); ctx.lineTo(0, s * 0.45); ctx.lineTo(-s * 0.85, s); ctx.closePath();
    ctx.fillStyle = '#1b1b1b'; ctx.fill(); ctx.lineWidth = W * 0.012; ctx.strokeStyle = '#ffd400'; ctx.stroke();
    ctx.restore();
    // ring + north tick
    ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - W * 0.012, 0, Math.PI * 2);
    ctx.lineWidth = W * 0.024; ctx.strokeStyle = '#3b1f4a'; ctx.stroke();
  }
}
