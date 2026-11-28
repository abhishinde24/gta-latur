// Static collision world: oriented boxes, wall segments and circles in a
// spatial grid. Pure JS. Resolves a moving circle so it slides along walls.
import { Grid } from './spatial.js';

const BOX = 0, SEG = 1, CIRCLE = 2;

export class CollisionWorld {
  constructor(bounds, cell = 16) {
    this.grid = new Grid(bounds, cell);
    this.items = [];
  }
  get count() { return this.items.length; }
  addBox(cx, cz, angle, hu, hv) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const r = Math.hypot(hu, hv);
    this._add({ t: BOX, cx, cz, c, s, hu, hv }, cx - r, cz - r, cx + r, cz + r);
  }
  addSeg(ax, az, bx, bz, r = 0.15) {
    this._add({ t: SEG, ax, az, bx, bz, r }, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r);
  }
  addPolygon(pts) { // flat ring [x,z,...], implicitly closed
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) this.addSeg(pts[2 * j], pts[2 * j + 1], pts[2 * i], pts[2 * i + 1]);
  }
  addCircle(x, z, r) { return this._add({ t: CIRCLE, x, z, r }, x - r, z - r, x + r, z + r); }
  _add(it, x0, z0, x1, z1) { const id = this.items.length; this.items.push(it); this.grid.insertBox(id, x0, z0, x1, z1); return id; }
  // switch a collider off (e.g. a parked bike that the player rode away on)
  disable(id) { if (this.items[id]) this.items[id].off = true; }

  // Deepest penetration of circle (x, z, r). Returns {nx, nz, depth} or null.
  // minCircle: ignore circle colliders smaller than this (poles, parked bikes) - used for sight lines
  contact(x, z, r, minCircle = 0) {
    let best = null;
    this.grid.query(x - r, z - r, x + r, z + r, this.items.length, (id) => {
      const it = this.items[id];
      if (it.off) return;
      if (minCircle && it.t === CIRCLE && it.r < minCircle) return;
      let nx = 0, nz = 0, depth = 0;
      if (it.t === BOX) {
        const dx = x - it.cx, dz = z - it.cz;
        const lu = dx * it.c + dz * it.s, lv = -dx * it.s + dz * it.c;
        const qu = Math.max(-it.hu, Math.min(it.hu, lu)), qv = Math.max(-it.hv, Math.min(it.hv, lv));
        let eu = lu - qu, ev = lv - qv;
        let d = Math.hypot(eu, ev);
        if (d > 1e-6) { if (d >= r) return; depth = r - d; eu /= d; ev /= d; }
        else { // centre inside box: push out through the nearest face
          const pu = it.hu - Math.abs(lu), pv = it.hv - Math.abs(lv);
          if (pu < pv) { eu = Math.sign(lu) || 1; ev = 0; depth = pu + r; } else { eu = 0; ev = Math.sign(lv) || 1; depth = pv + r; }
        }
        nx = eu * it.c - ev * it.s; nz = eu * it.s + ev * it.c;
      } else if (it.t === SEG) {
        const sx = it.bx - it.ax, sz = it.bz - it.az;
        const l2 = sx * sx + sz * sz;
        let t = l2 > 0 ? ((x - it.ax) * sx + (z - it.az) * sz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - (it.ax + sx * t), ez = z - (it.az + sz * t);
        const d = Math.hypot(ex, ez), rr = r + it.r;
        if (d >= rr) return;
        if (d > 1e-6) { nx = ex / d; nz = ez / d; } else { nx = -sz / Math.sqrt(l2 || 1); nz = sx / Math.sqrt(l2 || 1); }
        depth = rr - d;
      } else {
        const ex = x - it.x, ez = z - it.z, d = Math.hypot(ex, ez), rr = r + it.r;
        if (d >= rr) return;
        if (d > 1e-6) { nx = ex / d; nz = ez / d; } else { nx = 1; nz = 0; }
        depth = rr - d;
      }
      if (!best || depth > best.depth) best = { nx, nz, depth };
    });
    return best;
  }
  blocked(x, z, r, minCircle = 0) { return !!this.contact(x, z, r, minCircle); }
}
