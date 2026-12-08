/**
 * Moving around the menus with a controller: the d-pad/stick moves a
 * highlight between the buttons on screen (to the nearest one in that
 * direction), the bottom button presses it, and left/right change sliders
 * and drop-downs.
 */
const ROOTS = ['#menu', '#pause', '#results', '#garage', '#settings', '#achievements', '#lobby', '#replay-bar'];
const ITEMS = 'button:not(:disabled), input, select, a[href]';

export class PadNav {
  constructor() {
    this.current = null;
  }

  /** Everything you can move to right now. */
  items() {
    const out = [];
    for (const sel of ROOTS) {
      const root = document.querySelector(sel);
      if (!root || root.classList.contains('hidden') || !root.getClientRects().length) continue;
      for (const el of root.querySelectorAll(ITEMS)) {
        if (!el.getClientRects().length) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        out.push(el);
      }
    }
    return out;
  }

  valid(el) {
    return el && el.isConnected && this.items().includes(el);
  }

  /** The highlighted item (the screen's main button if nothing is yet). */
  focused() {
    if (this.valid(this.current)) return this.current;
    const items = this.items();
    const primary = items.find((el) => el.classList.contains('primary')) ?? items[0] ?? null;
    this.set(primary);
    return primary;
  }

  set(el) {
    this.current?.classList.remove('pad-focus');
    this.current = el;
    if (!el) return;
    el.classList.add('pad-focus');
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  move(dir) {
    const from = this.focused();
    if (!from) return;
    // Sliders and drop-downs take left/right themselves.
    if ((dir === 'left' || dir === 'right') && this.adjust(from, dir === 'right' ? 1 : -1)) return;
    const a = from.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    let best = null;
    let bestScore = Infinity;
    for (const el of this.items()) {
      if (el === from) continue;
      const r = el.getBoundingClientRect();
      const ex = Math.max(r.left, Math.min(ax, r.right)) - ax; // to the nearest point of the box
      const ey = Math.max(r.top, Math.min(ay, r.bottom)) - ay;
      const cx = r.left + r.width / 2 - ax;
      const cy = r.top + r.height / 2 - ay;
      const along = dx ? cx * dx : cy * dy;
      if (along <= 4) continue;
      const side = dx ? Math.abs(ey) : Math.abs(ex);
      const score = along + side * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) this.set(best);
    return !!best;
  }

  adjust(el, step) {
    if (el.tagName === 'INPUT' && el.type === 'range') {
      if (step > 0) el.stepUp();
      else el.stepDown();
    } else if (el.tagName === 'SELECT') {
      const n = el.options.length;
      el.selectedIndex = (el.selectedIndex + step + n) % n;
    } else return false;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  press() {
    const el = this.focused();
    if (!el) return;
    if (el.tagName === 'INPUT' && el.type !== 'checkbox' && el.type !== 'range') el.focus();
    else el.click();
  }

  clear() {
    this.set(null);
  }
}
