// Accumulates triangles with per-vertex colour into one BufferGeometry.
import * as THREE from 'three';

const tmpColor = new THREE.Color();

export class MeshBuilder {
  constructor() { this.pos = []; this.nrm = []; this.col = []; this.uv = []; this.idx = []; }
  get vertexCount() { return this.pos.length / 3; }
  isEmpty() { return this.idx.length === 0; }
  // colour given as hex (sRGB); converted to linear working space.
  _c(hex) { tmpColor.setHex(hex); return tmpColor; }
  // uv defaults to world-space (8 m per texture repeat)
  vert(x, y, z, nx, ny, nz, c, u = x / 8, v = z / 8) {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.col.push(c.r, c.g, c.b); this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  // Flat horizontal strip quad (y up). Corners a,b,c,d in order.
  quadUp(ax, az, bx, bz, cx, cz, dx, dz, y, hex) {
    const c = this._c(hex);
    const i = this.vert(ax, y, az, 0, 1, 0, c); this.vert(bx, y, bz, 0, 1, 0, c);
    this.vert(cx, y, cz, 0, 1, 0, c); this.vert(dx, y, dz, 0, 1, 0, c);
    this.triUp(i, i + 1, i + 2); this.triUp(i, i + 2, i + 3);
  }
  // Adds triangle, flipping it if needed so it faces +y.
  triUp(a, b, c) {
    const p = this.pos;
    const e1x = p[3 * b] - p[3 * a], e1z = p[3 * b + 2] - p[3 * a + 2];
    const e2x = p[3 * c] - p[3 * a], e2z = p[3 * c + 2] - p[3 * a + 2];
    // y component of e1 x e2 = e1z*e2x - e1x*e2z
    if (e1z * e2x - e1x * e2z >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  // Triangle whose winding is chosen to face along normal n.
  triFacing(a, b, c, nx, ny, nz) {
    const p = this.pos;
    const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
    const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * nx + cy * ny + cz * nz >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  // Vertical wall quad from (ax,az)->(bx,bz) between y0 and y1, outward normal (nx,nz).
  wall(ax, az, bx, bz, y0, y1, nx, nz, hex) {
    const c = this._c(hex);
    const L = Math.hypot(bx - ax, bz - az) / 4, u0 = (ax + az) / 4; // uv: along the wall / height, 4 m per repeat
    const i = this.vert(ax, y0, az, nx, 0, nz, c, u0, y0 / 4); this.vert(bx, y0, bz, nx, 0, nz, c, u0 + L, y0 / 4);
    this.vert(bx, y1, bz, nx, 0, nz, c, u0 + L, y1 / 4); this.vert(ax, y1, az, nx, 0, nz, c, u0, y1 / 4);
    this.triFacing(i, i + 1, i + 2, nx, 0, nz); this.triFacing(i, i + 2, i + 3, nx, 0, nz);
  }
  // Flat polygon (flat [x,z,...] ring) at height y, triangulated with earcut.
  polygonUp(pts, y, hex) {
    const n = pts.length / 2; if (n < 3) return;
    const contour = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(pts[2 * i], pts[2 * i + 1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const c = this._c(hex);
    const base = this.vertexCount;
    for (let i = 0; i < n; i++) this.vert(pts[2 * i], y, pts[2 * i + 1], 0, 1, 0, c);
    for (const t of tris) this.triUp(base + t[0], base + t[1], base + t[2]);
  }
  // Disc (fan) on the ground.
  disc(x, z, r, y, hex, seg = 10) {
    const c = this._c(hex);
    const ci = this.vert(x, y, z, 0, 1, 0, c);
    for (let k = 0; k < seg; k++) { const a = (k / seg) * Math.PI * 2; this.vert(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, 1, 0, c); }
    for (let k = 0; k < seg; k++) this.triUp(ci, ci + 1 + k, ci + 1 + ((k + 1) % seg));
  }
  // Ribbon along a polyline (array of [x,z]) with half-width hw, mitred joins.
  ribbon(pts, hw, y, hex, caps = false) {
    const n = pts.length; if (n < 2) return;
    const c = this._c(hex);
    const base = this.vertexCount;
    let along = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) along += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      let nx = 0, nz = 0;
      if (i > 0) { const dx = pts[i][0] - pts[i - 1][0], dz = pts[i][1] - pts[i - 1][1], l = Math.hypot(dx, dz) || 1; nx += -dz / l; nz += dx / l; }
      if (i < n - 1) { const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dz) || 1; nx += -dz / l; nz += dx / l; }
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      // miter length
      let m = hw;
      if (i > 0 && i < n - 1) {
        const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], ll = Math.hypot(dx, dz) || 1;
        const dot = nx * (-dz / ll) + nz * (dx / ll);
        m = hw / Math.max(dot, 0.5);
      }
      // u runs along the ribbon (6 m per repeat), v across it (0 = one edge, 1 = the other)
      this.vert(pts[i][0] + nx * m, y, pts[i][1] + nz * m, 0, 1, 0, c, along / 6, 0);
      this.vert(pts[i][0] - nx * m, y, pts[i][1] - nz * m, 0, 1, 0, c, along / 6, 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + 2 * i;
      this.triUp(a, a + 1, a + 3); this.triUp(a, a + 3, a + 2);
    }
    if (caps) { this.disc(pts[0][0], pts[0][1], hw, y, hex); this.disc(pts[n - 1][0], pts[n - 1][1], hw, y, hex); }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    const big = this.vertexCount > 65535;
    g.setIndex(big ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
