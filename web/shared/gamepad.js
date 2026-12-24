// Reads every connected controller through the browser's Gamepad API and turns
// it into named button events. Chromium already knows Xbox, PlayStation,
// Switch and most Bluetooth pads, and presents them in one "standard" layout.
// Shared by the page engine and the app's own menu.
function createPads(opts) {
  const NAMES = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'l3', 'r3', 'up', 'down', 'left', 'right'];
  const REPEATS = new Set(['up', 'down', 'left', 'right', 'lt', 'rt']);
  const FIRST_REPEAT = 380, NEXT_REPEAT = 105, HOLD = 650;
  const STICK_ON = 0.55, STICK_FIRM = 0.8, STICK_OFF = 0.35, DEADZONE = 0.18;
  const now = opts.now || (() => performance.now());
  const pads = new Map(); // index -> { held: Map(name -> {since, next, long}), stick, armed }
  let lastInput = 0, lastPad = 0, timer = 0;
  // Browsers hide a controller from a page until a button is pressed there. A
  // button that is down as soon as we listen was held over from before, for
  // example the one that opened the menu. Later it is a press that counts.
  const HELD_OVER = 400;
  let since = null;

  // Some older pads aren't in the standard layout and report the D-pad as one
  // "hat" axis: eight directions between -1 and 1, and a value outside when idle.
  function hat(value) {
    const none = { up: false, down: false, left: false, right: false };
    if (typeof value !== 'number' || value < -1.01 || value > 1.01) return none;
    const i = Math.round((value + 1) * 3.5);
    return { up: i === 7 || i === 0 || i === 1, right: i >= 1 && i <= 3, down: i >= 3 && i <= 5, left: i >= 5 && i <= 7 };
  }

  function read(gp, st) {
    const down = new Set();
    NAMES.forEach((name, i) => {
      const b = gp.buttons[i];
      if (b && (b.pressed || b.value > 0.5)) down.add(name);
    });
    if (gp.mapping !== 'standard' && gp.axes.length > 9) {
      const h = hat(gp.axes[9]);
      // An untouched hat can read exactly 0 until it is first used.
      if (gp.axes[9] !== 0) for (const d in h) if (h[d]) down.add(d);
    }
    if (opts.swapAB && opts.swapAB()) {
      const a = down.has('a'), b = down.has('b');
      down.delete('a'); down.delete('b');
      if (a) down.add('b');
      if (b) down.add('a');
    }
    // The left stick doubles as a D-pad, with hysteresis so it can't flutter.
    const x = gp.axes[0] || 0, y = gp.axes[1] || 0;
    if (!(opts.stickIsPointer && opts.stickIsPointer())) {
      const limit = st.stick ? STICK_OFF : STICK_ON;
      let dir = null;
      const push = Math.max(Math.abs(x), Math.abs(y));
      if (push > limit && (st.stick || push > STICK_FIRM || !opts.firmStick?.())) {
        dir = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
      }
      st.stick = dir;
      if (dir) down.add(dir);
    }
    return down;
  }

  const curve = (v) => (Math.abs(v) < DEADZONE ? 0 : Math.sign(v) * ((Math.abs(v) - DEADZONE) / (1 - DEADZONE)) ** 2);

  function step(list) {
    const t = now();
    if (since === null) since = t;
    const seen = new Set();
    let active = false;
    const axes = { lx: 0, ly: 0, rx: 0, ry: 0 };
    for (const gp of list) {
      if (!gp || !gp.connected) continue;
      seen.add(gp.index);
      let st = pads.get(gp.index);
      const fresh = !st;
      if (fresh) pads.set(gp.index, (st = { held: new Map(), stick: null, armed: t - since > HELD_OVER }));
      const down = read(gp, st);
      if (!st.armed) {
        if (down.size === 0) st.armed = true;
        continue;
      }
      for (const name of down) {
        active = true;
        lastPad = gp.index;
        const h = st.held.get(name);
        if (!h) {
          st.held.set(name, { since: t, next: t + FIRST_REPEAT, long: false });
          opts.onDown(name, false, st.stick === name);
        } else if (REPEATS.has(name)) {
          if (t >= h.next) { h.next = t + NEXT_REPEAT; opts.onDown(name, true); }
        } else if (!h.long && t - h.since > HOLD) {
          h.long = true;
          if (opts.onHold) opts.onHold(name);
        }
      }
      for (const name of st.held.keys()) if (!down.has(name)) st.held.delete(name);
      const c = [gp.axes[0], gp.axes[1], gp.axes[2], gp.axes[3]].map((v) => curve(v || 0));
      // With several pads, the one being pushed furthest wins.
      ['lx', 'ly', 'rx', 'ry'].forEach((k, i) => { if (Math.abs(c[i]) > Math.abs(axes[k])) axes[k] = c[i]; });
    }
    for (const i of [...pads.keys()]) if (!seen.has(i)) pads.delete(i);
    if (axes.lx || axes.ly || axes.rx || axes.ry) active = true;
    if (active) lastInput = t;
    if (opts.onAxes) opts.onAxes(axes);
    return seen.size;
  }

  function loop() {
    let count = 0;
    try {
      if (!opts.enabled || opts.enabled()) count = step(navigator.getGamepads());
      else { pads.clear(); since = null; }
    } catch (e) { /* the API is blocked in this document */ }
    // Fast while in use, slow while idle, so it costs next to no battery.
    const idle = now() - lastInput;
    timer = setTimeout(loop, count === 0 ? 500 : idle < 4000 ? 16 : 50);
  }

  return {
    start() {
      if (timer) return;
      loop();
      // Right away, instead of at the next slow look.
      addEventListener('gamepadconnected', () => { clearTimeout(timer); loop(); });
    },
    step,
    // A light tap, on controllers that can.
    buzz() { [...navigator.getGamepads()].find((g) => g?.index === lastPad)?.vibrationActuator?.playEffect?.('dual-rumble', { duration: 50, weakMagnitude: 0.6, strongMagnitude: 0.25 }).catch(() => {}); },
    reset() { pads.clear(); since = null; },
  };
}
