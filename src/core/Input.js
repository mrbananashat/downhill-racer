const KEYMAP = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyW: 'pedal',
  ArrowUp: 'pedal',
  KeyS: 'brake',
  ArrowDown: 'brake',
  Space: 'jump',
  ShiftLeft: 'drift',
  ShiftRight: 'drift',
  KeyQ: 'trickA',
  KeyE: 'trickB',
};

const ACTIONS = ['left', 'right', 'pedal', 'brake', 'jump', 'drift', 'trickA', 'trickB'];

/**
 * Keyboard + on-screen touch controls, merged into one set of actions.
 * "Pressed" actions are edge-triggered (true only on the frame they start).
 */
export class Input {
  constructor() {
    this.keys = Object.fromEntries(ACTIONS.map((a) => [a, false]));
    this.touch = Object.fromEntries(ACTIONS.map((a) => [a, false]));
    this.pressed = new Set();
    this.handlers = {};

    window.addEventListener('keydown', (e) => {
      // Typing in a text box (rider name, room code) isn't riding.
      if (e.target.closest?.('input, textarea') && e.code !== 'Escape') return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        this.emit('pause');
        return;
      }
      if (e.code === 'KeyR') {
        this.emit('restart');
        return;
      }
      if (e.code === 'KeyC' && !e.repeat) {
        this.emit('camera');
        return;
      }
      const a = KEYMAP[e.code];
      if (!a) return;
      e.preventDefault();
      if (!this.keys[a]) this.pressed.add(a);
      this.keys[a] = true;
    });
    window.addEventListener('keyup', (e) => {
      const a = KEYMAP[e.code];
      if (a) this.keys[a] = false;
    });
    // Releasing keys while the window is unfocused would leave them "stuck".
    window.addEventListener('blur', () => {
      for (const a of ACTIONS) this.keys[a] = this.touch[a] = false;
    });
  }

  /** Wires up on-screen buttons that have a data-action attribute. */
  bindTouch(root) {
    root.querySelectorAll('[data-action]').forEach((btn) => {
      const a = btn.dataset.action;
      const down = (e) => {
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        if (!this.touch[a]) this.pressed.add(a);
        this.touch[a] = true;
        btn.classList.add('active');
      };
      const up = () => {
        this.touch[a] = false;
        btn.classList.remove('active');
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  is(a) {
    return this.keys[a] || this.touch[a];
  }

  /** Builds the control state the bike physics reads each frame. */
  controls() {
    const c = {
      steer: (this.is('right') ? 1 : 0) - (this.is('left') ? 1 : 0),
      pedal: this.is('pedal'),
      brake: this.is('brake'),
      drift: this.is('drift'),
      jump: this.pressed.has('jump'), // true only on the frame it is pressed
      jumpHeld: this.is('jump'), // true while held (used for in-air tricks)
      trickA: this.is('trickA'), // Q: tailwhip / 4x4 barrel roll left
      trickB: this.is('trickB'), // E: can can / 4x4 barrel roll right
    };
    this.pressed.clear();
    return c;
  }

  on(event, fn) {
    (this.handlers[event] ||= []).push(fn);
  }

  emit(event) {
    for (const fn of this.handlers[event] || []) fn();
  }
}
