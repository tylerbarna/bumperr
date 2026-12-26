// Turns button presses and remote commands into actions on the page.
// Input goes out as real mouse and key events, sent by the app around us.
const native = window.ipc && window.ipc.postMessage.bind(window.ipc);
const post = (m) => { try { native(JSON.stringify(m)); } catch (e) { /* closing */ } };
const mouse = (k, p, more) => post({ t: 'mouse', k, x: p.x * scale, y: p.y * scale, ...more });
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
// Plex's page gives the browser's name as the name of the device. This one is
// called Bumperr, so whoever runs the server can tell it apart. Only the name
// changes, and only where Plex sends it already.
try {
  const NAME = 'X-Plex-Device-Name';
  const rename = (url) => (String(url).includes(`${NAME}=`) ? String(url).replace(/([?&]X-Plex-Device-Name=)[^&#]*/g, '$1Bumperr') : url);
  const { open, setRequestHeader } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, url, ...more) { return open.call(this, method, rename(url), ...more); };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    return setRequestHeader.call(this, name, String(name).toLowerCase() === NAME.toLowerCase() ? 'Bumperr' : value);
  };
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...src, set(url) { src.set.call(this, rename(url)); } });
} catch (e) { /* then it keeps the browser's name */ }
// False if Plex hasn't registered a function for it.
function askPlayer(action, more) {
  const h = mediaHandlers[action];
  if (h) h({ action, ...more });
  return !!h;
}

const cfg = Object.assign({ swapAB: false, hover: true, vibrate: false, buttons: {} }, window.__BUMPERR_CONFIG__ || {});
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
const keyDescribe = { Escape: 27, Enter: 13, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32, x: 88, '/': 191, '[': 219, ']': 221 };

// One at a time: another move in between would be taken for display scaling.
let turn = Promise.resolve(), aiming = false, hoverAt = null;
function moveTo(x, y) {
  const mine = turn.then(async () => { aiming = true; try { return await aimAt(x, y); } finally { aiming = false; } });
  turn = mine.catch(() => {});
  return mine;
}
// For what only shows something under the mouse. Just the latest one counts.
function hoverOver(p) {
  const waiting = !!hoverAt;
  hoverAt = p;
  if (!waiting) turn.then(() => { const q = hoverAt; hoverAt = null; return moveTo(q.x, q.y); });
}
async function aimAt(x, y) {
  watchMouse();
  const aim = (off) => mouse('move', { x: x + off, y });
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
    if (odd && Math.abs(ratio / odd - 1) < 0.02) { scale = clamp(scale * ratio, 0.2, 5); odd = 0; } else odd = ratio;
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
  trusted = await moveTo(x, y);
  if (trusted) { mouse('click', { x, y }); return; }
  const target = el || elementAt(x, y);
  if (target) { if (isText(target)) target.focus(); target.click(); }
}

// For the problem report in the app's menu. Never anything from the page itself.
const problem = (s) => post({ t: 'problem', s });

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
  problem(`${name} did not work`);
  return false;
}

// ---- Player -----------------------------------------------------------------
function bigVideo() {
  const screen = screenRect();
  return [...document.querySelectorAll('video')].find((v) => v.readyState > 0 && area(clip(box(v), screen)) > area(screen) * 0.55 && isShown(v)) || null;
}
const media = (video = bigVideo()) => video || [...document.querySelectorAll('video,audio')].find((m) => !m.paused) || document.querySelector('video,audio');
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
    () => askPlayer(was ? 'play' : 'pause'),
    () => { neutral(); sendKey(' '); },
    () => { if (was) m.play(); else m.pause(); },
  ], () => m.paused !== was, 300);
}
// Another program covers the picture. Never starts anything, and leaves music alone.
async function pauseVideo() {
  const big = bigVideo(), v = [...document.querySelectorAll('video')].find((e) => !e.paused && !e.ended && (e === big || e.videoWidth));
  if (v) await attempt('pause', [() => askPlayer('pause'), () => v.pause()], () => v.paused, 300);
}
async function seek(sign, big) {
  const m = media();
  if (!m || (big && !bigVideo())) return;
  if (big) { neutral(); sendKey(sign > 0 ? ']' : '['); return; }
  const t = m.currentTime;
  await attempt('seek', [
    () => { if (!bigVideo()) return false; neutral(); sendKey(sign > 0 ? 'ArrowRight' : 'ArrowLeft'); return true; },
    () => askPlayer(sign > 0 ? 'seekforward' : 'seekbackward'),
    () => { m.currentTime = clamp(m.currentTime + (sign > 0 ? 30 : -10), 0, m.duration || 1e9); },
  ], () => (sign > 0 ? m.currentTime > t + 4 : m.currentTime < t - 1 || m.currentTime < 1) || m.seeking || !m.isConnected, 700);
}
let jumps = 0, jumpedAt = -1e9;
async function jump(m, to) {
  const mine = (jumps += 1);
  await attempt('seekto', [() => askPlayer('seekto', { seekTime: to }), () => { m.currentTime = to; }],
    () => m.seeking || !m.isConnected || Math.abs(m.currentTime - to) < 4, 500);
  // Should the picture never arrive, use Plex's own bar, as a person would.
  setTimeout(async () => {
    const waiting = () => mine === jumps && !scrub && !paused && m === bigVideo() && m.seeking;
    if (!waiting()) return;
    await wakeControls();
    const bar = plexBar(m);
    if (bar && waiting()) await clickAt(clamp(bar.left + (bar.right - bar.left) * to / m.duration, bar.left + 1, bar.right - 2), mid(bar).y);
  }, 4000);
}
// Left and right in the player only choose a place; the film goes on. A jumps
// there, or a moment without a press. B cancels.
let scrub = null; // { m, to, steps, timer, moved, picture }
function scrubBy(sign, repeat, onlyOpen) {
  const m = scrub ? scrub.m : bigVideo();
  if (!scrub) { scrub = { m, to: m.currentTime, steps: 0, timer: 0 }; showPictures(scrub); }
  scrub.steps = repeat ? scrub.steps + 1 : 0;
  if (!onlyOpen) scrub.to = clamp(scrub.to + sign * (scrub.steps < 10 ? 10 : scrub.steps < 25 ? 30 : 60), 0, m.duration - 1);
  ui.ring(null);
  drawScrub();
  clearTimeout(scrub.timer);
  scrub.moved = scrub.moved || !onlyOpen;
  scrub.timer = setTimeout(() => { jumpedAt = performance.now(); endScrub(true); }, 2500);
}
const drawScrub = () => ui.scrub({ at: scrub.m.currentTime, to: scrub.to, of: scrub.m.duration, picture: scrub.picture });
// Plex shows a small picture when the mouse is over its own bar, if the server
// has made them. So the mouse goes there, and the picture is shown larger.
async function showPictures(mine) {
  let at = -1, asked = null;
  while (scrub === mine) {
    const bar = plexBar(mine.m);
    if (!bar) await wakeControls();
    else {
      const x = clamp(bar.left + (bar.right - bar.left) * mine.to / mine.m.duration, bar.left + 1, bar.right - 2);
      // Without a picture yet, keep moving: the first move may only wake the bar.
      if (Math.abs(x - at) >= 1 || !asked) { at = x; wiggle = 1 - wiggle; await moveTo(x, mid(bar).y - wiggle); }
      const picture = pictureOver(bar, x);
      if (picture && picture !== asked) {
        asked = picture;
        // Only one that really loads. Without it, there are just the times and the bar.
        const show = (p) => { if (scrub === mine && asked === picture) { mine.picture = p; drawScrub(); } };
        const image = new Image();
        image.onload = () => show(image); image.onerror = () => show(null); image.src = picture;
      }
    }
    await sleep(120);
  }
  if (at >= 0 && !scrub) hoverOver({ x: innerWidth / 2, y: innerHeight / 2 });
}
function plexBar(m) {
  const wide = (el) => { for (let i = 0; el && i < 5; i += 1, el = parentOf(el)) { // Plex moves the track of the handle aside, by as much as the whole screen.
    const r = box(el); if (r.right - r.left > innerWidth * 0.5 && r.left > -2 && r.right < innerWidth + 2) return r; } return null; };
  const el = findAll(document, '[role=slider],input[type=range]').find((e) => isSeekBar(e, m));
  return el ? wide(el) : null;
}
// The mouse can't touch it, it ends where the bar begins, and it is above the mouse.
function pictureOver(bar, x) {
  for (const el of findAll(document, 'img,[style*="background-image"]')) {
    const r = box(el), w = r.right - r.left, s = getComputedStyle(el);
    if (w < 60 || w > innerWidth * 0.4 || r.bottom > mid(bar).y + 2 || r.bottom < bar.top - 60 || s.pointerEvents !== 'none') continue;
    if (x < r.left - 2 || x > r.right + 2) continue;
    const url = el.currentSrc || el.src || (s.backgroundImage.match(/^url\("(.*)"\)$/) || [])[1];
    if (url) return url;
  }
  return null;
}
function endScrub(go) {
  if (!scrub) return;
  const { m, to, moved, timer } = scrub;
  clearTimeout(timer);
  scrub = null;
  ui.scrub(null);
  controlsUntil = 0;
  setFocus(null);
  if (go && moved && m === bigVideo()) once('seek', () => jump(m, to));
}
// Plex's own bar, when it is selected. Its length is the film's.
const isSeekBar = (el, m) => { const max = +(el.getAttribute('aria-valuemax') || el.max); return max > 0 && [1, 1000].some((k) => Math.abs(max / k - m.duration) < 2); };
function skip(sign) {
  if (askPlayer(sign > 0 ? 'nexttrack' : 'previoustrack')) return;
  neutral();
  sendKey(sign > 0 ? 'ArrowRight' : 'ArrowLeft', 8);
}
function mute() {
  const m = media();
  if (!m) return;
  m.muted = !m.muted;
  ui.toast(m.muted ? 'Muted' : 'Sound on', 900);
}
async function volume(sign) {
  const m = media();
  if (!m) return;
  const v = m.volume;
  await attempt('volume', [
    () => { if (!bigVideo()) return false; neutral(); sendKey(sign > 0 ? 'ArrowUp' : 'ArrowDown'); return true; },
    () => { m.volume = clamp(m.volume + sign * 0.08, 0, 1); },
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
    () => askPlayer('stop'),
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
  const layers = openLayers(ignoredLayers);
  let layer = topLayer(ignoredLayers, layers), beside = [];
  // Hovering an item can open a second menu next to its own. Then both can be
  // used, and the one with the ring counts.
  if (layer && focus && isMenu(layer)) {
    const top = layer, menus = layers.filter((l) => l === top || (isMenu(l) && !l.contains(top) && !top.contains(l)));
    layer = menus.find((l) => l.contains(focus.el) && alive(focus)) || top;
    beside = menus.filter((l) => !l.contains(layer) && !layer.contains(l));
  }
  const player = !layer && !!bigVideo();
  return { layer, beside, list: collect({ root: layer || document, freeAxis, from: focus && focus.el, all: !!layer || player }) };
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
  if (p) hoverOver(p);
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

const nearest = (list, p) => least(list, (c) => distance(mid(c.rect), p));
// Lists reuse and replace their elements while scrolling. Find the same item
// again by its link or label, or else whatever is in the same spot.
function recover() {
  if (alive(focus)) return true;
  if (!focus) return false;
  const { list } = items();
  let c = list.find((i) => keyOf(i.el) === focus.key && focus.key !== '|');
  if (!c) {
    c = nearest(list, mid(focus.rect));
    if (c && distance(mid(c.rect), mid(focus.rect)) > innerWidth * 0.3) c = null;
  }
  setFocus(c, { still: true });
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
// The middle of the bottom bar is where every player puts play and pause.
const playerFirst = (list) => least(list, (c) => { const m = mid(c.rect); return Math.abs(m.x - innerWidth / 2) + Math.abs(m.y - innerHeight) * 1.5; });

// Between menus that are open side by side. Leaving the second one leads back to
// the item that opened it.
const openers = new WeakMap(); // second menu -> that item
function enterMenu(menu, dir) {
  const list = collect({ root: menu, all: true }), here = focus.el;
  const next = dir ? pickNext({ el: here, rect: box(here) }, list, dir) : list[0];
  if (next) { openers.set(menu, here); setFocus(next); }
  return !!next;
}
function leaveMenu({ layer, beside }) {
  const el = layer && openers.get(layer);
  if (!el || !isShown(el) || !beside.some((m) => m.contains(el))) return false;
  setFocus({ el });
  return true;
}
function changeMenu(dir, open) {
  const el = openers.get(open.layer);
  if (el && isShown(el) && (dir === 'left') === (mid(box(el)).x < mid(box(focus.el)).x)) return leaveMenu(open);
  return open.beside.some((m) => enterMenu(m, dir));
}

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
    const [at, size, length] = axis === 'x' ? ['scrollLeft', 'clientWidth', 'scrollWidth'] : ['scrollTop', 'clientHeight', 'scrollHeight'];
    for (let round = 0; round < 3; round += 1) {
      if (!alive(focus) && !recover()) return;
      const open = items(axis), { layer, list } = open;
      if (layer && !layer.contains(focus.el)) { startFocus(); return; }
      const here = focus.el;
      const undo = cameFrom && cameFrom.to === here && cameFrom.dir === OPPOSITE[dir] && cameFrom.el.isConnected && regionOf(cameFrom.el) !== regionOf(here) && list.find((c) => c.el === cameFrom.el);
      const next = undo ? { ...undo, inBeam: true } : pickNext({ el: here, rect: box(here) }, list, dir);
      if (!next && axis === 'x' && open.beside.length && changeMenu(dir, open)) return;
      const go = () => { cameFrom = { el: here, to: next.el, dir }; setFocus(next, { repeat }); };
      if (undo) { go(); return; }
      const s = scrollerOf(here, axis);
      const room = s && (sign > 0 ? s[at] + s[size] < s[length] - 4 : s[at] > 4);
      const leaving = next && s && !s.contains(next.el);
      if (next && !(room && (leaving || !next.inBeam && axis === 'x'))) { go(); return; }
      if (!room) {
        if (next && (axis === 'y' || next.inBeam || !canScroll(s, 'x'))) go();
        else if (cfg.vibrate && !repeat) pads.buzz();
        return;
      }
      // More of the list exists but isn't built yet: bring it in and look again.
      s.scrollBy({ [axis === 'x' ? 'left' : 'top']: s[size] * 0.6 * sign, behavior: 'instant' });
      await sleep(140);
    }
  } finally { moving = false; }
}

function scrollPage(sign, amount) {
  const s = (alive(focus) && scrollerOf(focus.el, 'y')) || least([...document.querySelectorAll('div,main')].filter((e) => canScroll(e, 'y')), (e) => -area(box(e))) || document.scrollingElement;
  s.scrollBy({ top: sign * s.clientHeight * amount, behavior: 'smooth' });
  if (!focus) return;
  const was = mid(focus.rect);
  setTimeout(() => {
    if (!focus) return;
    const r = box(focus.el);
    if (alive(focus) && r.top > 0 && r.bottom < innerHeight) return;
    const c = nearest(items().list.filter((i) => s.contains(i.el)), was);
    if (c) setFocus(c);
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
    const { layer, beside } = items();
    // A second menu, unless this is the second one already.
    if (beside.length && !openers.has(layer) && enterMenu(beside.at(-1))) return;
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
  const open = items(), { layer } = open;
  if (leaveMenu(open)) return;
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
    const r = box(el);
    const off = (b) => distance(mid(box(b)), mid(r));
    const near = least(extras.filter((b) => b !== menuButton), off);
    if (near && off(near) < Math.min(r.right - r.left, r.bottom - r.top) * 0.25) target = near;
  }
  if (target) {
    visited.set(location.href, { key: focus.key });
    lastPressed = target;
    const m = mid(box(target));
    await clickAt(m.x, m.y, target);
    afterClick();
  } else if (kind === 'play') await select();
  else if (p) { mouse('context', p); afterClick(); }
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
    if (alive(focus)) pointer = mid(box(focus.el));
    ui.ring(null); ui.pointer(pointer);
    ui.toast('Pointer: left stick moves, A clicks, right stick scrolls. Press the right stick again to leave.');
  } else { ui.pointer(null); setFocus(null); }
}
const inside = (p) => ({ x: clamp(p.x, 1, innerWidth - 2), y: clamp(p.y, 1, innerHeight - 2) });
function movePointer(dx, dy) {
  pointer = inside({ x: pointer.x + dx, y: pointer.y + dy });
  ui.pointer(pointer);
  const t = performance.now();
  if (t - pointerSent > 30 && !aiming) { pointerSent = t; mouse('move', pointer); }
}
function wheel(dx, dy) {
  const p = pointerMode ? pointer : alive(focus) ? mid(box(focus.el)) : { x: innerWidth * 0.55, y: innerHeight * 0.6 };
  mouse('wheel', inside(p), { dx, dy });
}

// ---- Commands ---------------------------------------------------------------
let byPad = false;
const busy = new Set();
async function once(name, fn) {
  if (busy.has(name)) return;
  busy.add(name);
  try { await fn(); } catch (e) { problem(`${name}: ${e.name} ${e.message}`.slice(0, 80)); } finally { busy.delete(name); }
}

// Each with the name under which only one runs at a time.
const MEDIA = {
  playpause: ['play', playPause], fwd: ['seek', () => seek(1)], rew: ['seek', () => seek(-1)], next: ['skip', () => skip(1)], prev: ['skip', () => skip(-1)],
  stop: ['back', () => bigVideo() && leavePlayer()], volup: ['vol', () => volume(1)], voldown: ['vol', () => volume(-1)], mute: ['vol', mute],
};
const IN_PLAYER = {
  a: MEDIA.playpause, x: MEDIA.playpause, b: ['back', back], left: MEDIA.rew, right: MEDIA.fwd, lb: MEDIA.prev, rb: MEDIA.next,
  lt: ['seek', () => seek(-1, true)], rt: ['seek', () => seek(1, true)], up: ['wake', showControls], down: ['wake', showControls], y: ['tracks', tracks],
};
const IN_LISTS = {
  a: ['ok', select], b: ['back', back], x: ['ok', () => itemAction('play')], y: ['ok', () => itemAction('menu')], view: ['search', search],
  lb: ['tab', () => switchTab(-1)], rb: ['tab', () => switchTab(1)], lt: ['scroll', () => scrollPage(-1, 0.8)], rt: ['scroll', () => scrollPage(1, 0.8)],
};
// Phone commands that are the same as a button.
const AS_BUTTON = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'a', back: 'b', info: 'y', playitem: 'x', search: 'view', tabprev: 'lb', tabnext: 'rb', home: 'l3', pointer: 'r3' };

function press(name, repeat, byStick) {
  lastUsed = performance.now();
  clicks += 1;
  hideMouse(true);
  if (scrub) {
    if (name === 'left' || name === 'right') { scrubBy(name === 'left' ? -1 : 1, repeat); return; }
    endScrub(name === 'a' || name === 'x');
    if (/^[axb]$/.test(name)) return;
  }
  if (trackStep !== null && (name === 'lb' || name === 'rb')) { trackStep = name === 'lb' ? -1 : 1; return; }
  if (ui.list.isOpen) { ui.list.button(name); return; }
  if (ui.keyboard.isOpen) { ui.keyboard.button(name); return; }
  const dir = name in OPPOSITE;
  if (name === 'menu') { post({ t: 'menu' }); return; }
  if (name === 'r3') { setPointerMode(!pointerMode); return; }
  if (name === 'l3') { goHome(); return; }
  if (name === 'view') { once(...IN_LISTS.view); return; }
  if (sliding && (name === 'left' || name === 'right')) { sendKey(name === 'left' ? 'ArrowLeft' : 'ArrowRight'); return; }
  if (sliding && (dir || name === 'a')) { sliding.blur(); sliding = null; if (name === 'a') return; }
  if (pointerMode) {
    if (name === 'a') { once('ok', async () => { await clickAt(pointer.x, pointer.y); await sleep(80); if (field()) openKeyboard(); }); return; }
    if (dir) { setPointerMode(false); } else if (name === 'b') { once(...IN_LISTS.b); return; }
  }
  if (bigVideo() && !topLayer(ignoredLayers)) { playerPress(name, repeat, dir, byStick); return; }
  if (dir) move(name, repeat);
  else if (IN_LISTS[name]) once(...IN_LISTS[name]);
}

function playerPress(name, repeat, dir, byStick) {
  // Meant to cancel a jump, but just too late: that shouldn't leave the film.
  if (name === 'b' && performance.now() - jumpedAt < 1000) return;
  const inControls = controlling() && focus, m = bigVideo();
  // Not for live television, which has no length.
  if ((name === 'left' || name === 'right') && Number.isFinite(m.duration) && (!inControls || isSeekBar(focus.el, m))) {
    // The stick is easily touched: the first push only shows the bar.
    scrubBy(name === 'left' ? -1 : 1, repeat, byStick && !repeat);
    return;
  }
  // "Skip intro", "Next episode": a button offered while the bar is hidden.
  const offer = !inControls && name === 'a' && offered();
  if (offer) { setFocus(offer, { still: true }); once('ok', async () => { await select(); setFocus(null); }); return; }
  if (inControls) controlsUntil = performance.now() + 9000;
  if (inControls && dir) move(name, repeat);
  else if (inControls && name === 'a') once(...IN_LISTS.a);
  else if (IN_PLAYER[name] && !(repeat && /^[lr]t$/.test(name))) once(...IN_PLAYER[name]);
}
async function showControls() {
  await wakeControls();
  const buttons = () => items().list.filter((c) => c.el.matches('button,[role=button]'));
  if (!await until(() => buttons().length > 1, 800)) return;
  await steady(buttons()[0]?.el || document.body);
  controlsUntil = performance.now() + 9000;
  setFocus(null);
  startFocus();
}
// Subtitles, sound and quality: opens Plex's own choices, subtitles first.
let trackStep = null; // while they are open: how many to go on to, by LB and RB
async function tracks() {
  let before = [];
  const settings = () => playerButton((l) => { before = l.map((c) => c.el); return named(l, /setting/i, /^$/); });
  const isOpen = (el) => (el.tagName === 'SELECT' ? ui.list.isOpen : !!topLayer(ignoredLayers));
  const choices = () => collect({ noGuess: true, all: true }).map((c) => c.el).filter((el) => el.matches('select,[aria-haspopup]:not([aria-haspopup=false])') && !before.includes(el));
  if (!await settings() || !await until(() => choices().length, 900)) { await showControls(); return; }
  // The last one if the name says nothing: that is where Plex has the subtitles.
  const about = (el) => [el, ...el.querySelectorAll('[data-testid]')].map((e) => `${e.dataset.testid} ${e.id}`).join() + [...(el.labels || [])].map((l) => l.textContent);
  let at = choices().findIndex((el) => /subtitle|caption/i.test(about(el)));
  let el, was;
  do {
    const all = choices();
    if (!all.length) break;
    at = ((at < 0 ? all.length - 1 : at) + (trackStep || 0) + all.length) % all.length;
    el = all[at]; was = shownChoice(el); trackStep = 0;
    if (el.tagName === 'SELECT') openSelect(el);
    else { const m = mid(box(el)); lastPressed = el; await clickAt(m.x, m.y, el); }
    if (!await until(() => isOpen(el), 700)) break;
    if (el.tagName !== 'SELECT') { setFocus(null); startFocus(); }
    if (all.length > 1) ui.toast('LB and RB: subtitles, sound and quality');
    await until(() => trackStep || !isOpen(el), 60000);
    if (trackStep && isOpen(el)) { if (ui.list.isOpen) ui.list.button('b'); else sendKey('Escape'); await until(() => !isOpen(el), 500); }
  } while (trackStep);
  trackStep = null;
  // For other subtitles Plex may load the video again, with no picture for a moment.
  if (!await until(bigVideo, 6000)) return;
  await sleep(150);
  if (el?.isConnected && shownChoice(el) !== was) ui.toast(shownChoice(el));
  if (choices().length) await settings();
  controlsUntil = 0;
  setFocus(null);
}
const shownChoice = (el) => (el.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent : el.textContent).trim();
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
  if (m.c === 'away') { endScrub(false); once('away', pauseVideo); return; }
  byPad = m.from === 'menu';
  if (m.c === 'config') { for (const k in cfg) if (typeof m[k] === typeof cfg[k]) cfg[k] = m[k]; return; }
  if (m.c === 'pause') { endScrub(false); paused = !!m.on; pads.reset(); if (!paused) { byPad = true; if (focus) { ringWanted = true; follow(); } } else ui.ring(null); return; }
  if (Object.hasOwn(AS_BUTTON, m.c)) { press(AS_BUTTON[m.c], !!m.r); return; }
  lastUsed = performance.now();
  if (Object.hasOwn(MEDIA, m.c)) { once(...MEDIA[m.c]); return; }
  switch (m.c) {
    case 'seekto': { const v = media(); if (v && Number.isFinite(m.to) && v.duration) once('seek', () => jump(v, clamp(m.to, 0, v.duration - 1))); break; }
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

// Plex's sign-in form is a page inside the page. When a frame that has the focus
// is removed, the browser gives the focus to nobody, and the controller would do
// nothing until a click. Only then is it taken back, never from another program.
let frameInUse = null;
function hasFocus() {
  if (!document.hasFocus() && frameInUse && !frameInUse.isConnected) window.focus();
  if (!document.hasFocus()) return false;
  frameInUse = document.activeElement?.tagName === 'IFRAME' ? document.activeElement : null;
  return true;
}
const pads = createPads({
  enabled: () => !paused && hasFocus(),
  swapAB: () => cfg.swapAB,
  stickIsPointer: () => pointerMode && !ui.keyboard.isOpen && !ui.list.isOpen,
  firmStick: () => !!bigVideo() && !controlling(),
  onDown(name, repeat, byStick) {
    byPad = true;
    // The user's own choice of buttons. The keyboard and lists keep theirs.
    const to = ui.list.isOpen || ui.keyboard.isOpen ? name : cfg.buttons[name] || name;
    if (to === 'none' || (repeat && !(to in OPPOSITE) && !/^([lr]t|vol.+)$/.test(to))) return;
    if (Object.hasOwn(MEDIA, to)) command({ c: to, from: 'menu' }); else press(to, repeat, byStick);
  },
  onHold(name) { if (name === 'b') goHome(); },
  onAxes(a) {
    if (pointerMode && (a.lx || a.ly)) { lastUsed = performance.now(); movePointer(a.lx * 17, a.ly * 17); }
    if (a.rx || a.ry) wheel(a.rx * 38, a.ry * 38);
  },
});

let lastState = '', noField = 0;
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
    if (p) { wiggle = 1 - wiggle; hoverOver({ x: p.x + wiggle, y: p.y }); }
  } else if (video && focus && !topLayer(ignoredLayers)) setFocus(null);
  else if (!video && focus && !alive(focus)) recover();
  const m = media(video);
  const meta = navigator.mediaSession && navigator.mediaSession.metadata;
  const f = field();
  // The field is gone, such as after signing in: so is the reason for the keyboard.
  noField = f || !ui.keyboard.isOpen ? 0 : noField + 1;
  if (noField > 1) ui.keyboard.close();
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
