// Uniform spatial grids over the map bounds. Pure JS (no Three.js).
import { pointSegDist2, closestOnSeg } from './geom.js';

export class Grid {
  constructor(bounds, cell) {
    this.cell = cell;
    this.x0 = bounds.minX - cell; this.z0 = bounds.minZ - cell;
    this.nx = Math.ceil((bounds.maxX - bounds.minX) / cell) + 3;
    this.nz = Math.ceil((bounds.maxZ - bounds.minZ) / cell) + 3;
    this.cells = new Array(this.nx * this.nz);
    this.stamp = 1;
    this.marks = null;
  }
  ix(x) { return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell))); }
  iz(z) { return Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.z0) / this.cell))); }
  insertBox(id, x0, z0, x1, z1) {
    const i0 = this.ix(x0), i1 = this.ix(x1), j0 = this.iz(z0), j1 = this.iz(z1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * this.nx + i;
      (this.cells[k] || (this.cells[k] = [])).push(id);
    }
  }
  // Calls fn(id) once per id whose cells overlap the query box.
  query(x0, z0, x1, z1, count, fn) {
    if (!this.marks || this.marks.length < count) this.marks = new Uint32Array(Math.max(count, 1024) * 2);
    const st = ++this.stamp;
    const i0 = this.ix(x0), i1 = this.ix(x1), j0 = this.iz(z0), j1 = this.iz(z1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = this.cells[j * this.nx + i];
      if (!c) continue;
      for (let n = 0; n < c.length; n++) {
        const id = c[n];
        if (this.marks[id] === st) continue;
        this.marks[id] = st;
        if (fn(id) === false) return;
      }
    }
  }
}

// Segments with a half-width (roads, rails, edges...). Each segment carries a
// payload integer (e.g. road index).
export class SegmentGrid {
  constructor(bounds, cell = 32) {
    this.grid = new Grid(bounds, cell);
    this.ax = []; this.az = []; this.bx = []; this.bz = []; this.hw = []; this.ref = [];
  }
  get count() { return this.ax.length; }
  add(ax, az, bx, bz, hw, ref) {
    const id = this.ax.length;
    this.ax.push(ax); this.az.push(az); this.bx.push(bx); this.bz.push(bz); this.hw.push(hw); this.ref.push(ref);
    this.grid.insertBox(id, Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw);
    return id;
  }
  forEachNear(x0, z0, x1, z1, fn) { this.grid.query(x0, z0, x1, z1, this.ax.length, fn); }
  // Nearest segment to (x, z) within maxR, measured to the centre line.
  nearest(x, z, maxR, filter) {
    let best = -1, bestD2 = maxR * maxR;
    this.forEachNear(x - maxR, z - maxR, x + maxR, z + maxR, (id) => {
      if (filter && !filter(id)) return;
      const d2 = pointSegDist2(x, z, this.ax[id], this.az[id], this.bx[id], this.bz[id]);
      if (d2 < bestD2) { bestD2 = d2; best = id; }
    });
    if (best < 0) return null;
    const c = closestOnSeg(x, z, this.ax[best], this.az[best], this.bx[best], this.bz[best]);
    return { id: best, ref: this.ref[best], dist: Math.sqrt(bestD2), x: c.x, z: c.z, hw: this.hw[best] };
  }
}
