// Small 2D geometry helpers in the x/z ground plane. No Three.js imports so
// these can be unit-tested in Node.

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }

// Deterministic PRNG (mulberry32).
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Squared distance from point to segment, and the parameter t.
export function pointSegDist2(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + dx * t - px, cz = az + dz * t - pz;
  return cx * cx + cz * cz;
}
export function closestOnSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { x: ax + dx * t, z: az + dz * t, t };
}

// Distance from a segment (given in the box's local frame) to an AABB
// centred at origin with half extents hu, hv. Returns 0 if they intersect.
export function segAabbDist(ax, az, bx, bz, hu, hv) {
  // Intersection test (Liang-Barsky clip).
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax + hu, hu - ax, az + hv, hv - az];
  let hit = true;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) { hit = false; break; } }
    else {
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) { hit = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { hit = false; break; } if (r < t1) t1 = r; }
    }
  }
  if (hit) return 0;
  // Otherwise min of endpoint->box and corner->segment.
  const pb = (x, z) => { const ex = Math.max(Math.abs(x) - hu, 0), ez = Math.max(Math.abs(z) - hv, 0); return ex * ex + ez * ez; };
  let d2 = Math.min(pb(ax, az), pb(bx, bz));
  d2 = Math.min(d2,
    pointSegDist2(hu, hv, ax, az, bx, bz), pointSegDist2(-hu, hv, ax, az, bx, bz),
    pointSegDist2(hu, -hv, ax, az, bx, bz), pointSegDist2(-hu, -hv, ax, az, bx, bz));
  return Math.sqrt(d2);
}

// Oriented box: centre (cx, cz), unit axis (c, s) for local u, half extents hu (along u), hv.
export function toLocal(box, x, z) {
  const dx = x - box.cx, dz = z - box.cz;
  return [dx * box.c + dz * box.s, -dx * box.s + dz * box.c];
}
export function boxSegDist(box, ax, az, bx, bz) {
  const [a0, a1] = toLocal(box, ax, az);
  const [b0, b1] = toLocal(box, bx, bz);
  return segAabbDist(a0, a1, b0, b1, box.hu, box.hv);
}
export function boxCorners(box) {
  const { cx, cz, c, s, hu, hv } = box;
  const ux = c * hu, uz = s * hu, vx = -s * hv, vz = c * hv;
  return [
    [cx - ux - vx, cz - uz - vz], [cx + ux - vx, cz + uz - vz],
    [cx + ux + vx, cz + uz + vz], [cx - ux + vx, cz - uz + vz],
  ];
}
// Separating axis test for two oriented boxes (with an optional gap).
export function boxesOverlap(a, b, gap = 0) {
  const axes = [[a.c, a.s], [-a.s, a.c], [b.c, b.s], [-b.s, b.c]];
  const dx = b.cx - a.cx, dz = b.cz - a.cz;
  for (const [ax, az] of axes) {
    const ra = a.hu * Math.abs(a.c * ax + a.s * az) + a.hv * Math.abs(-a.s * ax + a.c * az);
    const rb = b.hu * Math.abs(b.c * ax + b.s * az) + b.hv * Math.abs(-b.s * ax + b.c * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb + gap) return false;
  }
  return true;
}

export function pointInPoly(x, z, pts) { // pts: flat [x,z,...]
  let inside = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[2 * i], zi = pts[2 * i + 1], xj = pts[2 * j], zj = pts[2 * j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function polyBounds(pts) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], z = pts[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { x0, z0, x1, z1 };
}
export function polyCentroid(pts) {
  let a = 0, cx = 0, cz = 0;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xj = pts[2 * j], zj = pts[2 * j + 1], xi = pts[2 * i], zi = pts[2 * i + 1];
    const f = xj * zi - xi * zj; a += f; cx += (xj + xi) * f; cz += (zj + zi) * f;
  }
  if (Math.abs(a) < 1e-6) { let sx = 0, sz = 0; for (let i = 0; i < pts.length; i += 2) { sx += pts[i]; sz += pts[i + 1]; } return [sx / n, sz / n]; }
  return [cx / (3 * a), cz / (3 * a)];
}
export function polyArea(pts) {
  let a = 0; const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += pts[2 * j] * pts[2 * i + 1] - pts[2 * i] * pts[2 * j + 1];
  return a / 2;
}
// Principal axis of a polygon's vertices -> angle in x/z.
export function principalAngle(pts) {
  const [mx, mz] = polyCentroid(pts);
  let sxx = 0, szz = 0, sxz = 0;
  for (let i = 0; i < pts.length; i += 2) { const dx = pts[i] - mx, dz = pts[i + 1] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  return 0.5 * Math.atan2(2 * sxz, sxx - szz);
}
