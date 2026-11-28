// On-foot player: simple walk / run with collision against buildings,
// parked or moving vehicles and the auto. Pure JS (no Three.js).
// Same heading convention as the auto: forward = (-sin h, -cos h).
export const WALK = { walk: 1.7, run: 4.6, back: 1.0, turn: 2.6, radius: 0.33 };
// metres per gait cycle (two steps) at speed s: short steps when slow, 0.68 m steps at
// a walk, 1.4 m at a run. phase advances 2 PI per cycle, so the feet (player.js) stay planted.
export function cycleLength(s) {
  return s <= WALK.walk ? 1.36 * (0.55 + 0.45 * s / WALK.walk) : 1.36 + (2.8 - 1.36) * Math.min(1, (s - WALK.walk) / (WALK.run - WALK.walk));
}

export class Walker {
  constructor(colliders) {
    this.col = colliders;
    this.x = 0; this.z = 0; this.h = 0; this.v = 0; this.phase = 0;
    this.dynamic = [];
    this.holdT = 0;
  }
  place(x, z, h) { this.x = x; this.z = z; this.h = h; this.v = 0; this.placed = (this.placed || 0) + 1; } // placed: renderer must not blend across a teleport
  get forwardSpeed() { return this.v; }
  get speed() { return Math.abs(this.v); }
  // inp: {throttle, brake, steer (+1 left), run}
  step(dt, inp) {
    this.h += inp.steer * WALK.turn * dt;
    this.holdT = inp.throttle ? this.holdT + dt : 0;
    const run = inp.run || this.holdT > 1.2; // touch: keep holding GO to break into a run
    const target = inp.throttle ? (run ? WALK.run : WALK.walk) : inp.brake ? -WALK.back : 0;
    this.v += Math.max(-8 * dt, Math.min(8 * dt, target - this.v));
    const fx = -Math.sin(this.h), fz = -Math.cos(this.h);
    this.x += fx * this.v * dt; this.z += fz * this.v * dt;
    this.phase += Math.abs(this.v) * dt * 2 * Math.PI / cycleLength(Math.abs(this.v));
    // walls and solid things
    for (let i = 0; i < 4; i++) {
      const c = this.col.contact(this.x, this.z, WALK.radius);
      if (!c) break;
      this.x += c.nx * (c.depth + 0.001); this.z += c.nz * (c.depth + 0.001);
    }
    // moving vehicles / the parked auto
    for (const d of this.dynamic) {
      const dx = this.x - d.x, dz = this.z - d.z, dist = Math.hypot(dx, dz), min = WALK.radius + d.r;
      if (dist < min && dist > 1e-4) { this.x = d.x + (dx / dist) * min; this.z = d.z + (dz / dist) * min; }
    }
  }
}
