// Keyboard + on-screen touch controls -> one normalised input state.

const KEYS = {
  gas: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
};

export function isTouchDevice() {
  return (window.matchMedia && matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

export class Input {
  constructor(touchRoot) {
    this.down = new Set();
    this.touch = { gas: false, brake: false, left: false, right: false, handbrake: false };
    this.onReset = null;
    this.onToggleView = null;
    this.onDoor = null;
    this.onHorn = null;
    this.onSpace = null;
    this._steerSmooth = 0;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && !e.repeat) { this.onReset && this.onReset(); }
      if (e.code === 'KeyT' && !e.repeat) { this.onToggleView && this.onToggleView(); }
      if ((e.code === 'KeyE' || e.code === 'KeyF') && !e.repeat) { this.onDoor && this.onDoor(); }
      if (e.code === 'KeyH' && !e.repeat) { this.onHorn && this.onHorn(); }
      if (e.code === 'Space' && !e.repeat) { this.onSpace && this.onSpace(); } // on foot: punch (driving: handbrake, read below)
      if (Object.values(KEYS).some((k) => k.includes(e.code))) e.preventDefault();
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => { this.down.clear(); for (const k in this.touch) this.touch[k] = false; });
    if (touchRoot) this._bindTouch(touchRoot);
  }
  _bindTouch(root) {
    for (const btn of root.querySelectorAll('[data-ctl]')) {
      const ctl = btn.dataset.ctl;
      const pointers = new Set();
      const set = () => {
        if (ctl === 'reset' || ctl === 'door' || ctl === 'horn') return;
        this.touch[ctl] = pointers.size > 0; btn.classList.toggle('active', pointers.size > 0);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture && btn.setPointerCapture(e.pointerId);
        pointers.add(e.pointerId); set();
        if (ctl === 'reset' && this.onReset) this.onReset();
        if (ctl === 'door' && this.onDoor) this.onDoor();
        if (ctl === 'horn' && this.onHorn) this.onHorn();
      });
      const up = (e) => { pointers.delete(e.pointerId); set(); };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }
  any(list) { return list.some((k) => this.down.has(k)); }
  // Returns {throttle, brake, steer (+1 = left), handbrake}
  read() {
    const gas = this.any(KEYS.gas) || this.touch.gas;
    const brake = this.any(KEYS.brake) || this.touch.brake;
    const left = this.any(KEYS.left) || this.touch.left;
    const right = this.any(KEYS.right) || this.touch.right;
    return {
      throttle: gas ? 1 : 0,
      brake: brake ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      handbrake: this.any(KEYS.handbrake) || this.touch.handbrake,
      run: this.any(['ShiftLeft', 'ShiftRight']),
    };
  }
}
