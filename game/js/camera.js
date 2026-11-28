// Smooth chase camera, plus a north-up top-down view (debug / overview).
import * as THREE from 'three';

export class ChaseCamera {
  constructor(aspect) {
    this.cam = new THREE.PerspectiveCamera(62, aspect, 1.0, 1400);
    this.top = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 3000);
    this.mode = 'chase';
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this._init = false;
    this.topView = { x: 0, z: 0, halfH: 400 };
    this.stats = { snaps: 0, shortFrames: 0, backJumps: 0, frames: 0 }; // debug counters (tools/_turn-metrics.mjs)
  }
  get active() { return this.mode === 'top' ? this.top : this.cam; }
  resize(aspect) {
    this.cam.aspect = aspect; this.cam.updateProjectionMatrix();
    this._aspect = aspect; this._applyTop();
  }
  // Top-down: x right = east, -z up = north (camera.up = (0,0,-1)).
  setTop(x, z, halfH) { this.topView = { x, z, halfH }; this._applyTop(); }
  _applyTop() {
    const { x, z, halfH } = this.topView, a = this._aspect || 1;
    const t = this.top;
    t.left = -halfH * a; t.right = halfH * a; t.top = halfH; t.bottom = -halfH;
    t.position.set(x, 1500, z);
    t.up.set(0, 0, -1);
    t.lookAt(x, 0, z);
    t.updateProjectionMatrix(); t.updateMatrixWorld();
  }
  // pose: {x, z, h, forwardSpeed} - the blended render pose, not the raw physics state.
  // blocked(x, z, r) -> bool: optional wall test so the camera boom is
  // shortened (and raised) instead of ending up inside a building.
  // The boom hangs off a smoothed yaw (critically damped, short way round) so a turn
  // pans steadily; boom length and height ease too (shorten fast, grow back slowly).
  update(dt, pose, blocked, prof = null) {
    const v = pose.forwardSpeed;
    const foot = !!(prof && prof.foot);
    const back0 = prof ? prof.back : 6.2 + Math.min(2.2, Math.abs(v) * 0.1);
    const height0 = prof ? prof.height : 2.9 + Math.min(1.4, Math.abs(v) * 0.05);
    const minB = foot ? 1.4 : 3.0;
    if (!this._init) { this.yaw = pose.h; this.yawVel = 0; this.back = back0; this.hgt = null; this.dirS = 1; this._lastBack = null; }
    // yaw follow (sub-stepped: frames can be long on a phone)
    const wy = foot ? 9 : 5.5, n = Math.ceil(dt / (1 / 60));
    for (let i = 0; i < n; i++) {
      const e = Math.atan2(Math.sin(pose.h - this.yaw), Math.cos(pose.h - this.yaw)), h = dt / n;
      this.yawVel += (wy * wy * e - 2 * wy * this.yawVel) * h; this.yaw += this.yawVel * h;
    }
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    // walls: look along the boom where it is and where it is swinging to (0.35 s), with a
    // wide margin, and ease the boom in before it gets there
    let want = back0;
    if (blocked) {
      const cr = foot ? 0.5 : 1.9; // 1.9 m clears shop awnings; on foot a tighter boom
      for (const yy of [this.yaw, this.yaw + Math.max(-0.7, Math.min(0.7, this.yawVel * 0.35))]) {
        const sx = -Math.sin(yy), sz = -Math.cos(yy);
        for (let k = 1; k <= 12; k++) {
          const d = (back0 * k) / 12;
          if (blocked(pose.x - sx * d, pose.z - sz * d, cr)) { want = Math.min(want, Math.max(minB, d - (foot ? 0.4 : 0.9))); break; }
        }
      }
    }
    // boom length: critically damped too (no sudden start), in faster than out
    if (!this._init) { this.back = want; this.backVel = 0; }
    const wb = want < this.back ? 7 : 2.5;
    for (let i = 0; i < n; i++) { const h = dt / n; this.backVel += (wb * wb * (want - this.back) - 2 * wb * this.backVel) * h; this.back += this.backVel * h; }
    // hard limit, the camera itself must never be inside a wall: only fires when easing was not enough
    if (blocked) {
      const hr = foot ? 0.3 : 1.1;
      for (let k = 1; k <= 12; k++) {
        const d = minB + ((this.back - minB) * k) / 12;
        if (this.back > minB && blocked(pose.x - fx * d, pose.z - fz * d, hr)) { this.back = Math.max(minB, d - (this.back - minB) / 12); this.backVel = Math.min(0, this.backVel); if (this._init) this.stats.snaps++; break; }
      }
    }
    const hT = height0 + (back0 - this.back) * 0.3;
    this.hgt = this.hgt === null ? hT : this.hgt + (hT - this.hgt) * (1 - Math.exp(-dt * 6)); // look down more steeply when the boom is short
    this.stats.frames++; if (this.back < back0 - 0.05) this.stats.shortFrames++;
    if (this._lastBack !== null && Math.abs(this.back - this._lastBack) > 0.25) this.stats.backJumps++; this._lastBack = this.back;
    // look ahead, leading the camera yaw by its swing rate (~half-way to the heading in a
    // steady turn, without passing on wall-scrape nudges); reversing flips it smoothly
    this.dirS += ((v < -1 ? -1 : 1) - this.dirS) * (1 - Math.exp(-dt * 3));
    const ly = this.yaw + Math.max(-0.5, Math.min(0.5, this.yawVel / wy));
    const ahead = prof ? prof.ahead : 3.5, lookY = prof ? prof.lookY : 1.2;
    this.pos.set(pose.x - fx * this.back, this.hgt, pose.z - fz * this.back);
    this.look.set(pose.x - Math.sin(ly) * ahead * this.dirS, lookY, pose.z - Math.cos(ly) * ahead * this.dirS);
    this._init = true;
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
    // portrait screens get a wider vertical FOV so the road ahead stays visible
    const base = this.cam.aspect < 1 ? 62 + (1 - this.cam.aspect) * 30 : 62;
    const fov = base + Math.min(10, Math.abs(v) * 0.45);
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * (1 - Math.exp(-dt * 4.5)); this.cam.updateProjectionMatrix(); }
  }
  snap() { this._init = false; }
}
