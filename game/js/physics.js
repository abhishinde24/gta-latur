// Arcade auto-rickshaw physics. Pure JS (no Three.js).
// Heading h: forward = (-sin h, -cos h) in x/z, i.e. h = 0 faces north (-z),
// and increasing h turns LEFT (counter-clockwise seen from above).
import { clamp } from './geom.js';

export const TUNING = {
  maxSpeed: 19.5,      // m/s on road (~70 km/h)
  offroadMax: 8.5,     // m/s off road
  reverseMax: 5,
  accel: 6.2,          // m/s^2 at low speed
  brake: 14,
  rolling: 0.45,       // m/s^2 coast drag
  air: 0.0035,         // quadratic drag
  offroadDrag: 1.0,     // -> ~23 km/h top speed off road
  wheelbase: 1.95,
  steerLow: 0.62,      // max steer angle (rad) at low speed (tight lanes, U-turns: ~2.7 m radius)
  latMax: 6.8,         // m/s^2: lock is cut with speed so v * yawRate stays under this
  steerIn: 10,         // wheel easing in (critically damped, 1/s): 90% lock after ~0.4 s
  steerOut: 15,        // back to centre / counter-steer, a bit quicker (~0.26 s)
  grip: 9.0,           // lateral velocity damping
  handbrakeGrip: 1.3,
  radius: 0.72,        // collision circles (front and rear)
  circleOffset: 0.62,
};

// Closing speed (m/s) into another vehicle that counts as a bump (resolveDynamic).
export const BUMP_V = 0.6;

// Handling per vehicle type (the player can take any of them).
export const HANDLING = {
  auto: {},
  bike: { maxSpeed: 24, offroadMax: 10, accel: 8.5, brake: 15, wheelbase: 1.3, steerLow: 0.7, latMax: 9, steerIn: 12, steerOut: 17, grip: 11, radius: 0.45, offsets: [0.45, -0.45], lean: true },
  car: { maxSpeed: 28, offroadMax: 9, accel: 7.5, brake: 17, wheelbase: 2.5, steerLow: 0.58, latMax: 8, steerIn: 10, grip: 13, radius: 0.9, offsets: [1.15, -1.15] },
  tractor: { maxSpeed: 8.5, offroadMax: 7.5, accel: 3.0, brake: 9, wheelbase: 2.2, steerLow: 0.5, latMax: 5, steerIn: 8, steerOut: 12, grip: 12, radius: 1.05, offsets: [1.1, -1.1], offroadDrag: 0.3 },
  bus: { maxSpeed: 14, offroadMax: 6, accel: 2.6, brake: 8, wheelbase: 6.2, steerLow: 0.5, latMax: 3.5, steerIn: 6, steerOut: 9, grip: 10, radius: 1.3, offsets: [3.9, 1.3, -1.3, -3.9] },
};
HANDLING.bike2 = HANDLING.bike; HANDLING.autoTarp = HANDLING.auto;

export class VehiclePhysics {
  constructor(collisions, roadQuery, type = 'auto') {
    this.type = type;
    this.T = { ...TUNING, offsets: [TUNING.circleOffset, -TUNING.circleOffset], ...(HANDLING[type] || {}) };
    this.col = collisions;
    this.roadQuery = roadQuery; // (x, z) => boolean on road
    this.x = 0; this.z = 0; this.h = 0;
    this.vx = 0; this.vz = 0;
    this.steer = 0; this.yawRate = 0;
    this.steerIn = 0; this.steerVel = 0; // eased thumb input (-1..1) and its rate
    this.placed = 0; // bumped on place(): the renderer must not blend across a teleport
    this.onRoad = true; this.bump = 0;
    this._roadTimer = 0;
    this.dynamic = [];
  }
  place(x, z, h) { this.x = x; this.z = z; this.h = h; this.vx = this.vz = 0; this.steer = this.steerIn = this.steerVel = 0; this.yawRate = 0; this.placed++; }
  get forwardSpeed() { return this.vx * -Math.sin(this.h) + this.vz * -Math.cos(this.h); }
  get speed() { return Math.hypot(this.vx, this.vz); }

  // input: { throttle 0..1, brake 0..1, steer -1..1 (+1 = left), handbrake bool }
  step(dt, input) {
    const T = this.T;
    this._roadTimer -= dt;
    if (this._roadTimer <= 0) { this.onRoad = this.roadQuery(this.x, this.z); this._roadTimer = 0.1; }
    const sh = Math.sin(this.h), ch = Math.cos(this.h);
    const fx = -sh, fz = -ch, rx = ch, rz = -sh;
    let vF = this.vx * fx + this.vz * fz;
    let vR = this.vx * rx + this.vz * rz;
    const top = this.onRoad ? T.maxSpeed : T.offroadMax;

    // throttle / brake / reverse
    let a = 0;
    if (input.throttle > 0) {
      if (vF < -0.3) a += T.brake * input.throttle;
      else a += T.accel * input.throttle * clamp(1 - vF / top, -1, 1) * (vF < 4 ? 1.15 : 1);
    }
    if (input.brake > 0) {
      if (vF > 0.3) a -= T.brake * input.brake;
      else a -= T.accel * 0.7 * input.brake * clamp(1 + vF / T.reverseMax, 0, 1);
    }
    // drag
    const drag = T.rolling + T.air * vF * vF + (this.onRoad ? 0 : T.offroadDrag * Math.min(1, Math.abs(vF) / 3));
    if (Math.abs(vF) > 0.01) {
      const d = drag * dt * Math.sign(vF);
      vF = Math.abs(d) > Math.abs(vF) && !input.throttle && !input.brake ? 0 : vF - d;
    }
    if (input.handbrake) { vF -= Math.sign(vF) * Math.min(Math.abs(vF), 5 * dt); }
    vF += a * dt;
    if (!input.throttle && !input.brake && Math.abs(vF) < 0.08) vF = 0;

    // steering: the thumb input is digital, so the wheel eases in and out through a
    // critically damped filter (a tap is a gentle nudge, not a jerk), quicker back to centre.
    // Lock is cut with speed so v * yawRate stays under latMax; at walking pace the full
    // steerLow lock remains. The handbrake lets the nose swing further (slides).
    const sp = Math.abs(vF), s0 = this.steerIn;
    const w = input.steer === 0 || input.steer * s0 < 0 || Math.abs(input.steer) < Math.abs(s0) ? T.steerOut : T.steerIn;
    this.steerVel += (w * w * (input.steer - s0) - 2 * w * this.steerVel) * dt;
    this.steerIn = clamp(s0 + this.steerVel * dt, -1, 1);
    if (Math.abs(this.steerIn) === 1) this.steerVel = 0;
    const lat = T.latMax * (input.handbrake ? 1.6 : 1);
    const maxSteer = Math.min(T.steerLow, Math.atan(lat * T.wheelbase / Math.max(1e-3, sp * sp)));
    this.steer = this.steerIn * maxSteer;
    let yaw = (vF / T.wheelbase) * Math.tan(this.steer);
    if (input.handbrake && sp > 3) yaw *= 1.45;
    this.yawRate = yaw;
    this.h += yaw * dt;

    // lateral grip (drift when handbraking)
    const grip = input.handbrake ? T.handbrakeGrip : T.grip;
    vR *= Math.exp(-grip * dt);

    // Rebuild velocity on the axes it was measured on (the pre-yaw heading).
    // The body has now rotated, so next step part of this velocity shows up
    // as sideways slip, which grip removes quickly (or slowly on handbrake).
    this.vx = fx * vF + rx * vR;
    this.vz = fz * vF + rz * vR;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.resolve();
  }

  // Push the two body circles out of walls; remove the into-wall velocity
  // so the vehicle slides along instead of sticking.
  resolve() {
    const T = this.T;
    this.bump = Math.max(0, this.bump - 0.05);
    for (let iter = 0; iter < 4; iter++) {
      let any = false;
      for (const o of T.offsets) {
        const fx = -Math.sin(this.h), fz = -Math.cos(this.h);
        const cx = this.x + fx * o, cz = this.z + fz * o;
        const c = this.col.contact(cx, cz, T.radius);
        if (!c) continue;
        any = true;
        this.x += c.nx * (c.depth + 0.001);
        this.z += c.nz * (c.depth + 0.001);
        const vn = this.vx * c.nx + this.vz * c.nz;
        if (vn < 0) {
          const impact = -vn;
          this.vx -= c.nx * vn * 1.15; // small bounce
          this.vz -= c.nz * vn * 1.15;
          // scrape friction
          const k = 1 - Math.min(0.35, impact * 0.04);
          this.vx *= k; this.vz *= k;
          this.bump = Math.min(1, this.bump + impact * 0.12);
        }
        // Wall slide: turn the nose towards the wall tangent so the auto
        // scrapes along instead of grinding to a halt (lateral grip would
        // otherwise kill the sideways motion).
        const fdotn = fx * c.nx + fz * c.nz;
        if (fdotn < -0.05 && fdotn > -0.985) { // not when hitting dead-on
          let tx = -c.nz, tz = c.nx;
          if (tx * fx + tz * fz < 0) { tx = -tx; tz = -tz; }
          const target = Math.atan2(-tx, -tz);
          let d = target - this.h; d = Math.atan2(Math.sin(d), Math.cos(d));
          this.h += d * 0.06;
        }
      }
      if (!any) break;
    }
    this.resolveDynamic();
  }

  // Moving things (traffic, people) as circles in this.dynamic = [{x, z, r, ped?, agent?}].
  // People: the auto is pushed to a stop (all velocity towards them removed, no bounce).
  // Traffic: a gentle bump, and the other vehicle waits a moment.
  resolveDynamic() {
    const T = this.T, dyn = this.dynamic;
    if (!dyn || !dyn.length) return;
    for (let iter = 0; iter < 3; iter++) {
      let any = false;
      for (const o of T.offsets) {
        const fx = -Math.sin(this.h), fz = -Math.cos(this.h);
        const cx = this.x + fx * o, cz = this.z + fz * o;
        for (const d of dyn) {
          const dx = cx - d.x, dz = cz - d.z, dist = Math.hypot(dx, dz), min = T.radius + d.r + (d.ped ? 0.08 : 0);
          if (dist >= min) continue;
          any = true;
          const nx = dist > 1e-4 ? dx / dist : -fx, nz = dist > 1e-4 ? dz / dist : -fz;
          this.x += nx * (min - dist); this.z += nz * (min - dist);
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            if (d.ped) { this.vx -= nx * vn; this.vz -= nz * vn; this.vx *= 0.6; this.vz *= 0.6; d.ped.bumped = true; }
            else {
              // a real knock (closing faster than BUMP_V) is a bump: it counts for the police and the
              // other vehicle stops for a moment. Just leaning on it (throttle held against a stopped
              // vehicle: ~0.06 m/s gained per step, removed again here) is not a new bump every step,
              // and must not keep re-arming the other driver's wait, or both stay stuck for good.
              const knock = vn < -BUMP_V;
              if (knock) { this.hits = (this.hits || 0) + 1; this.bump = Math.min(1, this.bump + 0.3); if (d.agent) { d.agent.waitT = 1.2; d.agent.v *= 0.3; } }
              this.vx -= nx * vn * 1.25; this.vz -= nz * vn * 1.25; this.vx *= 0.8; this.vz *= 0.8;
            }
          }
        }
      }
      if (!any) break;
    }
  }
  circles(out = []) {
    const T = this.T, fx = -Math.sin(this.h), fz = -Math.cos(this.h);
    for (const o of T.offsets) out.push({ x: this.x + fx * o, z: this.z + fz * o, r: T.radius });
    return out;
  }
}
