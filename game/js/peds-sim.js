// Pedestrians: walkers on the road edges and people standing around markets,
// chowks and Ganj Golai. Pure JS. Nobody ever gets run over: people hop out
// of the way of the auto, and a final separation pass guarantees no overlap.
import { rng, clamp } from './geom.js';
import { edgePose, edgesNear } from './roadgraph.js';

export const PED_R = 0.32;
// Slapstick reaction to a punch (comic, nobody is hurt): knocked back ~1 m ('down', the
// knock-back runs in its first KB_T s), lies on the ground, gets up ('getup'), runs away
// from the player ('flee'), then stands / walks on as before. Timers are deterministic.
export const TORSO = 0.9; // a lying person's torso centre, from his heels along fallYaw
export const KB_T = 0.28, KB_DIST = 1.0, GETUP_T = 0.4, FLEE_T = 6, FLEE_V = 3.5;
// every reaction field, reset whenever a pool slot gets a new person
// (hail / hailYaw / nohail / walkOn: the fares loop, see setHail and spawnPassenger)
export const REACT0 = { bumped: false, downT: 0, downMax: 0, kbT: 0, kbx: 0, kbz: 0, fallYaw: 0, getT: 0, fleeT: 0, fx: 0, fz: 0, faceT: 0, greetAt: -1e9, punches: 0, hail: false, hailYaw: 0, hailX: 0, hailZ: 0, nohail: false, walkOn: false };
// people who can be punched (not while they are down or getting up)
export const punchable = (p) => p.active && p.kind !== 'down' && p.kind !== 'getup';

export class PedSim {
  constructor(graph, colliders, map, hotspots, opts = {}) {
    this.g = graph; this.col = colliders; this.map = map;
    this.hot = hotspots; // [{x, z, r0, r1, w}]
    this.R = rng(opts.seed ?? 777);
    this.max = opts.max ?? 70;
    this.target = opts.target ?? 30;
    this.despawnR = 230;
    this.peds = [];
    for (let i = 0; i < this.max; i++) this.peds.push({ active: false, i });
    this.time = 0; this._tick = 0;
    this.spawnLog = [];
    this.minClearance = Infinity; // smallest (distance - radii) to any vehicle ever seen
    this.zones = opts.zones || []; // busy streets: walkers spawn here more
  }
  get activeCount() { let n = 0; for (const p of this.peds) if (p.active) n++; return n; }
  setDensity(target) { this.target = Math.min(this.max, target); }

  update(dt, player) {
    this.time += dt;
    this._tick -= dt;
    if (this._tick <= 0) { this._tick = 0.3; this._manage(player); }
    for (const p of this.peds) if (p.active) this._step(p, dt, player);
  }

  _manage(player) {
    for (const p of this.peds) if (p.active && Math.hypot(p.x - player.x, p.z - player.z) > this.despawnR) p.active = false;
    let n = this.activeCount;
    const first = this.time < 0.5;
    for (let t = 0; t < (first ? 600 : 16) && n < this.target; t++) if (this._spawn(player, first ? 6 : 45)) n++;
  }

  _free(x, z) { return !this.col.blocked(x, z, PED_R + 0.05); }

  _spawn(player, minR) {
    const R = this.R;
    // ~half the people go to hotspots near the player (Golai, markets, chowks)
    const hs = this.hot.filter((h) => Math.hypot(h.x - player.x, h.z - player.z) < this.despawnR - 20);
    if (hs.length && R() < 0.72) {
      let tot = 0; for (const h of hs) tot += h.w;
      let x = R() * tot, h = hs[0];
      for (const q of hs) { x -= q.w; if (x <= 0) { h = q; break; } }
      const a = R() * Math.PI * 2, r = h.r0 + R() * (h.r1 - h.r0);
      const px = h.x + Math.cos(a) * r, pz = h.z + Math.sin(a) * r;
      if (Math.hypot(px - player.x, pz - player.z) < minR) return false;
      if (!this._free(px, pz) || this._crowded(px, pz, 0.9)) return false;
      if (!h.onRoadOk && this._onCarriageway(px, pz)) return false;
      return this._activate({ kind: 'stand', x: px, z: pz, yaw: R() * 6.28, speed: 0 }, player);
    }
    const ang = R() * Math.PI * 2, rad = minR + R() * (this.despawnR * 0.8 - minR);
    let cx = player.x + Math.cos(ang) * rad, cz = player.z + Math.sin(ang) * rad;
    const zs = this.zones.filter((z) => Math.hypot(z.x - player.x, z.z - player.z) < this.despawnR - 20);
    if (zs.length && R() < 0.6) { const z = zs[Math.floor(R() * zs.length)]; const a2 = R() * 6.283, r2 = Math.sqrt(R()) * z.r; cx = z.x + Math.cos(a2) * r2; cz = z.z + Math.sin(a2) * r2; }
    const cand = [];
    edgesNear(this.g, cx, cz, 40, (id) => { cand.push(id); });
    if (!cand.length) return false;
    const e = this.g.edges[cand[Math.floor(R() * cand.length)]];
    if (e.len < 4) return false;
    const side = R() < 0.5 ? 1 : -1, dir = R() < 0.5 ? 1 : -1;
    const s = R() * e.len;
    const q = edgePose(e, s, dir, side * (e.hw + 0.2));
    if (Math.hypot(q.x - player.x, q.z - player.z) < minR) return false;
    if (!this._free(q.x, q.z) || this._crowded(q.x, q.z, 0.9)) return false;
    return this._activate({ kind: 'walk', edge: e.i, dir, s, side, x: q.x, z: q.z, yaw: Math.atan2(-q.dx, -q.dz), speed: 1.0 + R() * 0.6 }, player);
  }
  _crowded(x, z, d) { for (const p of this.peds) if (p.active && Math.hypot(p.x - x, p.z - z) < d) return true; return false; }
  _onCarriageway(x, z) {
    const rg = this.map.roadGrid; let on = false;
    rg.forEachNear(x - 10, z - 10, x + 10, z + 10, (id) => {
      const dx = rg.bx[id] - rg.ax[id], dz = rg.bz[id] - rg.az[id], l2 = dx * dx + dz * dz;
      let t = l2 ? ((x - rg.ax[id]) * dx + (z - rg.az[id]) * dz) / l2 : 0; t = clamp(t, 0, 1);
      if (Math.hypot(rg.ax[id] + dx * t - x, rg.az[id] + dz * t - z) < rg.hw[id] + 0.3) { on = true; return false; }
    });
    return on;
  }
  _activate(props, player) {
    const p = this.peds.find((q) => !q.active);
    if (!p) return false;
    Object.assign(p, { active: true, hop: 0, dodgeT: 0, dvx: 0, dvz: 0, startleT: 0, phase: this.R() * 6.28, look: this.R() * 6.28,
      shirt: this.R(), legs: this.R(), skin: this.R(), tall: 0.92 + this.R() * 0.16, edge: -1, dir: 1, s: 0, side: 1, resumeT: 0 }, REACT0, props);
    this.spawnLog.push({ x: p.x, z: p.z, kind: p.kind, blocked: !this._free(p.x, p.z), dPlayer: Math.hypot(p.x - player.x, p.z - player.z) });
    if (this.spawnLog.length > 400) this.spawnLog.shift();
    return true;
  }

  // A driver whose vehicle the player just took: hops out, waves both arms and
  // jogs after the player for a few seconds, then gives up (comic, harmless).
  spawnDriver(x, z, yaw) {
    const p = this.peds.find((q) => !q.active) || this.peds[this.peds.length - 1];
    Object.assign(p, { active: true, kind: 'chaser', x, z, yaw, speed: 3.0, hop: 0.01, dodgeT: 0, startleT: 4, chaseT: 4, phase: 0, look: yaw,
      shirt: this.R(), legs: 0.6 + this.R() * 0.4, skin: this.R(), tall: 1, edge: -1, side: 1, resumeT: 0 }, REACT0, { nohail: true });
    return p;
  }

  // Fares: a person standing by the road waves the auto down, facing the road (yaw); he
  // first steps out to (tx, tz) at the road edge (stopping at anything in the way) and keeps
  // standing there (no rejoining his walk) until setHail(p, false). Dodging the auto and the
  // separation pass still apply. No RNG.
  setHail(p, on, yaw = p.yaw, tx = p.x, tz = p.z) {
    p.hail = !!on;
    if (on) { p.hailYaw = yaw; p.yaw = p.look = yaw; p.hailX = tx; p.hailZ = tz; }
  }
  // Fares: the passenger steps out of the player's auto at (x, z), facing yaw, with the look
  // he got in with (look: { shirt, legs, skin, tall }), walks to the road edge and on along it.
  // Takes a free pool slot; if there is none, the calm person furthest from (x, z) makes room
  // (never a hailer or someone knocked down). Every per-slot field is reset. No RNG.
  spawnPassenger(x, z, yaw, look) {
    let p = this.peds.find((q) => !q.active);
    if (!p) {
      let bd = -1;
      for (const q of this.peds) {
        if (q.hail || !(q.kind === 'stand' || q.kind === 'walk')) continue;
        const d = Math.hypot(q.x - x, q.z - z); if (d > bd) { bd = d; p = q; }
      }
      if (!p) return null;
    }
    // where he walks to: the nearest free point on a road edge (pedestrian lane), within 25 m
    let best = null;
    edgesNear(this.g, x, z, 25, (id) => {
      const e = this.g.edges[id];
      for (const side of [1, -1]) for (let s = 0; s <= e.len; s += 1) {
        const q = edgePose(e, s, 1, side * (e.hw + 0.2)), d = Math.hypot(q.x - x, q.z - z);
        if (d < 25 && (!best || d < best.d - 1e-9) && this._free(q.x, q.z)) best = { d, e: e.i, s, side, x: q.x, z: q.z };
      }
    });
    Object.assign(p, { active: true, kind: best ? 'cross' : 'stand', x, z, yaw, speed: 1.2, hop: 0, dodgeT: 0, dvx: 0, dvz: 0, startleT: 0, phase: 0, look: yaw,
      shirt: look.shirt, legs: look.legs, skin: look.skin, tall: look.tall, edge: best ? best.e : -1, dir: 1, s: best ? best.s : 0, side: best ? best.side : 1, resumeT: 0, chaseT: 0 }, REACT0,
      best ? { tx: best.x, tz: best.z, walkOn: true, nohail: true } : { nohail: true });
    return p;
  }

  // Horn: people nearby jump and look at you; walkers hurry.
  startle(x, z) {
    for (const p of this.peds) {
      if (!p.active || !punchable(p) || p.kind === 'flee') continue;
      if (Math.hypot(p.x - x, p.z - z) < 28) { p.startleT = 1.6; p.hop = Math.max(p.hop, 0.01); p.look = Math.atan2(-(x - p.x), -(z - p.z)); }
    }
  }
  // A scuffle at (x, z): people within r jump, look, and hop a couple of steps away from it.
  scare(x, z, r, except = null) {
    for (const p of this.peds) {
      if (!p.active || p === except || !punchable(p) || p.kind === 'flee') continue;
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      p.startleT = 1.6; p.hop = Math.max(p.hop, 0.01); p.look = Math.atan2(dx, dz); // looks at the scuffle
      if (p.kind === 'chaser') { p.kind = 'stand'; p.chaseT = 0; }
      const ux = d > 1e-3 ? dx / d : 1, uz = d > 1e-3 ? dz / d : 0;
      if (this._free(p.x + ux * 1.2, p.z + uz * 1.2)) { p.dodgeT = 0.55; p.dvx = ux * 3.2; p.dvz = uz * 3.2; }
    }
  }

  // The nearest person the player can punch: within reach, inside +-cone of heading h.
  punchTarget(x, z, h, reach = 1.4, cone = 55 * Math.PI / 180) {
    const fx = -Math.sin(h), fz = -Math.cos(h), cc = Math.cos(cone);
    let best = null, bd = Infinity;
    for (const p of this.peds) {
      if (!punchable(p)) continue;
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d > reach || d < 1e-3 || (dx * fx + dz * fz) / d < cc) continue;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  // Someone the player may greet: standing or walking, calm, within reach and in front of him,
  // not greeted in the last `again` s.
  greetTarget(x, z, h, reach = 1.6, cone = 55 * Math.PI / 180, again = 20) {
    const p = this.punchTarget(x, z, h, reach, cone);
    return p && (p.kind === 'stand' || p.kind === 'walk') && p.startleT <= 0 && p.dodgeT <= 0 && this.time - p.greetAt >= again ? p : null;
  }
  // turns to the player (at x, z) and stops for a moment
  greet(p, x, z, hold = 2.5) {
    if (p.kind === 'walk') { p.kind = 'stand'; p.resumeT = 0.5; } // walks on once the greeting is over
    p.look = p.yaw = Math.atan2(-(x - p.x), -(z - p.z)); p.faceT = hold; p.greetAt = this.time;
  }
  // Knocked down by the player standing at (fromX, fromZ). Deterministic (no RNG).
  hit(p, fromX, fromZ) {
    if (!punchable(p)) return false;
    let ux = p.x - fromX, uz = p.z - fromZ; const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
    // where the knock-back will leave him (it stops early at a wall or a vehicle)
    let ex = p.x, ez = p.z;
    for (let k = 0.1; k <= KB_DIST + 1e-6; k += 0.1) { const x = p.x + ux * k, z = p.z + uz * k; if (!this._free(x, z) || this._inVehicle(x, z, 0.03)) break; ex = x; ez = z; }
    // falls away from the punch if there is room to lie down there (from where he lands), else turned to a free side
    let best = 0, bs = -1;
    for (const da of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, Math.PI]) {
      const c = Math.cos(da), s = Math.sin(da), lx = ux * c - uz * s, lz = ux * s + uz * c;
      let n = 0; for (const k of [0.5, 1.0, 1.4, 1.8]) if (this._free(ex + lx * k, ez + lz * k) && !this._inVehicle(ex + lx * k, ez + lz * k, 0.15)) n++;
      if (n > bs) { bs = n; best = da; if (n === 4) break; }
    }
    const c = Math.cos(best), s = Math.sin(best);
    const lx = ux * c - uz * s, lz = ux * s + uz * c;
    const frac = (v) => v - Math.floor(v);
    Object.assign(p, { kind: 'down', kbT: KB_T, kbx: ux * KB_DIST / KB_T, kbz: uz * KB_DIST / KB_T, fallYaw: Math.atan2(lx, lz),
      downT: 0, downMax: KB_T + 1.6 + 0.8 * frac(p.shirt * 7.31 + p.punches * 0.37), getT: 0, fleeT: 0, dodgeT: 0, hop: 0, startleT: 0, chaseT: 0, faceT: 0,
      yaw: Math.atan2(ux, uz), look: Math.atan2(ux, uz), punches: p.punches + 1 });
    return true;
  }
  // inside (or within m of) a vehicle circle from the last separate() pass
  _inVehicle(x, z, m = 0) {
    if (this._vc) for (const c of this._vc) if (Math.hypot(x - c.x, z - c.z) < PED_R + c.r + m) return true;
    return false;
  }
  _react(p, dt, player) {
    if (p.kind === 'down') {
      p.downT += dt;
      if (p.kbT > 0) { // the knock-back slide: stops at walls and vehicles
        const st = Math.min(dt, p.kbT); p.kbT -= st;
        const nx = p.x + p.kbx * st, nz = p.z + p.kbz * st;
        if (this._free(nx, nz) && !this._inVehicle(nx, nz, 0.03)) { p.x = nx; p.z = nz; } else p.kbT = 0;
      }
      if (p.downT >= p.downMax) { p.kind = 'getup'; p.getT = 0; }
      return;
    }
    if (p.kind === 'getup') {
      p.getT += dt;
      if (p.getT >= GETUP_T) { p.kind = 'flee'; p.fleeT = FLEE_T; p.startleT = 0; }
      return;
    }
    // flee: run away from the player, turning off walls
    p.fleeT -= dt;
    if (p.fleeT <= 0) { p.kind = 'stand'; p.resumeT = p.edge >= 0 ? 0.8 : 0; p.fleeT = 0; return; }
    let ux = p.x - player.x, uz = p.z - player.z; const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
    const step = FLEE_V * dt;
    for (const da of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.2, -2.2]) {
      const c = Math.cos(da), s = Math.sin(da), lx = ux * c - uz * s, lz = ux * s + uz * c;
      const nx = p.x + lx * step, nz = p.z + lz * step;
      if (this._free(nx, nz) && this._free(p.x + lx * 0.8, p.z + lz * 0.8)) { p.x = nx; p.z = nz; p.fx = lx; p.fz = lz; p.yaw = Math.atan2(-lx, -lz); break; }
    }
  }

  _step(p, dt, player) {
    p.phase += dt * (p.kind === 'walk' ? 7 * p.speed : p.kind === 'flee' ? 7 * FLEE_V * 0.55 : 1.5);
    p.startleT = Math.max(0, p.startleT - dt);
    p.faceT = Math.max(0, p.faceT - dt);
    // hop animation (dodge or startle)
    if (p.hop > 0) { p.hop += dt; if (p.hop > 0.45) p.hop = 0; }
    if (p.kind === 'down' || p.kind === 'getup' || p.kind === 'flee') { p.bumped = false; this._react(p, dt, player); return; }
    // ---- dodge the player's moving auto
    // (also when the auto is creeping into him from a standstill: physics marks him `bumped`; without
    // this a person standing right in front of a stopped auto blocked it for good)
    const v = player.driving ? player.speed : 0, nudged = p.bumped && player.driving; p.bumped = false;
    if ((v > 0.6 || nudged) && p.dodgeT <= 0) {
      const fx = -Math.sin(player.h), fz = -Math.cos(player.h);
      const dx = p.x - player.x, dz = p.z - player.z;
      const ahead = dx * fx + dz * fz, lat = dx * -fz + dz * fx; // lat > 0: on the auto's left
      if (ahead > -1 && ahead < 3 + v * 1.3 && Math.abs(lat) < 1.9) {
        let side = Math.sign(lat) || (this.R() < 0.5 ? 1 : -1);
        // prefer the side that is not a wall
        const tx = p.x + -fz * side * 1.5, tz = p.z + fx * side * 1.5;
        if (!this._free(tx, tz)) side = -side;
        p.dodgeT = 0.55; p.dvx = -fz * side * 4.2; p.dvz = fx * side * 4.2; p.hop = 0.01;
        p.look = Math.atan2(-(player.x - p.x), -(player.z - p.z));
      }
    }
    if (p.dodgeT > 0) {
      p.dodgeT -= dt;
      const nx = p.x + p.dvx * dt, nz = p.z + p.dvz * dt;
      if (this._free(nx, nz)) { p.x = nx; p.z = nz; }
      if (p.dodgeT <= 0 && p.kind === 'walk') p.kind = 'stand', p.resumeT = 1.5;
      return;
    }
    if (p.kind === 'stand') {
      if (p.hail) { // waving the auto down from the road edge, facing the road
        const dx = p.hailX - p.x, dz = p.hailZ - p.z, d = Math.hypot(dx, dz);
        if (d > 0.05) { const st = Math.min(d, 1.3 * dt), nx = p.x + (dx / d) * st, nz = p.z + (dz / d) * st; if (this._free(nx, nz)) { p.x = nx; p.z = nz; } else { p.hailX = p.x; p.hailZ = p.z; } }
        p.yaw = p.look = p.hailYaw; return;
      }
      if (p.faceT > 0) return; // turned to greet the player
      if (p.resumeT > 0) { p.resumeT -= dt; if (p.resumeT <= 0 && p.edge >= 0) this._rejoin(p); }
      p.yaw += Math.sin(this.time * 0.3 + p.phase) * dt * 0.2;
      return;
    }
    if (p.kind === 'chaser') {
      p.chaseT -= dt; p.startleT = Math.max(p.startleT, 0.2);
      const dx = player.x - p.x, dz = player.z - p.z, d = Math.hypot(dx, dz);
      if (p.chaseT <= 0 || d > 40) { p.kind = 'stand'; p.startleT = 0; return; } // gives up
      if (d > 3) { const nx = p.x + (dx / d) * 3.0 * dt, nz = p.z + (dz / d) * 3.0 * dt; if (this._free(nx, nz)) { p.x = nx; p.z = nz; } }
      p.yaw = Math.atan2(-dx, -dz); p.look = p.yaw;
      return;
    }
    if (p.kind === 'cross') {
      const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
      if (d < 0.2 && p.walkOn) { p.walkOn = false; p.kind = 'walk'; return; } // a passenger who got out: on along the road edge
      if (d < 0.2) { p.kind = 'stand'; p.resumeT = 1 + this.R() * 3; p.side = -p.side; return; }
      const sp = 1.2 * (p.startleT > 0 ? 1.8 : 1);
      p.x += (dx / d) * Math.min(d, sp * dt); p.z += (dz / d) * Math.min(d, sp * dt); p.yaw = Math.atan2(-dx, -dz);
      return;
    }
    // ---- walk along the road edge
    const e = this.g.edges[p.edge];
    if (this.zones.length && this.R() < dt * 0.08 && this.zones.some((z) => Math.hypot(p.x - z.x, p.z - z.z) < z.r)) {
      const q = edgePose(e, clamp(p.s, 0, e.len), p.dir, -p.side * (e.hw + 0.2));
      if (this._free(q.x, q.z)) { p.kind = 'cross'; p.tx = q.x; p.tz = q.z; return; } // cross between the vehicles
    }
    const sp = p.speed * (p.startleT > 0 ? 1.8 : 1);
    p.s += sp * dt;
    if (p.s >= e.len) {
      // pedestrians may walk either way down any street (one-way or not)
      const opts = this.g.nodes[p.dir > 0 ? e.b : e.a].all.filter((n) => n.e !== p.edge);
      if (!opts.length) { p.dir = -p.dir; p.s = 0; }
      else { const o = opts[Math.floor(this.R() * opts.length)]; p.edge = o.e; p.dir = o.dir; p.s = 0; }
    }
    const e2 = this.g.edges[p.edge];
    const q = edgePose(e2, clamp(p.s, 0, e2.len), p.dir, p.side * (e2.hw + 0.2));
    if (!this._free(q.x, q.z)) { p.dir = -p.dir; p.s = e2.len - p.s; return; }
    p.x = q.x; p.z = q.z;
    p.yaw = Math.atan2(-q.dx, -q.dz);
  }
  _rejoin(p) {
    const e = this.g.edges[p.edge];
    // find our place on the edge again
    let best = 0, bd = Infinity;
    for (let s = 0; s <= e.len; s += 1) { const q = edgePose(e, s, p.dir, p.side * (e.hw + 0.2)); const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd) { bd = d; best = s; } }
    if (bd < 3) { p.s = best; p.kind = 'walk'; }
  }

  // Final guarantee, run after vehicles moved: push every person out of every
  // vehicle circle (player auto + traffic). Records the minimum clearance.
  separate(circles) {
    this._vc = circles; // the knock-back (hit / _react) keeps clear of these until the next pass
    for (const p of this.peds) {
      if (!p.active) continue;
      for (const c of circles) {
        const dx = p.x - c.x, dz = p.z - c.z;
        const min = PED_R + c.r;
        const d = Math.hypot(dx, dz);
        if (d < min + 0.02) {
          this.pushes = (this.pushes || 0) + 1;
          const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
          p.x = c.x + nx * (min + 0.03); p.z = c.z + nz * (min + 0.03);
          if (p.kind === 'walk') { p.kind = 'stand'; p.resumeT = 2; }
          p.hop = Math.max(p.hop, 0.01);
        }
        // someone lying down (or getting up) also has his torso ~0.9 m along fallYaw: keep that clear too
        if (p.kind === 'down' || p.kind === 'getup') {
          const bx = p.x + Math.sin(p.fallYaw) * TORSO, bz = p.z + Math.cos(p.fallYaw) * TORSO;
          const ex = bx - c.x, ez = bz - c.z, e = Math.hypot(ex, ez);
          if (e < min + 0.02) { const nx = e > 1e-4 ? ex / e : 1, nz = e > 1e-4 ? ez / e : 0, k = min + 0.03 - e; p.x += nx * k; p.z += nz * k; this.pushes = (this.pushes || 0) + 1; }
        }
      }
    }
    // measure after separation
    for (const p of this.peds) {
      if (!p.active) continue;
      const lying = p.kind === 'down' || p.kind === 'getup';
      for (const c of circles) {
        let d = Math.hypot(p.x - c.x, p.z - c.z) - (PED_R + c.r);
        if (lying) d = Math.min(d, Math.hypot(p.x + Math.sin(p.fallYaw) * TORSO - c.x, p.z + Math.cos(p.fallYaw) * TORSO - c.z) - (PED_R + c.r));
        if (d < this.minClearance) this.minClearance = d;
      }
    }
  }
  // circles for the player's physics (pedestrians stop the auto)
  obstaclesNear(x, z, r, out = []) {
    for (const p of this.peds) if (p.active && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) out.push({ x: p.x, z: p.z, r: PED_R, ped: p });
    return out;
  }
}

// Places where people gather (positions from the layout): the Golai gateway and
// arcade footpath, the courtyard, the photo-01 street stalls and handcarts,
// markets, chowks, the bus stand.
export function buildHotspots(layout) {
  const out = [];
  for (const L of layout.landmarks) {
    if (L.kind === 'golai') {
      const gb = L.gateBearing ?? 0;
      // in front of the temple gateway (people stand right out into the road edge, photos 01/02)
      out.push({ x: L.x + Math.cos(gb) * (L.r + 3.5), z: L.z + Math.sin(gb) * (L.r + 3.5), r0: 0.5, r1: 4.5, w: 10, onRoadOk: true });
      // the arcade footpath all round
      out.push({ x: L.x, z: L.z, r0: L.r + 0.55, r1: L.r + 1.3, w: 8 });
      // a few inside the open courtyard
      if (L.rIn) out.push({ x: L.x, z: L.z, r0: Math.max(L.templeR || 8, 9) + 1.2, r1: L.rIn - 1.0, w: 3 });
    } else if (L.kind === 'market' || /Market/.test(L.name)) out.push({ x: L.x, z: L.z, r0: 2, r1: 16, w: 3 });
    else if (L.kind === 'busstand') out.push({ x: L.x, z: L.z, r0: 0, r1: 22, w: 2.5 });
    else if (L.kind === 'temple') out.push({ x: L.x, z: L.z, r0: 6, r1: 16, w: 1.5 });
    else if (L.kind === 'chowk') out.push({ x: L.x, z: L.z, r0: (L.pedestalR || 2) + 2, r1: 14, w: 1 });
    else if (L.kind === 'station' || L.kind === 'college') out.push({ x: L.x, z: L.z, r0: 8, r1: 22, w: 1 });
  }
  // vendors at handcarts and chai stalls
  const c = layout.clutter;
  if (c) {
    for (const k of c.carts) out.push({ x: k.x, z: k.z, r0: 1.0, r1: 2.2, w: 1.2, onRoadOk: true });
    for (const t of c.tapris) out.push({ x: t.x, z: t.z, r0: 1.6, r1: 3.5, w: 1.5, onRoadOk: true });
  }
  return out;
}
