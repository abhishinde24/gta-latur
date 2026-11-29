// Fares loop glue: feeds the pure FareGame (fares.js) from the game each frame and
// draws it: waving people (peds-sim hail flag + an HTML "रिक्षा!" pin over the head and
// a minimap dot), the seated passenger (ONE mesh on the auto's rear seat), the drop
// point (a translucent marigold column + ground ring, 2 draw calls), the trip card,
// the wallet chip with the target bar, the intro card and the target-reached card.
// DOM text is always set with textContent. All strings come from fare-text.js.
import * as THREE from 'three';
import { FareGame, Wallet, buildDestinations, hailSpot, fareFor, TRIP } from './fares.js';
import { DRIVER_NAME, FARE_TEXT as TX, fmt } from './fare-text.js';
import { rng } from './geom.js';
import { edgePose } from './roadgraph.js';
import { nearestOnGraph } from './fares.js';
import { lookOf, riderGeometry } from './people.js';

const $ = (id) => document.getElementById(id);
const pick = (list, k) => list[((k % list.length) + list.length) % list.length];
const rupees = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const AUTOS = new Set(['auto', 'autoTarp']);

// the seated passenger, in the vehicle frame (faces -z): hip on the rear seat, hands on the knees
const SEAT = { y: 1.22, z: 0.84, lean: -0.06, hands: [0.16, 1.28, 0.5], feet: [0.15, 0.52, 0.36] };

export class FareLoop {
  // o: { scene, map, layout, graph, peds, sound, say(anchor, text, t), prompt(text, t), pop(x, z, text, dur), storage, vehOf() }
  constructor(o) {
    Object.assign(this, o);
    this.enabled = true;
    this.dests = buildDestinations(o.map, o.layout.landmarks, o.graph, (x, z, r) => o.layout.colliders.blocked(x, z, r));
    this.game = new FareGame({ dests: this.dests, graph: o.graph, rng: rng(20261126) });
    this.wallet = new Wallet(o.storage);
    this.cands = []; this.candT = 0; this.spots = new Map(); // ped slot -> its pickup spot on the road
    this.pax = null;      // { look, mesh, frame } while carrying
    this.anchor = { x: 0, z: 0, active: true }; // the speech bubble over the auto
    this.hintShown = false; this.goalT = 0; this.goalWait = 0; this.cardT = 0; this.debugShow = false; this.lastLost = null; this.events = [];
    // ---- DOM
    this.el = { wallet: $('wallet'), name: $('wallet-name'), amt: $('wallet-amt'), goal: $('wallet-goal'), fill: $('wallet-fill'),
      trip: $('trip'), arrow: $('trip-arrow'), dest: $('trip-dest'), fare: $('trip-fare'), intro: $('intro'), goalCard: $('goal-card'), hailLayer: $('hail-layer') };
    this.el.name.textContent = DRIVER_NAME;
    this.pins = [];
    for (let i = 0; i < TRIP.maxHailers; i++) { const d = document.createElement('div'); d.className = 'hail-pin'; d.lang = 'mr'; d.textContent = TX.hailPin; d.hidden = true; this.el.hailLayer.appendChild(d); this.pins.push(d); }
    $('intro-name').textContent = fmt(TX.introTitle); $('intro-goal').textContent = TX.introGoal; $('intro-goal-en').textContent = TX.introGoalEn; $('intro-tap').textContent = TX.introTap;
    this.showIntro();
    const dismiss = () => this.hideIntro();
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, dismiss, { passive: true }); // never swallows the tap: it still reaches the game
    this._wallet();
    // ---- drop marker: soft marigold column (fades upward) + a ring on the road
    const cv = document.createElement('canvas'); cv.width = 4; cv.height = 64;
    const cx = cv.getContext('2d'), gr = cx.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#000'); gr.addColorStop(0.45, '#888'); gr.addColorStop(1, '#fff');
    cx.fillStyle = gr; cx.fillRect(0, 0, 4, 64);
    const colMat = new THREE.MeshBasicMaterial({ color: 0xffa21a, transparent: true, opacity: 0.8, alphaMap: new THREE.CanvasTexture(cv), depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.marker = new THREE.Group(); this.marker.visible = false; this.marker.name = 'fare-drop';
    const col = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 14, 24, 1, true).translate(0, 7, 0), colMat); col.renderOrder = 25;
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.3, 3.0, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf6a623, transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
    ring.position.y = 0.08; ring.renderOrder = 16; // after the flat ground layers (drawn without depth test), like the blob shadows
    this.marker.add(col, ring); this.ring = ring; this.scene.add(this.marker);
    this.paxMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.v3 = new THREE.Vector3();
  }
  showIntro() { this.el.intro.hidden = false; this.introT = 7; } // game seconds (dismissed sooner by the first tap / key)
  hideIntro() { this.el.intro.hidden = true; this.introT = 0; }

  // people who may wave: standing, calm, never a chaser / passenger / someone punched, with a
  // reachable pickup spot on a drivable road (no wall between)
  _scan(x, z) {
    this.cands = []; this.spots.clear();
    const blocked = (px, pz, r) => this.layout.colliders.blocked(px, pz, r);
    for (const p of this.peds.peds) {
      if (!this._calm(p) || Math.hypot(p.x - x, p.z - z) > TRIP.hailFarR) continue;
      const s = hailSpot(this.graph, blocked, p.x, p.z);
      if (s) { this.spots.set(p.i, s); this.cands.push(p.i); }
    }
  }
  _calm(p) { return p.active && p.kind === 'stand' && !p.nohail && !p.punches && p.dodgeT <= 0; }

  // per frame, before peds.separate. w: { driving, veh, phys, caught, hits (new bumps this frame) }
  update(dt, w) {
    const ph = w.phys, G = this.game;
    this.anchor.x = ph.x; this.anchor.z = ph.z;
    if (w.hits && G.trip) G.bump(w.hits);
    const eligible = this.enabled && w.driving && AUTOS.has(w.veh.type) && !w.caught;
    this.candT -= dt;
    if (eligible && this.candT <= 0) { this.candT = TRIP.scan; this._scan(ph.x, ph.z); }
    // per frame: still calm; a hailer must still carry the hail flag (a reused slot clears it)
    const hailing = new Set(G.hailers.map((h) => h.id)), list = [];
    for (const i of this.cands) { const p = this.peds.peds[i]; if (this._calm(p) && (!hailing.has(i) || p.hail)) list.push({ id: i, x: p.x, z: p.z }); }
    const ev = G.update(dt, { eligible, x: ph.x, z: ph.z, speed: ph.forwardSpeed, candidates: eligible ? list : [] });
    for (const e of ev) this._event(e, w);
    if (this.introT > 0) { this.introT -= dt; if (this.introT <= 0) this.hideIntro(); }
    if (!this.hintShown && G.hailers.length && this.el.intro.hidden) { this.hintShown = true; this.prompt(TX.firstHail, 3.5); } // once, after the intro
    if (this.goalWait > 0) { this.goalWait -= dt; if (this.goalWait <= 0) this._goal(this.goalFor); }
    if (this.goalT > 0) { this.goalT -= dt; if (this.goalT <= 0) this.el.goalCard.hidden = true; }
  }
  _event(e, w) {
    this.events.push(e.type); if (this.events.length > 40) this.events.shift();
    const P = this.peds.peds;
    if (e.type === 'hail') {
      const p = P[e.id], s = this.spots.get(e.id) || p;
      // steps out to the road edge (half width - 0.5 m from the centre line) and faces the road
      const d = Math.hypot(p.x - s.x, p.z - s.z), keep = Math.max(1.5, ((s.e && s.e.hw) || 3) - 0.5), k = d > keep ? keep / d : 1;
      this.peds.setHail(p, true, Math.atan2(-(s.x - p.x), -(s.z - p.z)), s.x + (p.x - s.x) * k, s.z + (p.z - s.z) * k);
    } else if (e.type === 'unhail') { const p = P[e.id]; if (p && p.hail) this.peds.setHail(p, false); }
    else if (e.type === 'pickup') {
      const p = P[e.id], look = { shirt: p.shirt, legs: p.legs, skin: p.skin, tall: p.tall };
      this.peds.setHail(p, false); p.active = false; // leaves the street pool (the slot is free for someone new)
      this._seat(look, w.veh);
      this.prompt(null); // the "stop next to a waving passenger" hint is done
      this.say(this.anchor, fmt(pick(TX.dest, e.trip.n), { place: e.trip.dest.name }), 3.2);
      this.cardT = 0;
    } else if (e.type === 'drop') {
      const paid = e.fare.total, reached = this.wallet.earn(paid);
      const q = this._alight(w);
      this.pop(w.phys.x, w.phys.z, fmt(TX.paidPop, { n: paid }), 1.8);
      this.sound.coin();
      if (q) this.say(q, pick(TX.thanks, e.trip.n), 2.6);
      if (reached.length) { this.goalWait = 1.3; this.goalFor = reached[reached.length - 1]; } // after the +₹ pop
      this._wallet();
    }
  }
  // the passenger figure on the rear seat of the auto being driven (ONE mesh, look colours baked in)
  _seat(look, veh) {
    const L = lookOf(look.shirt, look.legs, look.skin), h = L.hex;
    const geo = riderGeometry({ ...SEAT, shirt: h[0], skin: h[1], trousers: h[2], female: L.female, sleeves: h[5] !== h[1] });
    const mesh = new THREE.Mesh(geo, this.paxMat); mesh.renderOrder = 20; mesh.name = 'fare-passenger';
    veh.model.frame.add(mesh); // (not scaled by his height: it would move him off the seat)
    this.pax = { look, mesh, frame: veh.model.frame };
  }
  _unseat() { if (!this.pax) return; this.pax.frame.remove(this.pax.mesh); this.pax.mesh.geometry.dispose(); this.pax = null; }
  // he gets out beside the auto (kerb side first), same look, and walks off; returns the ped
  _alight(w) {
    if (!this.pax) return null;
    const ph = w.phys, look = this.pax.look; this._unseat();
    const fx = -Math.sin(ph.h), fz = -Math.cos(ph.h), lx = -Math.cos(ph.h), lz = Math.sin(ph.h);
    const base = typeof w.circles === 'function' ? w.circles() : (w.circles || []);
    const circles = base.concat(w.walker ? [{ x: w.walker.x, z: w.walker.z, r: 0.45 }] : []);
    const clear = (x, z) => !this.layout.colliders.blocked(x, z, 0.4) && circles.every((c) => Math.hypot(x - c.x, z - c.z) > c.r + 0.4);
    for (const [a, b] of [[1.55, -1.0], [-1.55, -1.0], [0, -2.7], [1.6, 0.6], [-1.6, 0.6], [2.4, -1.0], [-2.4, -1.0]]) { // [left, forward] in metres
      const x = ph.x + lx * a + fx * b, z = ph.z + lz * a + fz * b;
      if (clear(x, z)) return this.peds.spawnPassenger(x, z, Math.atan2(-lx * Math.sign(a || 1), -lz * Math.sign(a || 1)), look);
    }
    return null;
  }
  // the fare is lost (reason: 'door' | 'challan' | 'vehicle'): he gets out with a complaint
  lose(reason, w) {
    const e = this.game.lose(reason); if (!e) return null;
    const q = this._alight(w);
    if (q) this.say(q, pick(TX.complaint, e.trip.n), 2.8);
    this.prompt(TX.lostPrompt, 2.5);
    this.lastLost = { reason, dest: e.trip.dest.name, ped: q ? q.i : -1 };
    this.events.push('lost'); return e;
  }
  // a challan: paid from the wallet (floor ₹0), and any passenger gets out. Returns the card line.
  challan(fine, w) {
    this.lose('challan', w);
    const paid = this.wallet.fine(fine); this._wallet();
    return paid > 0 ? fmt(TX.challanWallet, { n: paid }) : TX.challanWalletEmpty;
  }
  _goal(t) {
    $('goal-head').textContent = TX.goalHead; $('goal-amt').textContent = fmt(TX.goalAmt, { n: t.toLocaleString('en-IN') });
    $('goal-line').textContent = fmt(TX.goalLine); $('goal-next').textContent = fmt(TX.goalNext, { n: this.wallet.target.toLocaleString('en-IN') });
    this.el.goalCard.hidden = false; this.goalT = 4.5; this.sound.coin();
  }
  _wallet() {
    const W = this.wallet;
    this.el.amt.textContent = rupees(W.rupees);
    this.el.goal.textContent = fmt(TX.target, { n: W.target.toLocaleString('en-IN') }) + ' · ' + fmt(TX.trips, { n: W.trips });
    this.el.fill.style.width = (W.progress * 100).toFixed(1) + '%';
  }

  // per frame after the camera: pins, the drop marker, the trip card; returns minimap marks
  render(dt, ph, camera) {
    const G = this.game, marks = [];
    // pins over the hailers' heads
    let k = 0;
    for (const h of G.hailers) {
      const p = this.peds.peds[h.id]; if (!p.active || !p.hail) continue;
      marks.push({ x: p.x, z: p.z, kind: 'hail' });
      const v = this.v3.set(p.x, 2.25 * p.tall, p.z).project(camera), el = this.pins[k];
      if (!el) continue;
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue;
      el.hidden = false; el.style.left = ((v.x + 1) / 2 * innerWidth).toFixed(1) + 'px'; el.style.top = ((1 - v.y) / 2 * innerHeight).toFixed(1) + 'px'; k++;
    }
    for (; k < this.pins.length; k++) this.pins[k].hidden = true;
    // trip: marker, card, minimap pin
    const T = G.trip;
    if (T) {
      const d = T.dest;
      this.marker.visible = true; this.marker.position.set(d.x, 0, d.z);
      const pulse = 1 + Math.sin(performance.now() * 0.004) * 0.08; this.ring.scale.set(pulse, 1, pulse);
      marks.push({ x: d.x, z: d.z, kind: 'dest' });
      this.el.trip.hidden = false;
      // arrow: direction to the drop point relative to the heading (up = straight ahead)
      const vx = d.x - ph.x, vz = d.z - ph.z, fx = -Math.sin(ph.h), fz = -Math.cos(ph.h), rx = Math.cos(ph.h), rz = -Math.sin(ph.h);
      this.el.arrow.style.transform = `rotate(${Math.atan2(vx * rx + vz * rz, vx * fx + vz * fz).toFixed(3)}rad)`;
      this.cardT -= dt;
      if (this.cardT <= 0) {
        this.cardT = 0.25;
        const f = G.fareNow(), left = Math.max(0, Math.round(T.left / 10) * 10);
        this.el.dest.textContent = fmt(TX.tripTo, { place: d.name }) + ' · ' + left + ' m';
        this.el.fare.textContent = fmt(TX.tripFare, { n: f.total }) + (f.tip > 0 ? ' ' + TX.tipTag : '');
      }
    } else if (this.debugShow) { // ?debug budget probe: the drop marker 25 m ahead of the auto
      this.marker.visible = true; this.marker.position.set(ph.x - Math.sin(ph.h) * 25, 0, ph.z - Math.cos(ph.h) * 25);
    } else { this.marker.visible = false; this.el.trip.hidden = true; }
    return marks;
  }
  // ?debug hooks
  debugHooks() {
    const self = this;
    return {
      game: this.game, wallet: this.wallet, dests: this.dests, fareFor, TRIP, TEXT: TX, DRIVER_NAME,
      get enabled() { return self.enabled; }, set enabled(v) { self.enabled = !!v; if (!v) self.game.update(0, { eligible: false, x: 0, z: 0, speed: 0, candidates: [] }).forEach((e) => self._event(e, {})); },
      get state() { return self.game.state; }, get hailers() { return self.game.hailers.map((h) => h.id); }, get trip() { return self.game.trip; },
      get last() { return self.game.last; }, get lastLost() { return self.lastLost; }, get events() { return self.events; },
      get passenger() { return self.pax ? { look: self.pax.look, visible: !!self.pax.mesh.parent, parent: self.pax.frame.name || self.pax.frame.type } : null; },
      get markerVisible() { return self.marker.visible; },
      // rescan for hailers on the next frame (tests: after placing someone by the road)
      rescan() { self.candT = 0; self.game.scanT = 0; for (const h of self.game.hailers) { const p = self.peds.peds[h.id]; if (p.hail) self.peds.setHail(p, false); } self.game.hailers = []; }, // (everyone waving stops; the nearest wave again)
      cooldown(t = 0) { self.game.coolT = t; },
      spot(p) { const b = (x, z, r) => self.layout.colliders.blocked(x, z, r), q = nearestOnGraph(self.graph, p.x, p.z, 20); return { calm: self._calm(p), spot: hailSpot(self.graph, b, p.x, p.z), q: q && { d: q.d, hw: q.e.hw, x: q.x, z: q.z, blocked: b(q.x, q.z, 1.0), road: q.e.road } }; },
      // a road point d m before the drop point along its road, heading towards it (screenshots)
      approach(d = 35) { const T = self.game.trip; if (!T) return null; const q = nearestOnGraph(self.graph, T.dest.x, T.dest.z); const e = q.e, back = q.s > e.len - q.s; const s = back ? Math.max(0, q.s - d) : Math.min(e.len, q.s + d); const p = edgePose(e, back ? s : e.len - s, back ? 1 : -1, 1.5); return { x: p.x, z: p.z, h: Math.atan2(-p.dx, -p.dz) }; },
      setWallet(n) { self.wallet.rupees = n; self.wallet.save(); self._wallet(); },
      showIntro() { self.showIntro(); }, hideIntro() { self.hideIntro(); },
      debugShow(on) { self.debugShow = !!on; if (on && !self.pax) self._seat({ shirt: 0.31, legs: 0.42, skin: 0.5, tall: 1 }, self.vehOf()); if (!on && self.pax && !self.game.trip) self._unseat(); },
    };
  }
}
