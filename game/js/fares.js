// Passenger fares (pure: no Three.js, no DOM; runs in Node for tools/check-world.mjs).
// The loop: while you drive an auto with nobody aboard, a few people standing by the
// road wave you down ('hailing'). Stop next to one and he gets in ('carrying') and
// names a place from the map. Stop near it and he pays ('dropped'), then after a
// few seconds new people wave again. Getting out, taking another vehicle or a
// challan loses the fare. Everything here is deterministic given its inputs and
// the injected RNG; the game (main.js / fare-hud.js) feeds it the world each frame.
import { closestOnSeg } from './geom.js';
import { edgesNear } from './roadgraph.js';

// ---- numbers
export const FARE = {
  base: 20,          // ₹ for getting in
  per100: 12,        // ₹ per 100 m of trip (road-graph distance, pickup -> drop point)
  tipMax: 0.3,       // up to +30% when delivered within par time ...
  parSpeed: 7,       // ... par = distance / 7 m/s + 15 s; the tip falls to 0 at 2 x par
  parExtra: 15,
  bump: 5,           // ₹ off per vehicle bump during the trip (never below the base)
};
export const TRIP = {
  minDist: 150,      // a destination is at least this far by road ...
  maxDist: 1100,     // ... and preferably no further than this
  hereR: 100,        // never the place you are already at (straight line)
  hailR: 150,        // people this close can wave the auto down
  hailMinR: 15,      // ... but not someone right beside it (no instant pickups)
  hailFarR: 190,     // a hailer gives up when the auto is this far away
  hailGap: 10,       // hailers stand at least this far apart
  maxHailers: 3,
  pickR: 4.5, pickV: 1.0,   // pickup: auto nearly stopped this close to the hailer
  dropR: 12, dropV: 1.0,    // drop: nearly stopped this close to the drop point
  rehail: 4,         // s before new people wave after a drop / a lost fare
  scan: 0.5,         // s between hailer scans
};
export const FIRST_TARGET = 500;
export const nextTarget = (t) => t * 2; // ₹500 -> 1000 -> 2000 ...

// ---- fare maths
export const rideFare = (dist) => FARE.base + (FARE.per100 * dist) / 100;
export const parTime = (dist) => dist / FARE.parSpeed + FARE.parExtra;
export function tipFraction(t, par) {
  if (t <= par) return FARE.tipMax;
  if (t >= 2 * par) return 0;
  return (FARE.tipMax * (2 * par - t)) / par;
}
// fare for a trip of `dist` m delivered after `t` s with `bumps` vehicle bumps
export function fareFor(dist, t, bumps = 0) {
  const ride = rideFare(dist), par = parTime(dist), tip = ride * tipFraction(t, par), penalty = FARE.bump * bumps;
  const total = Math.max(FARE.base, Math.round(ride + tip - penalty));
  return { base: FARE.base, ride: Math.round(ride), tip: Math.round(tip), penalty, par, total };
}

// ---- road-graph routing (respects one-way streets, like the traffic)
const other = (e, dir) => (dir > 0 ? e.b : e.a);
// nearest point on a drivable graph edge: { e, s (along the edge from node a), x, z, d }
export function nearestOnGraph(graph, x, z, maxR = 300) {
  let best = null;
  for (let R = 40; R <= maxR * 2 && !best; R *= 2) {
    edgesNear(graph, x, z, R, (id) => {
      const e = graph.edges[id], p = e.pts;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const c = closestOnSeg(x, z, p[k], p[k + 1], p[k + 2], p[k + 3]), d = Math.hypot(c.x - x, c.z - z);
        if (d <= R && (!best || d < best.d)) best = { e, s: e.cum[k / 2] + c.t * (e.cum[k / 2 + 1] - e.cum[k / 2]), x: c.x, z: c.z, d };
      }
    });
  }
  return best;
}
// binary-heap Dijkstra over adjacency adj(n, visit(m, len)), from seeds [[node, d]], bounded
function dijkstra(n, seeds, adj, bound) {
  const dist = new Float64Array(n).fill(Infinity), heap = [];
  const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const [v, d] of seeds) if (d < dist[v]) { dist[v] = d; push(d, v); }
  while (heap.length) {
    const [d, v] = pop();
    if (d > dist[v] || d > bound) continue;
    adj(v, (m, len) => { const nd = d + len; if (nd < dist[m]) { dist[m] = nd; push(nd, m); } });
  }
  return dist;
}
const reverseCache = new WeakMap();
function reverseAdj(graph) { // in[m] = [{ from, len }] for every allowed move from -> m
  let R = reverseCache.get(graph);
  if (!R) {
    R = graph.nodes.map(() => []);
    graph.nodes.forEach((nd, i) => { for (const o of nd.out) { const e = graph.edges[o.e]; R[other(e, o.dir)].push({ from: i, len: e.len }); } });
    reverseCache.set(graph, R);
  }
  return R;
}
// Distances by road FROM (x, z): returns { at(x, z) -> metres (Infinity if unreachable) }
export function routeFrom(graph, x, z, bound = Infinity) {
  const q = nearestOnGraph(graph, x, z);
  if (!q) return { at: () => Infinity, start: null };
  const e0 = q.e, seeds = [[e0.b, e0.len - q.s + q.d]];
  if (!e0.oneway) seeds.push([e0.a, q.s + q.d]);
  const dist = dijkstra(graph.nodes.length, seeds, (v, visit) => { for (const o of graph.nodes[v].out) visit(other(graph.edges[o.e], o.dir), graph.edges[o.e].len); }, bound);
  return {
    start: q,
    at(tx, tz) {
      const t = nearestOnGraph(graph, tx, tz); if (!t) return Infinity;
      let d = Math.min(dist[t.e.a] + t.s, t.e.oneway ? Infinity : dist[t.e.b] + t.e.len - t.s);
      if (t.e === e0 && (t.s >= q.s || !e0.oneway)) d = Math.min(d, Math.abs(t.s - q.s) + q.d);
      return d + t.d;
    },
  };
}
// Distances by road TO (x, z) from anywhere: { at(x, z) } (remaining distance of a trip)
export function routeTo(graph, x, z, bound = Infinity) {
  const q = nearestOnGraph(graph, x, z);
  if (!q) return { at: () => Infinity };
  const e0 = q.e, seeds = [[e0.a, q.s + q.d]];
  if (!e0.oneway) seeds.push([e0.b, e0.len - q.s + q.d]);
  const R = reverseAdj(graph);
  const dist = dijkstra(graph.nodes.length, seeds, (v, visit) => { for (const r of R[v]) visit(r.from, r.len); }, bound);
  return {
    at(px, pz) {
      const t = nearestOnGraph(graph, px, pz); if (!t) return Infinity;
      let d = Math.min(dist[t.e.b] + t.e.len - t.s, t.e.oneway ? Infinity : dist[t.e.a] + t.s);
      if (t.e === e0 && (q.s >= t.s || !e0.oneway)) d = Math.min(d, Math.abs(t.s - q.s) + q.d);
      return d + t.d;
    },
  };
}

// ---- destinations: named places (map landmarks) and named roads, each with a drop
// point on a drivable road that is clear of every collider
const ROUTE_CODE = /^(NH|SH|MDR|ODR)\s*\d|;/; // highway numbers are names too, but not places people ask for
const CLEAR_R = 1.5;
// nearest drivable (graph) road point to (x, z) that is not blocked
export function dropPoint(graph, blocked, x, z, maxR = 400) {
  const cands = [];
  edgesNear(graph, x, z, maxR, (id) => {
    const e = graph.edges[id], p = e.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const c = closestOnSeg(x, z, p[k], p[k + 1], p[k + 2], p[k + 3]);
      cands.push({ x: c.x, z: c.z, d: Math.hypot(c.x - x, c.z - z), e: id });
      // a few points either way along the segment, in case the closest one is blocked
      const L = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
      for (let s = 4; s < L; s += 4) { const t = s / L, px = p[k] + (p[k + 2] - p[k]) * t, pz = p[k + 1] + (p[k + 3] - p[k + 1]) * t; cands.push({ x: px, z: pz, d: Math.hypot(px - x, pz - z), e: id }); }
    }
  });
  cands.sort((a, b) => a.d - b.d || a.e - b.e);
  for (const c of cands) if (c.d <= maxR && !blocked(c.x, c.z, CLEAR_R)) return c;
  return null;
}
// map + layout.landmarks + road graph + colliders.blocked -> destination list
export function buildDestinations(map, landmarks, graph, blocked) {
  const out = [];
  for (const L of landmarks) {
    if (!L.name) continue;
    const d = dropPoint(graph, blocked, L.x, L.z);
    if (d) out.push({ name: L.name, kind: 'place', x: d.x, z: d.z, px: L.x, pz: L.z, pts: [d.x, d.z] }); // x, z: the drop point; px, pz: the place
  }
  const roads = new Map();
  for (const e of graph.edges) {
    const r = map.roads[e.road], nm = r && r.name;
    if (!nm || ROUTE_CODE.test(nm) || landmarks.some((l) => l.name === nm)) continue;
    let D = roads.get(nm); if (!D) roads.set(nm, D = { name: nm, kind: 'road', pts: [] });
    for (let s = 4; s < e.len - 4; s += 8) { // samples along the road, clear of colliders
      const k = Math.max(0, e.cum.findIndex((c) => c > s) - 1), t = (s - e.cum[k]) / ((e.cum[k + 1] - e.cum[k]) || 1);
      const x = e.pts[2 * k] + (e.pts[2 * k + 2] - e.pts[2 * k]) * t, z = e.pts[2 * k + 1] + (e.pts[2 * k + 3] - e.pts[2 * k + 1]) * t;
      if (!blocked(x, z, CLEAR_R)) D.pts.push(x, z);
    }
  }
  for (const D of roads.values()) if (D.pts.length) { const m = 2 * Math.floor(D.pts.length / 4); D.x = D.pts[m]; D.z = D.pts[m + 1]; out.push(D); } // drop: the middle sample
  return out;
}
// Pick a destination for a passenger picked up at (x, z). route: routeFrom(...) at the pickup.
// A road's drop point is its middle sample; a road you are on (any sample within hereR) is
// never picked. Eligible: reachable, >= minDist by road, not within hereR. Prefers those
// within maxDist, and named places over roads (60%); picks with rng(). null if none.
export function chooseDestination(dests, x, z, route, rng, cfg = TRIP) {
  const ok = [];
  for (const D of dests) {
    if (Math.hypot(D.x - x, D.z - z) < cfg.hereR || Math.hypot((D.px ?? D.x) - x, (D.pz ?? D.z) - z) < cfg.hereR) continue;
    let near = false; for (let i = 0; i < D.pts.length && !near; i += 2) near = Math.hypot(D.pts[i] - x, D.pts[i + 1] - z) < cfg.hereR;
    if (near) continue;
    const dist = route.at(D.x, D.z);
    if (!Number.isFinite(dist) || dist < cfg.minDist) continue;
    ok.push({ name: D.name, kind: D.kind, x: D.x, z: D.z, dist });
  }
  if (!ok.length) return null;
  const near = ok.filter((d) => d.dist <= cfg.maxDist);
  if (!near.length) return ok.reduce((a, b) => (b.dist < a.dist ? b : a));
  const places = near.filter((d) => d.kind === 'place'), u = rng(), from = places.length && u < 0.6 ? places : near;
  return from[Math.floor(rng() * from.length) % from.length];
}

// Where a person at (x, z) can be picked up from: the nearest drivable road point within
// the road's half width + 3 m, clear for the auto, with no wall in between. null if none.
export function hailSpot(graph, blocked, x, z) {
  const q = nearestOnGraph(graph, x, z, 20);
  if (!q || q.d > q.e.hw + 3 || blocked(q.x, q.z, 1.0)) return null;
  const n = Math.ceil(q.d / 0.5);
  for (let k = 1; k < n; k++) { const t = k / n; if (blocked(x + (q.x - x) * t, z + (q.z - z) * t, 0.15)) return null; }
  return q;
}

// ---- the trip state machine: 'idle' -> 'hailing' -> 'carrying' -> 'dropped' -> ...
export class FareGame {
  // dests: buildDestinations(...); graph: road graph; rng: () => [0, 1)
  constructor({ dests, graph, rng, cfg = TRIP }) {
    this.dests = dests; this.graph = graph; this.rng = rng; this.cfg = cfg;
    this.state = 'idle'; this.hailers = []; this.trip = null;
    this.scanT = 0; this.coolT = 0; this.trips = 0; this.lost = 0; this.last = null;
  }
  // w: { eligible, x, z, speed, candidates: [{ id, x, z }] } (people who may hail: the game filters
  // them). Returns events: hail / unhail { id }, pickup { id, trip }, drop { trip, fare }.
  update(dt, w) {
    const ev = [], C = this.cfg;
    if (this.state === 'carrying') {
      const T = this.trip; T.t += dt;
      T.left = T.to.at(w.x, w.z); if (!Number.isFinite(T.left)) T.left = Math.hypot(T.dest.x - w.x, T.dest.z - w.z) * 1.3;
      if (Math.hypot(T.dest.x - w.x, T.dest.z - w.z) <= C.dropR && Math.abs(w.speed) < C.dropV) {
        const fare = fareFor(T.dist, T.t, T.bumps);
        this.last = { ...T, fare }; this.trip = null; this.state = 'dropped'; this.coolT = C.rehail; this.trips++;
        ev.push({ type: 'drop', trip: T, fare });
      }
      return ev;
    }
    if (this.state === 'dropped') { this.coolT -= dt; if (this.coolT > 0) return ev; this.state = 'idle'; }
    if (!w.eligible) { this._clear(ev); this.state = 'idle'; return ev; }
    this.state = 'hailing';
    const byId = new Map(); for (const c of w.candidates) byId.set(c.id, c);
    // hailers who stopped being eligible (walked off, knocked down, slot reused) or are far away
    for (const h of this.hailers.slice()) {
      const c = byId.get(h.id);
      if (!c || Math.hypot(c.x - w.x, c.z - w.z) > C.hailFarR) { this.hailers.splice(this.hailers.indexOf(h), 1); ev.push({ type: 'unhail', id: h.id }); } else { h.x = c.x; h.z = c.z; }
    }
    // pickup: nearly stopped next to a hailer
    if (Math.abs(w.speed) < C.pickV) {
      let best = null, bd = C.pickR;
      for (const h of this.hailers) { const d = Math.hypot(h.x - w.x, h.z - w.z); if (d <= bd) { bd = d; best = h; } }
      if (best) {
        const from = routeFrom(this.graph, best.x, best.z, Math.max(C.maxDist * 3, 4000));
        const dest = chooseDestination(this.dests, best.x, best.z, from, this.rng, C);
        if (dest) {
          this._clear(ev, best.id);
          const to = routeTo(this.graph, dest.x, dest.z, dest.dist * 3 + 1500);
          this.trip = { id: best.id, dest, dist: dest.dist, t: 0, bumps: 0, left: dest.dist, to, n: this.trips };
          this.state = 'carrying';
          ev.push({ type: 'pickup', id: best.id, trip: this.trip });
          return ev;
        }
      }
    }
    // new hailers: nearest first (ties by id), within range, spaced apart
    this.scanT -= dt;
    if (this.scanT <= 0 && this.hailers.length < C.maxHailers) {
      this.scanT = C.scan;
      const taken = new Set(this.hailers.map((h) => h.id));
      const list = w.candidates.filter((c) => !taken.has(c.id)).map((c) => ({ c, d: Math.hypot(c.x - w.x, c.z - w.z) }))
        .filter((q) => q.d >= C.hailMinR && q.d <= C.hailR).sort((a, b) => a.d - b.d || a.c.id - b.c.id);
      for (const { c } of list) {
        if (this.hailers.length >= C.maxHailers) break;
        if (this.hailers.some((h) => Math.hypot(h.x - c.x, h.z - c.z) < C.hailGap)) continue;
        this.hailers.push({ id: c.id, x: c.x, z: c.z }); ev.push({ type: 'hail', id: c.id });
      }
    }
    return ev;
  }
  _clear(ev, keep = -1) { for (const h of this.hailers) if (h.id !== keep) ev.push({ type: 'unhail', id: h.id }); this.hailers = []; }
  // a vehicle bump during the trip
  bump(n = 1) { if (this.trip) this.trip.bumps += n; }
  // the passenger gets out without paying (you got out, took another vehicle, or a challan)
  lose(reason) {
    if (this.state !== 'carrying') return null;
    const T = this.trip; this.trip = null; this.state = 'dropped'; this.coolT = this.cfg.rehail; this.lost++;
    return { type: 'lost', reason, trip: T };
  }
  // what he would pay if dropped now
  fareNow() { const T = this.trip; return T ? fareFor(T.dist, T.t, T.bumps) : null; }
}

// ---- wallet: rupees, trips and the target, persisted (versioned key; storage may be
// missing, blocked or corrupt: it then just starts fresh)
export const WALLET_KEY = 'aaplaLatur.wallet.v1';
export class Wallet {
  // storage: { getItem, setItem } (localStorage in the game) or null
  constructor(storage = null) {
    this.storage = storage; this.rupees = 0; this.trips = 0; this.target = FIRST_TARGET; this.fines = 0;
    let d = null;
    try { const s = storage && storage.getItem(WALLET_KEY); d = s ? JSON.parse(s) : null; } catch { d = null; }
    const num = (v, min = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : null);
    if (d && d.v === 1) {
      this.rupees = num(d.rupees) ?? 0; this.trips = num(d.trips) ?? 0; this.fines = num(d.fines) ?? 0;
      const t = num(d.target, FIRST_TARGET); this.target = t ?? FIRST_TARGET;
    }
  }
  save() { try { if (this.storage) this.storage.setItem(WALLET_KEY, JSON.stringify({ v: 1, rupees: this.rupees, trips: this.trips, target: this.target, fines: this.fines })); } catch { /* storage blocked */ } }
  // a fare paid: returns the targets reached by it (usually none or one)
  earn(amount) {
    this.rupees += Math.max(0, Math.round(amount)); this.trips++;
    const reached = [];
    while (this.rupees >= this.target) { reached.push(this.target); this.target = nextTarget(this.target); }
    this.save();
    return reached;
  }
  // a challan: paid from the wallet as far as it goes (never below ₹0); returns what was paid
  fine(amount) { const paid = Math.min(this.rupees, Math.max(0, Math.round(amount))); this.rupees -= paid; this.fines += paid; this.save(); return paid; }
  get progress() { return Math.max(0, Math.min(1, this.rupees / this.target)); }
}
