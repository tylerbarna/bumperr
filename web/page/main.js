// Turns button presses and remote commands into actions on the page.
// Input goes out as real mouse and key events, sent by the app around us.
const native = window.ipc && window.ipc.postMessage.bind(window.ipc);
const post = (m) => { try { native(JSON.stringify(m)); } catch (e) { /* closing */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms) => {
  const end = performance.now() + ms;
  while (performance.now() < end) { if (test()) return true; await sleep(30); }
  return !!test();
};

// Web pages hand the system their play, pause and stop functions through the
// Media Session standard. Keeping a note of them gives us a control channel
// that has nothing to do with what the player looks like.
const mediaHandlers = {};
try {
  const real = MediaSession.prototype.setActionHandler;
  MediaSession.prototype.setActionHandler = function (action, fn) {
    if (fn) mediaHandlers[action] = fn; else delete mediaHandlers[action];
    return real.call(this, action, fn);
  };
} catch (e) { /* not available */ }

const cfg = Object.assign({ swapAB: false, hover: true }, window.__BUMPERR_CONFIG__ || {});
try { delete window.__BUMPERR_CONFIG__; } catch (e) { /* fine */ }

const ui = createOverlay();
const ignoredLayers = new WeakSet();
const visited = new Map(); // address -> where the ring was
let focus = null; // { el, key, rect }
let pointerMode = false, pointer = { x: innerWidth / 2, y: innerHeight / 2 };
let paused = false; // the app's own menu is open
let lastUsed = -1e9, lastPressed = null, controlsUntil = 0, place = location.href;
let ringWanted = false;

// ---- Real input, checked ----------------------------------------------------
let scale = 1, trusted = true, seenMove = null;
// Frames report their own mouse moves, so each one has to be listened to.
const watched = new WeakSet();
function watchMouse() {
  for (const d of documents()) {
    if (watched.has(d)) continue;
    watched.add(d);
    d.addEventListener('mousemove', (e) => {
      if (!e.isTrusted) return;
      const o = d === document ? { x: 0, y: 0 } : offsetOf(d.documentElement);
      seenMove = { x: e.clientX + o.x, y: e.clientY + o.y, t: performance.now() };
    }, true);
  }
}
const keyDescribe = { Escape: 27, Enter: 13, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32, x: 88, '/': 191 };

async function moveTo(x, y) {
  watchMouse();
  const aim = (off = 0) => post({ t: 'mouse', k: 'move', x: (x + off) * scale, y: y * scale });
  // The browser only reports a move if the position changes.
  if (seenMove && Math.abs(seenMove.x - x) < 1.5 && Math.abs(seenMove.y - y) < 1.5) { aim(4); await sleep(20); }
  // Display scaling or page zoom can shift the target: measure and correct.
  // One odd reading can be the real mouse, so only two in a row count.
  let odd = 0;
  for (let i = 0; i < 4; i += 1) {
    const t0 = performance.now();
    aim(i % 2);
    if (!await until(() => seenMove && seenMove.t >= t0, 160)) { if (i) continue; return false; }
    const want = { x: x + i % 2, y };
    if (Math.abs(seenMove.x - want.x) <= 2 && Math.abs(seenMove.y - want.y) <= 2) return true;
    const ratio = Math.hypot(want.x, want.y) / Math.max(1, Math.hypot(seenMove.x, seenMove.y));
    if (odd && Math.abs(ratio / odd - 1) < 0.02) { scale = Math.min(5, Math.max(0.2, scale * ratio)); odd = 0; } else odd = ratio;
  }
  return true;
}
function sendKey(key, mods) {
  if (trusted) { post({ t: 'key', key, mods: mods || 0 }); return; }
  const target = activeElement() || document.body;
  for (const type of ['keydown', 'keyup']) {
    target.dispatchEvent(new KeyboardEvent(type, { key, keyCode: keyDescribe[key], which: keyDescribe[key], bubbles: true, cancelable: true, shiftKey: mods === 8 }));
  }
}
async function clickAt(x, y, el) {
  const real = await moveTo(x, y);
  trusted = real;
  if (real) { post({ t: 'mouse', k: 'click', x: x * scale, y: y * scale }); return; }
  const target = el || elementAt(x, y);
  if (target) { if (isText(target)) target.focus(); target.click(); }
}

// Try ways of doing something until one visibly works, and start with that one
// next time. This is what keeps the app going when Plex changes something.
const worked = {};
async function attempt(name, ways, check, wait = 500) {
  const first = worked[name] || 0;
  const order = [...ways.keys()].sort((a, b) => (b === first) - (a === first));
  for (const i of order) {
    let sent;
    try { sent = await ways[i](); } catch (e) { sent = false; }
    if (sent === false) continue;
    if (await until(check, wait)) { worked[name] = i; return true; }
  }
  return false;
}

// ---- Player -----------------------------------------------------------------
function bigVideo() {
  for (const v of document.querySelectorAll('video')) {
    const r = box(v);
    if (v.readyState > 0 && area({ left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(innerWidth, r.right), bottom: Math.min(innerHeight, r.bottom) }) > innerWidth * innerHeight * 0.55 && isShown(v)) return v;
  }
  return null;
}
const media = () => bigVideo() || [...document.querySelectorAll('video,audio')].find((m) => !m.paused) || document.querySelector('video,audio');
const neutral = () => { const a = activeElement(); if (a && a !== document.body && !isText(a)) a.blur(); };
const controlling = () => performance.now() < controlsUntil;
let wiggle = 0;
async function wakeControls() {
  wiggle = 1 - wiggle;
  await moveTo(innerWidth / 2 + wiggle * 3, innerHeight / 2);
}
async function playPause() {
  const m = media();
  if (!m) return;
  const was = m.paused;
  await attempt('playpause', [
    () => { const h = mediaHandlers[was ? 'play' : 'pause']; if (!h) return false; h({ action: was ? 'play' : 'pause' }); return true; },
    () => { neutral(); sendKey(' '); },
    () => { if (was) m.play(); else m.pause(); },
  ], () => m.paused !== was, 300);
}
async function seek(sign, big) {
  const m = media();
  if (!m || (big && !bigVideo())) return;
  if (big) { neutral(); sendKey(sign > 0 ? ']' : '['); return; }
  const t = m.currentTime;
  await attempt('seek', [
    () => { if (!bigVideo()) return false; neutral(); sendKey(sign > 0 ? 'ArrowRight' : 'ArrowLeft'); return true; },
    () => { const h = mediaHandlers[sign > 0 ? 'seekforward' : 'seekbackward']; if (!h) return false; h({ action: sign > 0 ? 'seekforward' : 'seekbackward' }); return true; },
    () => { m.currentTime = Math.max(0, Math.min(m.duration || 1e9, m.currentTime + (sign > 0 ? 30 : -10))); },
  ], () => (sign > 0 ? m.currentTime > t + 4 : m.currentTime < t - 1 || m.currentTime < 1) || m.seeking || !m.isConnected, 700);
}
async function skip(sign) {
  const h = mediaHandlers[sign > 0 ? 'nexttrack' : 'previoustrack'];
  if (h) { h({ action: sign > 0 ? 'nexttrack' : 'previoustrack' }); return; }
  neutral();
  sendKey(sign > 0 ? 'ArrowRight' : 'ArrowLeft', 8);
}
async function volume(sign) {
  const m = media();
  if (!m) return;
  const v = m.volume;
  await attempt('volume', [
    () => { if (!bigVideo()) return false; neutral(); sendKey(sign > 0 ? 'ArrowUp' : 'ArrowDown'); return true; },
    () => { m.volume = Math.max(0, Math.min(1, m.volume + sign * 0.08)); },
  ], () => m.volume !== v || (sign > 0 ? v >= 1 : v <= 0), 250);
  ui.toast(`Volume ${Math.round(m.volume * 100)}%`, 900);
}
// Only within Plex: never back to a blank page or a sign-in page elsewhere.
function goBack() {
  const nav = window.navigation;
  if (nav ? !nav.canGoBack : history.length < 2) return false;
  history.back();
  return true;
}
// Controls slide and fade in. Wait until one has stopped moving.
async function steady(el, ms = 700) {
  let last = '';
  return until(() => { const now = Object.values(box(el)).map(Math.round).join(); const same = now === last; last = now; return same && el.isConnected && isShown(el); }, ms);
}
// The player's own buttons. Names are only a hint here: without a match, the
// next way is tried.
async function playerButton(pick) {
  const find = () => pick(collect({ root: document, noGuess: true, all: true }).filter((c) => c.el.matches('button,[role=button]')));
  await wakeControls();
  let c = null;
  await until(() => (c = find()), 700);
  if (!c || !await steady(c.el)) return false;
  const m = mid(box(c.el));
  await clickAt(m.x, m.y, c.el);
  return true;
}
const named = (list, want, not) => list.find(({ el }) => { const n = [el.dataset.testid, el.id, el.getAttribute('aria-label'), el.title].join(' '); return want.test(n) && !not.test(n); });
async function leavePlayer() {
  const gone = () => !bigVideo();
  const m = media();
  const ok = await attempt('stop', [
    // First what a person would press. Plex's stop handler can leave a live
    // channel half closed, so it only comes second.
    () => playerButton((l) => named(l, /close|stop|exit/i, /full|caption|subtitle/i)),
    () => { const h = mediaHandlers.stop; if (!h) return false; h({ action: 'stop' }); return true; },
    () => { neutral(); sendKey('Escape'); setTimeout(() => sendKey('x'), 60); },
    // Whatever it's called, the way out of a player is at the top left.
    () => playerButton((l) => l.filter((c) => c.rect.top < innerHeight * 0.2 && c.rect.left < innerWidth * 0.2)[0]),
    goBack,
  ], gone, 700);
  if (!ok) { ui.toast('Closing the player…'); location.reload(); return; }
  if (m && m.isConnected && !m.paused) m.pause();
  controlsUntil = 0;
  setFocus(null);
  settle();
}

// ---- Focus ------------------------------------------------------------------
const keyOf = (el) => (el.getAttribute('href') || '') + '|' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 60);
const alive = (f) => !!f && f.el.isConnected && isShown(f.el) && area(box(f.el)) > 20;

function items(freeAxis) {
  const layer = topLayer(ignoredLayers);
  const player = !layer && !!bigVideo();
  const list = collect({ root: layer || document, freeAxis, from: focus && focus.el, all: !!layer || player });
  if (layer && !list.length) return { layer: null, list: collect({ freeAxis, from: focus && focus.el }) };
  return { layer, list };
}

let hoverTimer = 0;
function setFocus(c, how = {}) {
  clearTimeout(hoverTimer);
  if (!c) { focus = null; ringWanted = false; ui.ring(null); return; }
  focus = { el: c.el, key: keyOf(c.el), rect: box(c.el) };
  ringWanted = true;
  if (!how.still) {
    const r = focus.rect;
    const comfy = r.top > innerHeight * 0.12 && r.bottom < innerHeight * 0.92 && r.left > 0 && r.right < innerWidth;
    if (!comfy) c.el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: how.repeat ? 'instant' : 'smooth' });
  }
  follow();
  // Hover shows Plex's own highlight and the buttons on a poster.
  if (cfg.hover || bigVideo()) hoverTimer = setTimeout(hoverFocus, how.repeat ? 260 : 170);
}
async function hoverFocus() {
  if (!alive(focus) || paused) return;
  const a = box(focus.el);
  await sleep(50);
  if (!alive(focus)) return;
  const b = box(focus.el);
  if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) > 1) { hoverTimer = setTimeout(hoverFocus, 80); return; }
  const p = spot(focus.el);
  if (p) moveTo(p.x, p.y);
}
// Keeps the ring on its target while the page moves underneath.
let following = 0;
function follow() {
  cancelAnimationFrame(following);
  let still = 0, last = '';
  const tick = () => {
    if (!ringWanted || pointerMode || paused || !alive(focus)) { ui.ring(null); return; }
    focus.rect = box(focus.el);
    const now = Object.values(focus.rect).map(Math.round).join();
    if (now !== last) { ui.ring(focus.rect); last = now; still = 0; } else still += 1;
    if (still < 30) following = requestAnimationFrame(tick);
  };
  tick();
}
addEventListener('scroll', () => { if (ringWanted) follow(); }, { capture: true, passive: true });
addEventListener('resize', () => { if (ringWanted) follow(); });

// Lists reuse and replace their elements while scrolling. Find the same item
// again by its link or label, or else whatever is in the same spot.
function recover() {
  if (alive(focus)) return true;
  if (!focus) return false;
  const { list } = items();
  let c = list.find((i) => keyOf(i.el) === focus.key && focus.key !== '|');
  if (!c && list.length) {
    const m = mid(focus.rect);
    const d = (i) => { const n = mid(i.rect); return Math.hypot(n.x - m.x, n.y - m.y); };
    c = list.reduce((a, b) => (d(a) <= d(b) ? a : b));
    if (d(c) > innerWidth * 0.3) c = null;
  }
  setFocus(c || null, { still: true });
  return !!c;
}

function startFocus() {
  const { layer, list } = items();
  const seen = visited.get(location.href);
  const back = seen && !layer && list.find((c) => keyOf(c.el) === seen.key);
  const c = back || (layer ? list[0] : bigVideo() ? playerFirst(list) : pickFirst(list));
  if (c) setFocus(c);
  return !!c;
}
const playerFirst = (list) => {
  // The middle of the bottom bar is where every player puts play and pause.
  const d = (c) => { const m = mid(c.rect); return Math.abs(m.x - innerWidth / 2) + Math.abs(m.y - innerHeight) * 1.5; };
  return list.length ? list.reduce((a, b) => (d(a) <= d(b) ? a : b)) : null;
};

const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
let cameFrom = null; // { el, to, dir }: the opposite direction undoes a step
let moving = false;
async function move(dir, repeat) {
  if (moving) return;
  moving = true;
  try {
    if (!recover()) { if (!startFocus()) scrollPage(dir === 'up' ? -1 : 1, 0.5); return; }
    const axis = dir === 'left' || dir === 'right' ? 'x' : 'y';
    const sign = dir === 'right' || dir === 'down' ? 1 : -1;
    const layer = items().layer;
    if (layer && !layer.contains(focus.el)) { startFocus(); return; }
    for (let round = 0; round < 3; round += 1) {
      if (!alive(focus) && !recover()) return;
      const { list } = items(axis);
      const here = focus.el;
      const undo = cameFrom && cameFrom.to === here && cameFrom.dir === OPPOSITE[dir] && cameFrom.el.isConnected && regionOf(cameFrom.el) !== regionOf(here) && list.find((c) => c.el === cameFrom.el);
      const next = undo ? { ...undo, inBeam: true } : pickNext({ el: here, rect: box(here) }, list, dir);
      const go = () => { cameFrom = { el: here, to: next.el, dir }; setFocus(next, { repeat }); };
      if (undo) { go(); return; }
      const s = scrollerOf(focus.el, axis);
      const room = s && (axis === 'x'
        ? (sign > 0 ? s.scrollLeft + s.clientWidth < s.scrollWidth - 4 : s.scrollLeft > 4)
        : (sign > 0 ? s.scrollTop + s.clientHeight < s.scrollHeight - 4 : s.scrollTop > 4));
      const leaving = next && s && !s.contains(next.el);
      if (next && !(room && (leaving || !next.inBeam && axis === 'x'))) { go(); return; }
      if (!room) { if (next && (axis === 'y' || next.inBeam || !canScroll(s, 'x'))) go(); return; }
      // More of the list exists but isn't built yet: bring it in and look again.
      const step = (axis === 'x' ? s.clientWidth : s.clientHeight) * 0.6 * sign;
      s.scrollBy({ left: axis === 'x' ? step : 0, top: axis === 'y' ? step : 0, behavior: 'instant' });
      await sleep(140);
    }
  } finally { moving = false; }
}

function scrollPage(sign, amount) {
  const s = (focus && alive(focus) && scrollerOf(focus.el, 'y')) || [...document.querySelectorAll('div,main')].filter((e) => canScroll(e, 'y')).sort((a, b) => area(box(b)) - area(box(a)))[0] || document.scrollingElement;
  s.scrollBy({ top: sign * s.clientHeight * amount, behavior: 'smooth' });
  if (!focus) return;
  const was = focus.rect;
  setTimeout(() => {
    if (!focus) return;
    if (alive(focus) && focus.el.getBoundingClientRect().top > 0 && focus.el.getBoundingClientRect().bottom < innerHeight) return;
    const { list } = items();
    const m = mid(was);
    const inside = list.filter((c) => s.contains(c.el));
    if (inside.length) setFocus(inside.reduce((a, b) => (Math.hypot(mid(a.rect).x - m.x, mid(a.rect).y - m.y) <= Math.hypot(mid(b.rect).x - m.x, mid(b.rect).y - m.y) ? a : b)));
  }, 420);
}

// ---- Selecting --------------------------------------------------------------
// A point that belongs to the element itself, not to a button lying on it.
function spot(el) {
  const r = box(el);
  const w = r.right - r.left, h = r.bottom - r.top;
  let any = null;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.3, 0.3], [0.7, 0.3], [0.3, 0.6], [0.7, 0.6], [0.15, 0.5], [0.85, 0.5], [0.5, 0.1]]) {
    const x = r.left + w * fx, y = r.top + h * fy;
    const hit = elementAt(x, y);
    if (!hit || x < 0 || y < 0) continue;
    if (hit === el || el.contains(hit)) {
      any = any || { x, y };
      const inner = hit.closest(SELECTOR);
      if (!inner || inner === el || !el.contains(inner)) return { x, y };
    } else if (sameCard(el, hit)) any = any || { x, y };
  }
  return any;
}
// The buttons that appear on a poster while it is hovered.
function extrasOf(el) {
  const r = box(el);
  return findAll(document, 'button,[role=button]').filter((b) => {
    if (b === el || !isShown(b)) return false;
    const k = box(b), m = mid(k);
    return area(k) > 40 && m.x > r.left - 2 && m.x < r.right + 2 && m.y > r.top - 2 && m.y < r.bottom + 2 && area(k) < area(r) * 0.5;
  });
}

const fingerprint = () => { const { layer, list } = items(); return `${location.href}|${!!bigVideo()}|${layer ? 1 : 0}|${list.length}|${list.slice(0, 40).map((c) => c.el.tagName[0] + Math.round(c.rect.left / 8)).join('')}`; };

async function select() {
  if (!recover()) { startFocus(); return; }
  const el = focus.el;
  if (el.tagName === 'SELECT') { openSelect(el); return; }
  const range = el.type === 'range' || el.getAttribute('role') === 'slider';
  await steady(el, 400);
  const p = spot(el);
  visited.set(location.href, { key: focus.key });
  lastPressed = el;
  if (range) { el.focus(); ui.toast('Use left and right to change it, B when done'); sliding = el; return; }
  if (p) await clickAt(p.x, p.y, el); else el.click();
  afterClick();
}
// Runs on its own after a click, and gives up as soon as another button is
// pressed, so quick presses are never swallowed.
let clicks = 0;
async function afterClick() {
  const mine = (clicks += 1);
  await sleep(60);
  if (mine !== clicks) return;
  const a = activeElement();
  if (isText(a)) { openKeyboard(); return; }
  // Something may have opened. If so, go there.
  for (const wait of [120, 250, 450]) {
    await sleep(wait);
    if (mine !== clicks) return;
    const { layer } = items();
    if (layer && (!focus || !layer.contains(focus.el))) { setFocus(null); startFocus(); return; }
    if (isText(activeElement())) { openKeyboard(); return; }
  }
  if (!alive(focus)) recover();
}
function openSelect(el) {
  const options = [...el.options].filter((o) => !o.disabled);
  ui.list.show(options.map((o) => o.textContent), options.findIndex((o) => o.selected), (i) => {
    // The original setter, so frameworks that watch the property notice.
    Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView.HTMLSelectElement.prototype, 'value').set.call(el, options[i].value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
let sliding = null;

const field = () => (isText(activeElement()) ? activeElement() : null);
function typeText(s) {
  const f = field();
  if (!f) return;
  if (trusted) { post({ t: 'text', s }); return; }
  f.ownerDocument.execCommand('insertText', false, s);
}
function openKeyboard() {
  const f = field();
  if (!f || ui.keyboard.isOpen || !byPad) return;
  ui.ring(null);
  ui.keyboard.show({
    field, type: typeText, key: sendKey,
    digits: /^(numeric|tel|decimal)$/.test(f.inputMode) || f.type === 'tel' || f.type === 'number' || (f.maxLength > 0 && f.maxLength <= 1),
    closed: () => { const a = field(); if (a) a.blur(); follow(); setTimeout(() => { if (!alive(focus)) startFocus(); }, 500); },
  });
}
async function search() {
  const boxes = () => collect({ root: document }).filter((c) => c.el.type === 'search' || c.el.getAttribute('role') === 'searchbox' || c.el.closest('[role=search]'));
  if (bigVideo()) await leavePlayer();
  const c = boxes()[0] || collect({ root: document }).find((i) => isText(i.el));
  if (c) { setFocus(c); await select(); return; }
  neutral(); sendKey('/');
  await sleep(200);
  if (field()) openKeyboard(); else ui.toast('No search box on this page');
}

async function back() {
  if (sliding) { sliding.blur(); sliding = null; return; }
  const video = bigVideo();
  const { layer } = items();
  if (layer) {
    const before = fingerprint();
    const ok = await attempt('close', [
      () => sendKey('Escape'),
      () => { if (!lastPressed || !lastPressed.isConnected) return false; lastPressed.click(); return true; },
      async () => { await clickAt(2, innerHeight - 2); },
    ], () => fingerprint() !== before, 400);
    if (!ok) ignoredLayers.add(layer); // never hold the controller captive
    if (lastPressed && lastPressed.isConnected) setFocus({ el: lastPressed }, { still: true }); else { setFocus(null); startFocus(); }
    return;
  }
  if (video) {
    if (controlling() && focus) { controlsUntil = 0; setFocus(null); return; }
    await leavePlayer();
    return;
  }
  if (field()) { field().blur(); return; }
  if (!goBack() && !/^#?!?\/?$/.test(location.hash)) goHome();
}

// X on a poster plays it, Y opens its menu.
async function itemAction(kind) {
  if (!recover()) { startFocus(); return; }
  const el = focus.el;
  const p = spot(el);
  if (p) await moveTo(p.x, p.y);
  await sleep(140);
  const extras = extrasOf(el);
  const menuButton = extras.find((b) => (b.getAttribute('aria-haspopup') || 'false') !== 'false');
  let target;
  if (kind === 'menu') target = menuButton;
  else {
    const c = mid(box(el));
    const d = (b) => { const m = mid(box(b)); return Math.hypot(m.x - c.x, m.y - c.y); };
    const near = extras.filter((b) => b !== menuButton).sort((a, b) => d(a) - d(b))[0];
    if (near && d(near) < Math.min(box(el).right - box(el).left, box(el).bottom - box(el).top) * 0.25) target = near;
  }
  if (target) {
    visited.set(location.href, { key: focus.key });
    lastPressed = target;
    const m = mid(box(target));
    await clickAt(m.x, m.y, target);
    afterClick();
  } else if (kind === 'play') await select();
  else if (p) { post({ t: 'mouse', k: 'context', x: p.x * scale, y: p.y * scale }); afterClick(); }
}

async function switchTab(sign) {
  const { list } = items();
  const tabs = findTabs(list);
  if (!tabs) { scrollPage(sign, 0.8); return; }
  const next = tabs.row[tabs.at + sign];
  if (!next) return;
  setFocus(next, { still: true });
  await select();
}

// ---- Pointer ----------------------------------------------------------------
let pointerSent = 0;
function setPointerMode(on) {
  if (pointerMode === on) return;
  pointerMode = on;
  if (on) {
    if (focus && alive(focus)) pointer = mid(box(focus.el));
    ui.ring(null); ui.pointer(pointer);
    ui.toast('Pointer: left stick moves, A clicks, right stick scrolls. Press the right stick again to leave.');
  } else { ui.pointer(null); setFocus(null); }
}
function movePointer(dx, dy) {
  pointer = { x: Math.max(1, Math.min(innerWidth - 2, pointer.x + dx)), y: Math.max(1, Math.min(innerHeight - 2, pointer.y + dy)) };
  ui.pointer(pointer);
  const t = performance.now();
  if (t - pointerSent > 30) { pointerSent = t; post({ t: 'mouse', k: 'move', x: pointer.x * scale, y: pointer.y * scale }); }
}
function wheel(dx, dy) {
  const p = pointerMode ? pointer : focus && alive(focus) ? mid(box(focus.el)) : { x: innerWidth * 0.55, y: innerHeight * 0.6 };
  post({ t: 'mouse', k: 'wheel', x: Math.max(1, Math.min(innerWidth - 2, p.x)) * scale, y: Math.max(1, Math.min(innerHeight - 2, p.y)) * scale, dx, dy });
}

// ---- Commands ---------------------------------------------------------------
let byPad = false;
const busy = new Set();
async function once(name, fn) { if (busy.has(name)) return; busy.add(name); try { await fn(); } finally { busy.delete(name); } }

function press(name, repeat) {
  lastUsed = performance.now();
  clicks += 1;
  hideMouse(true);
  if (ui.list.isOpen) { ui.list.button(name); return; }
  if (ui.keyboard.isOpen) { ui.keyboard.button(name); return; }
  const dir = name === 'up' || name === 'down' || name === 'left' || name === 'right';
  if (name === 'menu') { post({ t: 'menu' }); return; }
  if (name === 'r3') { setPointerMode(!pointerMode); return; }
  if (name === 'l3') { goHome(); return; }
  if (name === 'view') { once('search', search); return; }
  if (sliding && (name === 'left' || name === 'right')) { sendKey(name === 'left' ? 'ArrowLeft' : 'ArrowRight'); return; }
  if (sliding && (dir || name === 'a')) { sliding.blur(); sliding = null; if (name === 'a') return; }
  if (pointerMode) {
    if (name === 'a') { once('ok', async () => { await clickAt(pointer.x, pointer.y); await sleep(80); if (field()) openKeyboard(); }); return; }
    if (dir) { setPointerMode(false); } else if (name === 'b') { once('back', back); return; }
  }
  const video = bigVideo();
  if (video && !topLayer(ignoredLayers)) { playerPress(name, repeat, dir); return; }
  if (dir) move(name, repeat);
  else if (name === 'a') once('ok', select);
  else if (name === 'b') once('back', back);
  else if (name === 'x') once('ok', () => itemAction('play'));
  else if (name === 'y') once('ok', () => itemAction('menu'));
  else if (name === 'lb') once('tab', () => switchTab(-1));
  else if (name === 'rb') once('tab', () => switchTab(1));
  else if (name === 'lt') scrollPage(-1, 0.8);
  else if (name === 'rt') scrollPage(1, 0.8);
}

function playerPress(name, repeat, dir) {
  const inControls = controlling() && focus;
  // "Skip intro", "Next episode": a button offered while the bar is hidden.
  const offer = !inControls && name === 'a' && offered();
  if (offer) { setFocus(offer, { still: true }); once('ok', async () => { await select(); setFocus(null); }); return; }
  if (inControls) controlsUntil = performance.now() + 9000;
  if (dir) {
    if (inControls) { move(name, repeat); return; }
    if (name === 'left') { once('seek', () => seek(-1)); return; }
    if (name === 'right') { once('seek', () => seek(1)); return; }
    once('wake', async () => {
      await wakeControls();
      const buttons = () => items().list.filter((c) => c.el.matches('button,[role=button]'));
      if (!await until(() => buttons().length > 1, 800)) return;
      await steady(buttons()[0]?.el || document.body);
      controlsUntil = performance.now() + 9000;
      setFocus(null);
      startFocus();
    });
  } else if (name === 'a') { if (inControls) once('ok', select); else once('play', playPause); }
  else if (name === 'b') once('back', back);
  else if (name === 'x') once('play', playPause);
  else if (name === 'y') press('down');
  else if (name === 'lb') once('skip', () => skip(-1));
  else if (name === 'rb') once('skip', () => skip(1));
  else if (name === 'lt' && !repeat) once('seek', () => seek(-1, true));
  else if (name === 'rt' && !repeat) once('seek', () => seek(1, true));
}
function offered() {
  const v = bigVideo();
  if (!v || v.paused || (seenMove && performance.now() - seenMove.t < 4000)) return null;
  // Count everything: with the control bar showing there are far more.
  const list = collect({ root: document, noGuess: true, all: true });
  if (!list.length || list.length > 3) return null;
  return list.find((c) => c.el.matches('button,[role=button]') && c.rect.right - c.rect.left > 60 && c.rect.bottom - c.rect.top > 26 && c.el.textContent.trim()) || null;
}
function goHome() {
  if (bigVideo()) { once('back', async () => { await leavePlayer(); location.hash = '#!/'; }); return; }
  location.hash = '#!/';
}

// Commands from the phone remote and the menu. A fixed list, nothing else.
function command(m) {
  if (!m || typeof m !== 'object') return;
  byPad = m.from === 'menu';
  const simple = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'a', back: 'b', info: 'y', playitem: 'x', search: 'view', tabprev: 'lb', tabnext: 'rb', home: 'l3', pointer: 'r3' };
  if (m.c === 'config') { if (typeof m.swapAB === 'boolean') cfg.swapAB = m.swapAB; if (typeof m.hover === 'boolean') cfg.hover = m.hover; return; }
  if (m.c === 'pause') { paused = !!m.on; pads.reset(); if (!paused) { byPad = true; if (focus) { ringWanted = true; follow(); } } else ui.ring(null); return; }
  if (simple[m.c]) { press(simple[m.c], !!m.r); return; }
  lastUsed = performance.now();
  switch (m.c) {
    case 'playpause': once('play', playPause); break;
    case 'fwd': once('seek', () => seek(1)); break;
    case 'rew': once('seek', () => seek(-1)); break;
    case 'next': once('skip', () => skip(1)); break;
    case 'prev': once('skip', () => skip(-1)); break;
    case 'stop': if (bigVideo()) once('back', leavePlayer); break;
    case 'volup': once('vol', () => volume(1)); break;
    case 'voldown': once('vol', () => volume(-1)); break;
    case 'mute': { const v = media(); if (v) { v.muted = !v.muted; ui.toast(v.muted ? 'Muted' : 'Sound on', 900); } break; }
    case 'seekto': { const v = media(); if (v && Number.isFinite(m.to) && v.duration) { const h = mediaHandlers.seekto; if (h) h({ action: 'seekto', seekTime: m.to }); else v.currentTime = Math.max(0, Math.min(v.duration - 1, m.to)); } break; }
    case 'move': if (Number.isFinite(m.dx) && Number.isFinite(m.dy)) { if (!pointerMode) setPointerMode(true); movePointer(m.dx, m.dy); } break;
    case 'click': if (pointerMode) press('a'); break;
    case 'wheel': if (Number.isFinite(m.dy)) wheel(0, m.dy); break;
    case 'text': if (typeof m.s === 'string' && field()) typeText(m.s.slice(0, 200)); break;
    case 'enter': if (field()) { sendKey('Enter'); if (ui.keyboard.isOpen) ui.keyboard.close(); } break;
    case 'erase': if (field()) sendKey('Backspace'); break;
    default:
  }
}

// ---- Housekeeping -----------------------------------------------------------
let mouseHidden = null;
function hideMouse(on) {
  if (mouseHidden === on) return;
  mouseHidden = on;
  post({ t: 'cursor', hidden: on });
}
// Someone picked up a mouse or used the touchscreen: get out of the way.
addEventListener('pointerdown', (e) => { if (e.isTrusted && e.pointerType === 'touch') { byPad = false; setFocus(null); if (pointerMode) setPointerMode(false); } }, true);

const pads = createPads({
  enabled: () => !paused && document.hasFocus(),
  swapAB: () => cfg.swapAB,
  stickIsPointer: () => pointerMode && !ui.keyboard.isOpen && !ui.list.isOpen,
  onDown(name, repeat) { byPad = true; press(name, repeat); },
  onHold(name) { if (name === 'b') goHome(); },
  onAxes(a) {
    if (pointerMode && (a.lx || a.ly)) { lastUsed = performance.now(); movePointer(a.lx * 17, a.ly * 17); }
    if (a.rx || a.ry) wheel(a.rx * 38, a.ry * 38);
  },
});

let lastState = '';
function tick() {
  if (location.href !== place) {
    place = location.href;
    if (focus && !alive(focus)) setFocus(null);
    if (performance.now() - lastUsed < 20000) settle();
  }
  const video = bigVideo();
  if (video && controlling() && focus) {
    // Keep Plex's bar awake while it is being used.
    const p = alive(focus) && spot(focus.el);
    if (p) { wiggle = 1 - wiggle; moveTo(p.x + wiggle, p.y); }
  } else if (video && focus && !topLayer(ignoredLayers)) setFocus(null);
  else if (!video && focus && !alive(focus)) recover();
  const m = media();
  const meta = navigator.mediaSession && navigator.mediaSession.metadata;
  const f = field();
  const s = {
    t: 'state', player: !!video, media: !!m, playing: !!m && !m.paused,
    title: m ? (meta && meta.title) || document.title.replace(/^[^\p{L}\p{N}]+/u, '') : '', sub: (m && meta && (meta.artist || meta.album)) || '',
    at: m ? Math.floor(m.currentTime) : 0, of: m && Number.isFinite(m.duration) ? Math.floor(m.duration) : 0,
    vol: m ? Math.round(m.volume * 100) : 0, muted: !!m && m.muted, field: !!f, secret: !!f && f.type === 'password', pointer: pointerMode,
  };
  const now = JSON.stringify(s);
  if (now !== lastState) { lastState = now; post(s); }
}
// After going somewhere, wait for the page to settle and pick a starting point.
async function settle() {
  const here = place;
  let last = -1;
  for (let i = 0; i < 25 && place === here; i += 1) {
    await sleep(200);
    if (focus || bigVideo() || ui.keyboard.isOpen || pointerMode) return;
    const n = collect({ root: document }).length;
    if (n > 0 && (n === last || i > 4)) { startFocus(); return; }
    last = n;
  }
}

Object.defineProperty(window, '__bumperr', { value: Object.freeze({ command }), enumerable: false });
pads.start();
setInterval(tick, 1000 / 2);
document.addEventListener('DOMContentLoaded', () => ui.attach());
