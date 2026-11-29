// Traffic simulation on the road graph. Pure JS (rendered by traffic-render.js).
// Vehicles keep LEFT, follow the vehicle ahead, slow for the player and for
// pedestrians, turn at junctions and respect one-way streets. Only a ring
// around the player is simulated: agents spawn and despawn as it moves.
import { rng, clamp } from './geom.js';
import { edgePose, edgesNear } from './roadgraph.js';

export const VTYPES = {
  bike:    { len: 1.9, half: 0.4, r: 0.55, circles: 1, vmin: 9, vmax: 13 },
  bike2:   { len: 1.9, half: 0.4, r: 0.55, circles: 1, vmin: 8, vmax: 12 }, // two riders
  auto:    { len: 2.7, half: 0.7, r: 0.75, circles: 2, vmin: 8, vmax: 11 },
  autoTarp:{ len: 2.7, half: 0.7, r: 0.75, circles: 2, vmin: 7, vmax: 10 }, // blue tarp top
  car:     { len: 3.9, half: 0.85, r: 0.9, circles: 2, vmin: 10, vmax: 15 },
  bus:     { len: 10.5, half: 1.25, r: 1.3, circles: 4, vmin: 9, vmax: 12, majorOnly: true },
  tractor: { len: 4.6, half: 1.0, r: 1.05, circles: 2, vmin: 5, vmax: 7 },
};
export const TYPE_NAMES = Object.keys(VTYPES);
// photos 01/06: mostly autos and motorbikes, a few cars, an occasional bus / tractor
const MIX_MAJOR = { bike: 26, bike2: 10, auto: 30, autoTarp: 8, car: 14, bus: 4, tractor: 3 };
const MIX_MINOR = { bike: 38, bike2: 14, auto: 28, autoTarp: 8, car: 7, bus: 0, tractor: 3 };

function pick(R, mix) {
  let tot = 0; for (const k in mix) tot += mix[k];
  let x = R() * tot;
  for (const k in mix) { x -= mix[k]; if (x <= 0) return k; }
  return 'bike';
}
function angDiff(a, b) { let d = a - b; return Math.atan2(Math.sin(d), Math.cos(d)); }

// Lateral offset (to the left of travel) for a vehicle type on an edge.
export function laneOffset(e, T) {
  if (e.oneway) return clamp(e.hw * 0.25, 0, e.hw - T.half - 0.3);
  return clamp(e.hw * 0.5, Math.min(1.0, e.hw - T.half - 0.25), e.hw - T.half - 0.25);
}

export class TrafficSim {
  constructor(graph, colliders, opts = {}) {
    this.g = graph; this.col = colliders;
    this.R = rng(opts.seed ?? 4242);
    this.max = opts.max ?? 40;
    this.target = opts.target ?? 20;
    this.despawnR = opts.despawnR ?? 520;
    this.agents = [];
    for (let i = 0; i < this.max; i++) this.agents.push({ active: false, i });
    this.spawnLog = []; // for tests: {x, z, dPlayer, blocked, nearOther}
    this._tick = 0;
    this.time = 0;
    this.honkT = 0;
    this.zones = opts.zones || []; // [{x, z, r, w, slow}] busy streets: spawn bias + crawling speed
  }
  get activeCount() { let n = 0; for (const a of this.agents) if (a.active) n++; return n; }
  setDensity(target, despawnR) { this.target = Math.min(this.max, target); this.despawnR = despawnR; }

  // player: {x, z, h, circles:[{x,z,r}], speed}; peds: array of {x, z, active}
  update(dt, player, peds) {
    this.time += dt;
    this._tick -= dt;
    if (this._tick <= 0) { this._tick = 0.25; this._manage(player); }
    const act = this._act || (this._act = []);
    act.length = 0;
    for (const a of this.agents) if (a.active) act.push(a);
    for (const a of act) this._drive(a, dt, act, player, peds);
  }

  // A horn blast: vehicles ahead of the player pull over to the left and slow.
  honk(px, pz, h) {
    const fx = -Math.sin(h), fz = -Math.cos(h);
    for (const a of this.agents) {
      if (!a.active) continue;
      const dx = a.x - px, dz = a.z - pz, d = Math.hypot(dx, dz);
      if (d < 45 && (dx * fx + dz * fz) > -5) a.pullT = 2.5;
    }
  }

  _manage(player) {
    // despawn far / stuck agents
    for (const a of this.agents) {
      if (!a.active) continue;
      const d = Math.hypot(a.x - player.x, a.z - player.z);
      if (d > this.despawnR || a.dead) a.active = false;
    }
    // spawn up to a few per tick
    let n = this.activeCount;
    const first = this.time < 0.5;
    for (let tries = 0; tries < (first ? 400 : 12) && n < this.target; tries++) {
      if (this._spawn(player, first ? 25 : 70)) n++;
    }
  }

  _spawn(player, minR0) {
    let minR = minR0;
    const R = this.R;
    const maxR = Math.min(this.despawnR * 0.85, 420);
    const ang = R() * Math.PI * 2, rad = minR < 20 ? minR + R() * 110 : minR < 50 ? minR + R() * 220 : minR + Math.sqrt(R()) * (maxR - minR);
    let cx = player.x + Math.cos(ang) * rad, cz = player.z + Math.sin(ang) * rad;
    // busy-street bias: about half the spawns go to the weighted zones within range
    const zs = this.zones.filter((z) => Math.hypot(z.x - player.x, z.z - player.z) < maxR);
    if (zs.length && R() < 0.55) {
      let tot = 0; for (const z of zs) tot += z.w;
      let x = R() * tot, zone = zs[0];
      for (const z of zs) { x -= z.w; if (x <= 0) { zone = z; break; } }
      const a2 = R() * Math.PI * 2, r2 = Math.sqrt(R()) * zone.r;
      cx = zone.x + Math.cos(a2) * r2; cz = zone.z + Math.sin(a2) * r2;
      minR = Math.min(minR, 30);
    }
    const cand = [];
    edgesNear(this.g, cx, cz, 60, (id) => { cand.push(id); });
    if (!cand.length) return false;
    const e = this.g.edges[cand[Math.floor(R() * cand.length)]];
    const type = pick(R, e.major ? MIX_MAJOR : MIX_MINOR);
    const T = VTYPES[type];
    if (T.majorOnly && !e.major) return false;
    if (e.len < T.len + 2) return false;
    const dir = e.oneway ? 1 : (R() < 0.5 ? 1 : -1);
    const s = T.len / 2 + R() * (e.len - T.len);
    const lat = laneOffset(e, T);
    const p = edgePose(e, s, dir, lat);
    const dPlayer = Math.hypot(p.x - player.x, p.z - player.z);
    if (dPlayer < Math.max(minR, 25)) return false;
    let nearOther = false;
    for (const o of this.agents) if (o.active && Math.hypot(o.x - p.x, o.z - p.z) < 12) { nearOther = true; break; }
    if (nearOther) return false;
    const blocked = this.col.blocked(p.x, p.z, T.r);
    if (blocked) return false;
    const a = this.agents.find((q) => !q.active);
    if (!a) return false;
    Object.assign(a, {
      active: true, dead: false, type, T, edge: e.i, dir, s, lat, latT: lat,
      v: T.vmin * 0.6, vmax: T.vmin + R() * (T.vmax - T.vmin), x: p.x, z: p.z,
      yaw: Math.atan2(-p.dx, -p.dz), next: null, waitT: 0, stuckT: 0, ghostT: 0, pullT: 0,
      tint: R(), phase: R() * 10,
    });
    this.spawnLog.push({ x: p.x, z: p.z, dPlayer, blocked, nearOther, type });
    if (this.spawnLog.length > 400) this.spawnLog.shift();
    return true;
  }

  _chooseNext(a) {
    const e = this.g.edges[a.edge];
    const node = this.g.nodes[a.dir > 0 ? e.b : e.a];
    const here = edgePose(e, e.len - 0.01, a.dir);
    let opts = node.out.filter((o) => o.e !== a.edge);
    if (a.T.majorOnly) opts = opts.filter((o) => this.g.edges[o.e].major);
    if (!opts.length) {
      // dead end: turn around if the street is two-way, otherwise vanish
      return e.oneway ? null : { e: a.edge, dir: -a.dir, uturn: true };
    }
    let tot = 0; const w = [];
    for (const o of opts) {
      const oe = this.g.edges[o.e];
      const p = edgePose(oe, 0.01, o.dir);
      const dot = p.dx * here.dx + p.dz * here.dz;
      let wt = dot > 0.7 ? 4 : dot > -0.2 ? 1.5 : 0.4;
      if (oe.major === e.major) wt *= 1.5;
      if (oe.len < 6) wt *= 0.5;
      w.push(wt); tot += wt;
    }
    let x = this.R() * tot;
    for (let i = 0; i < opts.length; i++) { x -= w[i]; if (x <= 0) return opts[i]; }
    return opts[opts.length - 1];
  }

  _drive(a, dt, act, player, peds) {
    const T = a.T;
    let e = this.g.edges[a.edge];
    if (!a.next) a.next = this._chooseNext(a);
    const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
    a.pullT = Math.max(0, a.pullT - dt);
    a.waitT = Math.max(0, a.waitT - dt);
    a.ghostT = Math.max(0, a.ghostT - dt);

    // ---- desired speed
    let vDes = a.vmax * (a.pullT > 0 ? 0.45 : 1);
    if (e.cls === 'residential') vDes = Math.min(vDes, 9);
    for (const z of this.zones) if (z.slow && Math.abs(a.x - z.x) < z.r && Math.abs(a.z - z.z) < z.r && Math.hypot(a.x - z.x, a.z - z.z) < z.r) { vDes = Math.min(vDes, z.slow); break; } // crawling in the busy street
    const remain = e.len - a.s;
    if (a.next && remain < 14) {
      const ne = this.g.edges[a.next.e];
      const p = edgePose(ne, 0.01, a.next.dir);
      const turn = a.next.uturn ? -1 : p.dx * fx + p.dz * fz;
      if (turn < 0.8) vDes = Math.min(vDes, a.next.uturn ? 2.5 : 5 + 4 * Math.max(0, turn));
    }
    // obstacles ahead: other agents, the player, pedestrians
    let gap = Infinity;
    const look = 8 + a.v * 2.2;
    const consider = (ox, oz, len, half) => {
      const dx = ox - a.x, dz = oz - a.z;
      const ahead = dx * fx + dz * fz;
      if (ahead <= 0 || ahead > look + len) return;
      const lat = Math.abs(dx * -fz + dz * fx); // distance from my path
      if (lat > T.half + half + 0.45) return;
      gap = Math.min(gap, ahead - T.len / 2 - len / 2);
    };
    if (a.ghostT <= 0) for (const o of act) if (o !== a) consider(o.x, o.z, o.T.len, o.T.half);
    for (const c of player.circles) consider(c.x, c.z, c.r * 2, c.r);
    if (peds) for (const p of peds) if (p.active) consider(p.x, p.z, 0.6, 0.35);
    if (gap < Infinity) vDes = Math.min(vDes, Math.max(0, (gap - 2.2) * 1.1));
    if (a.waitT > 0) vDes = 0;

    // ---- speed
    const acc = clamp((vDes - a.v) * 2.2, -7, 2.6);
    a.v = Math.max(0, a.v + acc * dt);
    if (a.v < 0.3 && vDes < 0.3) {
      a.stuckT += dt;
      if (a.stuckT > 5) { a.ghostT = 2.5; a.stuckT = 0; } // let junction deadlocks clear
      if (this.time - (a.lastMove || 0) > 40) a.dead = true;
    } else { a.stuckT = 0; a.lastMove = this.time; }

    // ---- advance along the graph
    a.s += a.v * dt;
    let guard = 0;
    while (a.s >= e.len && guard++ < 4) {
      const nx = a.next || this._chooseNext(a);
      if (!nx) { a.dead = true; a.active = false; return; }
      a.s -= e.len;
      a.edge = nx.e; a.dir = nx.dir; a.next = null;
      e = this.g.edges[a.edge];
      a.latT = laneOffset(e, T);
      if (nx.uturn) a.s = Math.min(a.s, 0.5);
    }
    // lane (pull to the left edge when honked at)
    const latGoal = a.pullT > 0 ? Math.max(a.latT, e.hw - T.half - 0.25) : a.latT;
    a.lat += clamp(latGoal - a.lat, -1.5 * dt, 1.5 * dt);
    a.lat = Math.min(a.lat, e.hw - T.half - 0.1);
    const p = edgePose(e, clamp(a.s, 0, e.len), a.dir, a.lat);
    a.x = p.x; a.z = p.z;
    const yawT = Math.atan2(-p.dx, -p.dz);
    a.yaw += angDiff(yawT, a.yaw) * Math.min(1, dt * 8);
  }

  // Collision circles of an agent (front to back along its heading).
  circlesOf(a, out = []) {
    const T = a.T, fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
    const n = T.circles;
    for (let k = 0; k < n; k++) {
      const o = n === 1 ? 0 : (T.len / 2 - T.r) * (1 - (2 * k) / (n - 1));
      out.push({ x: a.x + fx * o, z: a.z + fz * o, r: T.r, agent: a });
    }
    return out;
  }
  obstaclesNear(x, z, r, out = []) {
    for (const a of this.agents) {
      if (!a.active) continue;
      if (Math.abs(a.x - x) > r + 6 || Math.abs(a.z - z) > r + 6) continue;
      this.circlesOf(a, out);
    }
    return out;
  }
}
