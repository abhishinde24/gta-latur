// Traffic police "heat" and the chase. Pure JS (rendered by crowd-render.js).
// Friendly and comic: police ride motorbikes (a jeep joins at full heat),
// follow you over the road graph, pull alongside and never ram. If they stop
// you, a havaldar writes a challan; if you lose them for a while they give up.
import { rng, clamp } from './geom.js';
import { edgePose, edgesNear } from './roadgraph.js';

export const HEAT_MAX = 3;
const UNIT = {
  pbike: { len: 1.9, r: 0.55, vmax: 21, accel: 7 },
  jeep: { len: 3.9, r: 0.95, vmax: 18, accel: 5 },
};

export class PoliceSim {
  constructor(graph, colliders, opts = {}) {
    this.g = graph; this.col = colliders;
    this.R = rng(opts.seed ?? 911);
    this.units = [];
    for (let i = 0; i < 4; i++) this.units.push({ active: false, i });
    this.heat = 0; this.calmT = 0; this.escapeT = 0; this.slowT = 0;
    this.state = 'idle'; this.caughtT = 0; this.challans = 0; this.escapes = 0; this.lastFine = 0;
    this.whistleT = 0; this.ignoreT = 0; this.spawnT = 0; this.time = 0;
    this.spawnLog = []; this.log = [];
    this.onCaught = null; this.onEscape = null; this.onWhistle = null;
  }
  get activeCount() { let n = 0; for (const u of this.units) if (u.active) n++; return n; }
  addHeat(a, why) {
    if (this.state === 'caught') return;
    const before = this.heat;
    this.heat = clamp(this.heat + a, 0, HEAT_MAX);
    this.calmT = 0;
    if (Math.floor(before * 4) !== Math.floor(this.heat * 4)) this.log.push({ t: this.time, why, heat: this.heat });
    if (this.log.length > 50) this.log.shift();
  }
  setHeat(v) { this.heat = clamp(v, 0, HEAT_MAX); this.calmT = 0; this.escapeT = 0; }
  wanted() { return this.heat <= 0.01 ? 0 : Math.min(3, Math.ceil(this.heat)) + (this.heat >= 2.8 ? 1 : 0); }

  // line of sight on the ground (thin poles and parked bikes do not block it)
  los(ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    for (let s = 2; s < d - 2; s += 2.5) { const t = s / d; if (this.col.blocked(ax + (bx - ax) * t, az + (bz - az) * t, 0.3, 1.2)) return false; }
    return true;
  }

  // player: {x, z, h, speed, circles}; peds: array of people (police slow down for them)
  update(dt, player, peds) {
    this.time += dt;
    // ---- caught scene: everyone stops; then the heat is reset and they leave
    if (this.state === 'caught') {
      this.caughtT -= dt;
      for (const u of this.units) if (u.active) u.v = Math.max(0, u.v - 8 * dt);
      if (this.caughtT <= 0) { this.state = 'idle'; this.heat = 0; for (const u of this.units) if (u.active) u.mode = 'leave'; }
      return;
    }
    // ---- spawn / despawn
    this.spawnT -= dt;
    const want = this.wanted();
    if (this.spawnT <= 0) {
      this.spawnT = 1.5;
      let n = 0; for (const u of this.units) if (u.active && u.mode !== 'leave') n++;
      if (n < want && !this._spawn(player, (n >= 3 || (this.heat >= 2.8 && !this.units.some((u) => u.active && u.type === 'jeep'))) ? 'jeep' : 'pbike')) this.spawnT = 0.2; // retry soon
    }
    for (const u of this.units) if (u.active && u.mode === 'leave' && (Math.hypot(u.x - player.x, u.z - player.z) > 160 || this.time - u.leaveAt > 10)) u.active = false;
    // ---- chase
    let seen = false, near = false;
    for (const u of this.units) {
      if (!u.active) continue;
      if (u.mode === 'leave' && !u.leaveAt) u.leaveAt = this.time;
      const d = Math.hypot(u.x - player.x, u.z - player.z);
      const sees = d < 120 && this.los(u.x, u.z, player.x, player.z);
      if (u.mode !== 'leave' && sees) seen = true;
      if (u.mode !== 'leave' && sees && d < 7.5) near = true;
      this._drive(u, dt, player, peds, sees, d);
    }
    // ---- whistle: if you ignore it and keep driving fast, the heat rises
    if (near) {
      this.whistleT -= dt;
      if (this.whistleT <= 0) { this.whistleT = 3; this.ignoreT = 0; if (this.onWhistle) this.onWhistle(); }
      if (player.speed > 6) { this.ignoreT += dt; if (this.ignoreT > 3) { this.addHeat(0.3, 'ignored the whistle'); this.ignoreT = 0; } }
    }
    // ---- caught: a police unit is right next to you and you are (almost) stopped for ~2 s
    if (near && player.speed < 2.5 && this.heat > 0) this.slowT += dt; else this.slowT = Math.max(0, this.slowT - dt * 0.5);
    if (this.slowT > 2) {
      this.slowT = 0; this.state = 'caught'; this.caughtT = 5; this.challans++;
      this.lastFine = this.heat < 1.5 ? 200 : this.heat < 2.5 ? 500 : 1000;
      if (this.onCaught) this.onCaught(this.lastFine);
      return;
    }
    // ---- escape: out of sight long enough -> they give up
    if (this.heat > 0) {
      if (seen) this.escapeT = 0; else this.escapeT += dt;
      if (this.escapeT > 12 && this.activeCount > 0) { this.heat = 0; this.escapes++; for (const u of this.units) if (u.active) u.mode = 'leave'; if (this.onEscape) this.onEscape(); }
      // calm driving with nobody chasing: the heat slowly fades
      this.calmT += dt;
      if (!seen && this.calmT > 6) this.heat = Math.max(0, this.heat - 0.08 * dt);
    } else this.escapeT = 0;
  }

  _spawn(player, type) {
    const R = this.R;
    for (let tries = 0; tries < 60; tries++) {
      const a = R() * Math.PI * 2, rad = 70 + R() * 80;
      const cx = player.x + Math.cos(a) * rad, cz = player.z + Math.sin(a) * rad;
      const cand = []; edgesNear(this.g, cx, cz, 40, (id) => { cand.push(id); });
      if (!cand.length) continue;
      const e = this.g.edges[cand[Math.floor(R() * cand.length)]];
      const p = edgePose(e, R() * e.len, 1, 0);
      const d = Math.hypot(p.x - player.x, p.z - player.z);
      if (d < 50 || this.col.blocked(p.x, p.z, UNIT[type].r)) continue;
      if (this.units.some((u) => u.active && Math.hypot(u.x - p.x, u.z - p.z) < 15)) continue;
      const u = this.units.find((q) => !q.active); if (!u) return false;
      Object.assign(u, { active: true, type, T: UNIT[type], x: p.x, z: p.z, yaw: Math.atan2(-p.dx, -p.dz), v: 0, mode: 'chase', path: [], pathT: 0, leaveAt: 0, flash: R() * 6 });
      this.spawnLog.push({ x: p.x, z: p.z, type, dPlayer: d, edge: e.i, blocked: false });
      return true;
    }
    return false;
  }

  // nearest graph node
  _node(x, z) {
    let best = -1, bd = Infinity;
    edgesNear(this.g, x, z, 60, (id) => {
      const e = this.g.edges[id];
      for (const n of [e.a, e.b]) { const N = this.g.nodes[n], d = Math.hypot(N.x - x, N.z - z); if (d < bd) { bd = d; best = n; } }
    });
    return best;
  }
  // Dijkstra over the road graph (bounded), returns node positions to follow
  _path(fromX, fromZ, toX, toZ) {
    const s = this._node(fromX, fromZ), t = this._node(toX, toZ);
    if (s < 0 || t < 0) return [];
    const dist = new Map([[s, 0]]), prev = new Map(), open = [[0, s]];
    let it = 0;
    while (open.length && it++ < 4000) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [d, n] = open.splice(bi, 1)[0];
      if (n === t) break;
      if (d > (dist.get(n) ?? Infinity)) continue;
      for (const o of this.g.nodes[n].all) { // police may go either way down a street
        const e = this.g.edges[o.e], m = o.dir > 0 ? e.b : e.a, nd = d + e.len;
        if (nd < (dist.get(m) ?? Infinity)) { dist.set(m, nd); prev.set(m, n); open.push([nd, m]); }
      }
    }
    if (!prev.has(t) && s !== t) return [];
    const out = []; let n = t;
    while (n !== undefined && n !== s) { out.push(this.g.nodes[n]); n = prev.get(n); }
    return out.reverse().map((N) => ({ x: N.x, z: N.z }));
  }

  _drive(u, dt, player, peds, sees, d) {
    const T = u.T;
    u.flash += dt;
    let tx, tz, vDes;
    if (u.mode === 'leave') {
      // ride away from the player
      tx = u.x + (u.x - player.x); tz = u.z + (u.z - player.z); vDes = 9;
    } else if (sees && d < 40) {
      // pull alongside: aim for a point beside the player, slightly ahead; never ram
      const fx = -Math.sin(player.h), fz = -Math.cos(player.h), rx = Math.cos(player.h), rz = -Math.sin(player.h);
      const side = ((u.x - player.x) * rx + (u.z - player.z) * rz) >= 0 ? 1 : -1;
      tx = player.x + rx * side * 2.8 + fx * 1.2; tz = player.z + rz * side * 2.8 + fz * 1.2;
      vDes = d > 10 ? T.vmax : Math.max(0, player.speed + (d > 5 ? 2 : 0));
    } else {
      u.pathT -= dt;
      if (u.pathT <= 0 || !u.path.length) { u.pathT = 1.5; u.path = this._path(u.x, u.z, player.x, player.z); }
      while (u.path.length && Math.hypot(u.path[0].x - u.x, u.path[0].z - u.z) < 4) u.path.shift();
      const p = u.path[0] || { x: player.x, z: player.z };
      tx = p.x; tz = p.z; vDes = T.vmax;
    }
    // slow down for people ahead
    const fx = -Math.sin(u.yaw), fz = -Math.cos(u.yaw);
    if (peds) for (const p of peds) {
      if (!p.active) continue;
      const dx = p.x - u.x, dz = p.z - u.z, ahead = dx * fx + dz * fz;
      if (ahead > 0 && ahead < 8 && Math.abs(dx * -fz + dz * fx) < T.r + 0.8) vDes = Math.min(vDes, Math.max(0, (ahead - 2) * 1.2));
    }
    // steer and move
    const want = Math.atan2(-(tx - u.x), -(tz - u.z));
    let dy = want - u.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    u.yaw += clamp(dy, -2.6 * dt, 2.6 * dt);
    if (Math.abs(dy) > 1.2) vDes = Math.min(vDes, 5);
    u.v += clamp(vDes - u.v, -9 * dt, T.accel * dt);
    u.x += -Math.sin(u.yaw) * u.v * dt; u.z += -Math.cos(u.yaw) * u.v * dt;
    // walls: slide along them
    for (let i = 0; i < 3; i++) { const c = this.col.contact(u.x, u.z, T.r); if (!c) break; u.x += c.nx * c.depth; u.z += c.nz * c.depth; }
    // keep a respectful distance from the player's vehicle (no ramming)
    for (const c of player.circles) {
      const dx = u.x - c.x, dz = u.z - c.z, dd = Math.hypot(dx, dz), min = T.r + c.r + 0.6;
      if (dd < min && dd > 1e-4) { u.x = c.x + (dx / dd) * min; u.z = c.z + (dz / dd) * min; u.v = Math.min(u.v, player.speed); }
    }
  }
  circlesOf(u, out = []) {
    const fx = -Math.sin(u.yaw), fz = -Math.cos(u.yaw), o = u.type === 'jeep' ? 1.1 : 0;
    if (o) { out.push({ x: u.x + fx * o, z: u.z + fz * o, r: u.T.r, police: u }); out.push({ x: u.x - fx * o, z: u.z - fz * o, r: u.T.r, police: u }); }
    else out.push({ x: u.x, z: u.z, r: u.T.r, police: u });
    return out;
  }
  obstacles(out = []) { for (const u of this.units) if (u.active) this.circlesOf(u, out); return out; }
}
