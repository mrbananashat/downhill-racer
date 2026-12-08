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
  KeyF: 'wheelie',
};

const ACTIONS = ['left', 'right', 'pedal', 'brake', 'jump', 'drift', 'trickA', 'trickB', 'wheelie'];

/**
 * Controllers use the browser's "standard" button layout (Xbox positions):
 *   0 bottom face, 1 right face, 2 left face, 3 top face, 4 LB, 5 RB, 6 LT, 7 RT,
 *   8 back/select, 9 start, 10 L3, 11 R3, 12-15 d-pad up/down/left/right.
 * Almost every pad (Xbox, PlayStation, Switch Pro, 8BitDo in X-input or
 * Switch mode) is reported like that. Pads the browser doesn't recognise
 * – like an 8BitDo SN30 Pro in D-input mode – are remapped below.
 */
const PAD_ACTIONS = {
  pedal: [7], // RT (ZR)
  brake: [6, 1], // LT (ZL), right face button
  jump: [0], // bottom face button
  drift: [5], // RB (R)
  wheelie: [4], // LB (L)
  trickA: [2], // left face button
  trickB: [3], // top face button
};
// Raw button number for each standard button, for pads the browser doesn't map.
const RAW_LAYOUTS = {
  // 8BitDo SN30 Pro / SN30 Pro+ / SF30 Pro in D-input (Android) mode.
  '8bitdo': [1, 0, 4, 3, 6, 7, 8, 9, 10, 11, 13, 14],
};
const DEAD = 0.18;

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
    // Controllers.
    this.pad = Object.fromEntries(ACTIONS.map((a) => [a, false]));
    this.padSteer = 0;
    this.padPrev = {}; // standard button → was down last frame
    this.navHeld = { dir: null, t: 0 };
    this.padName = null;
    window.addEventListener('gamepadconnected', (e) => this.emit('padconnect', padLabel(e.gamepad)));
    window.addEventListener('gamepaddisconnected', (e) => this.emit('paddisconnect', padLabel(e.gamepad)));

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
    return this.keys[a] || this.touch[a] || this.pad[a];
  }

  /** The first connected controller (or null). */
  gamepad() {
    for (const p of navigator.getGamepads?.() ?? []) if (p && p.connected) return p;
    return null;
  }

  /**
   * Reads the controller (call once per frame). Riding actions go into
   * `pad`; on menus the d-pad/stick, bottom and right buttons emit 'nav',
   * 'confirm' and 'back'; Start pauses, Back/Select changes the camera.
   */
  poll(dt, menus) {
    const gp = this.gamepad();
    if (!gp) {
      if (this.padName) for (const a of ACTIONS) this.pad[a] = false;
      this.padName = null;
      this.padSteer = 0;
      return;
    }
    this.padName = padLabel(gp);
    const { button, axes } = readPad(gp);
    const down = (i) => button(i) > 0.35;

    // Riding.
    const sx = axes[0];
    const stick = Math.abs(sx) < DEAD ? 0 : Math.sign(sx) * ((Math.abs(sx) - DEAD) / (1 - DEAD));
    const dpad = (down(15) ? 1 : 0) - (down(14) ? 1 : 0);
    this.padSteer = dpad || stick;
    for (const [a, list] of Object.entries(PAD_ACTIONS)) {
      const on = list.some(down) || (a === 'wheelie' && axes[1] > 0.6 && !menus);
      if (on && !this.pad[a]) this.pressed.add(a);
      this.pad[a] = on;
    }

    // Buttons that act once per press.
    const edge = (i) => {
      const d = down(i);
      const was = this.padPrev[i];
      this.padPrev[i] = d;
      return d && !was;
    };
    if (edge(9)) this.emit('start');
    if (edge(8)) this.emit(menus ? 'back' : 'camera');
    const a = edge(0);
    const b = edge(1);
    if (menus) {
      if (a) this.emit('confirm');
      if (b) this.emit('back');
      // Menu movement, repeating while held.
      const ay = axes[1];
      const dir = down(12) || ay < -0.6 ? 'up' : down(13) || ay > 0.6 ? 'down' : down(14) || sx < -0.6 ? 'left' : down(15) || sx > 0.6 ? 'right' : null;
      if (dir !== this.navHeld.dir) {
        this.navHeld = { dir, t: 0.4 };
        if (dir) this.emit('nav', dir);
      } else if (dir && (this.navHeld.t -= dt) <= 0) {
        this.navHeld.t = 0.13;
        this.emit('nav', dir);
      }
    } else this.navHeld.dir = null;
  }

  /** Shakes the controller (strong = big motor, weak = small motor, 0..1). */
  rumble(strong, weak = strong, ms = 200) {
    const gp = this.gamepad();
    const act = gp?.vibrationActuator;
    if (!act?.playEffect) return;
    act.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }).catch(() => {});
  }

  /** Builds the control state the bike physics reads each frame. */
  controls() {
    const c = {
      steer: (this.keys.right || this.touch.right ? 1 : 0) - (this.keys.left || this.touch.left ? 1 : 0) || this.padSteer,
      pedal: this.is('pedal'),
      brake: this.is('brake'),
      drift: this.is('drift'),
      jump: this.pressed.has('jump'), // true only on the frame it is pressed
      jumpHeld: this.is('jump'), // true while held (used for in-air tricks)
      trickA: this.is('trickA'), // Q: tailwhip / 4x4 barrel roll left
      trickB: this.is('trickB'), // E: can can / 4x4 barrel roll right
      wheelie: this.is('wheelie'), // F: pull a wheelie
    };
    this.pressed.clear();
    return c;
  }

  on(event, fn) {
    (this.handlers[event] ||= []).push(fn);
  }

  emit(event, ...args) {
    for (const fn of this.handlers[event] || []) fn(...args);
  }
}

const hatAxes = new Set(); // pads whose last axis has been seen resting like a hat

/** A short, friendly name for a controller. */
function padLabel(gp) {
  const id = gp.id.toLowerCase();
  if (id.includes('8bitdo') || id.includes('2dc8')) return id.includes('sn30') ? '8BitDo SN30 Pro' : '8BitDo controller';
  if (id.includes('xbox') || id.includes('045e')) return 'Xbox controller';
  if (id.includes('dualsense') || id.includes('dualshock') || id.includes('054c')) return 'PlayStation controller';
  if (id.includes('pro controller') || id.includes('057e')) return 'Switch Pro controller';
  return 'Controller';
}

/**
 * Button values (0..1) by *standard* button number, and the stick axes, for
 * any pad: the browser's standard mapping when it has one, otherwise a raw
 * layout (8BitDo D-input) with the d-pad read from its hat axis.
 */
function readPad(gp) {
  const B = gp.buttons;
  const val = (raw) => (B[raw] ? (typeof B[raw] === 'object' ? Math.max(B[raw].value, B[raw].pressed ? 1 : 0) : B[raw]) : 0);
  if (gp.mapping === 'standard') return { button: (i) => val(i), axes: [gp.axes[0] ?? 0, gp.axes[1] ?? 0] };
  const id = gp.id.toLowerCase();
  const layout = id.includes('8bitdo') || id.includes('2dc8') ? RAW_LAYOUTS['8bitdo'] : null;
  // D-pad on a hat axis (the last one): -1 up, then clockwise in steps of
  // 2/7, and above 1 when centred – that resting value is how we know it's a hat.
  const k = gp.axes.length - 1;
  const v = k >= 4 ? gp.axes[k] : 0;
  if (Math.abs(v) > 1.05) hatAxes.add(gp.index);
  const hatDir = !hatAxes.has(gp.index) || Math.abs(v) > 1.05 ? -1 : Math.round(((v + 1) * 7) / 2) % 8; // 0 up … 7 up-left
  const hatHas = (dirs) => dirs.includes(hatDir);
  return {
    button: (i) => {
      if (i >= 12 && i <= 15) {
        const raw = val(i);
        if (raw) return raw;
        if (i === 12) return hatHas([7, 0, 1]) ? 1 : 0;
        if (i === 13) return hatHas([3, 4, 5]) ? 1 : 0;
        if (i === 14) return hatHas([5, 6, 7]) ? 1 : 0;
        return hatHas([1, 2, 3]) ? 1 : 0;
      }
      return val(layout ? layout[i] ?? i : i);
    },
    axes: [gp.axes[0] ?? 0, gp.axes[1] ?? 0],
  };
}
