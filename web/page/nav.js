// Finds what can be selected and where to go next, only from things a web page
// can't work without: links, buttons, roles, and what is where on the screen.
// Nothing here may depend on a Plex class name, id or text.
const ROVING = /^(menuitem|menuitemcheckbox|menuitemradio|option|tab|radio|treeitem)$/;
const SELECTOR = [
  'a', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary',
  '[contenteditable=""]', '[contenteditable=true]', '[tabindex]',
  ...['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'tab', 'checkbox',
    'radio', 'switch', 'slider', 'treeitem', 'textbox', 'searchbox', 'combobox'].map((r) => `[role=${r}]`),
].join(',');

const isText = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
  (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(el.type)));

// Plex's sign-in form is a page inside the page. Frames from the same site are
// treated as part of it; others can only be reached with the pointer.
const inner = (frame) => { try { return frame.contentDocument; } catch (e) { return null; } };
const frameOf = (el) => { const v = el.ownerDocument.defaultView; return v && v !== window ? v.frameElement : null; };
function documents() {
  const all = [document];
  for (let i = 0; i < all.length && all.length < 6; i += 1) {
    for (const f of all[i].querySelectorAll('iframe')) {
      const d = inner(f);
      if (d && d.body && isShown(f) && f.clientWidth > 60 && f.clientHeight > 40) all.push(d);
    }
  }
  return all;
}
const findAll = (root, selector) => (root === document ? documents().flatMap((d) => [...d.querySelectorAll(selector)]) : [...root.querySelectorAll(selector)]);
function offsetOf(el) {
  let x = 0, y = 0;
  for (let f = frameOf(el); f; f = frameOf(f)) { const r = f.getBoundingClientRect(); x += r.left + f.clientLeft; y += r.top + f.clientTop; }
  return { x, y };
}
function elementAt(x, y) {
  let h = document.elementFromPoint(x, y);
  while (h && h.tagName === 'IFRAME' && inner(h)) {
    const o = offsetOf(h), r = h.getBoundingClientRect();
    const next = inner(h).elementFromPoint(x - o.x - r.left - h.clientLeft, y - o.y - r.top - h.clientTop);
    if (!next) break;
    h = next;
  }
  return h;
}
function activeElement() {
  let a = document.activeElement;
  while (a && a.tagName === 'IFRAME' && inner(a) && inner(a).activeElement) a = inner(a).activeElement;
  return a;
}

const parentOf = (el) => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : frameOf(el));
const area = (r) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
const box = (el) => { const r = el.getBoundingClientRect(), o = offsetOf(el); return { left: r.left + o.x, top: r.top + o.y, right: r.right + o.x, bottom: r.bottom + o.y }; };
const mid = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
// The one with the lowest cost, the first of equals. Undefined for an empty list.
const least = (list, cost) => list.reduce((a, b) => (cost(a) <= cost(b) ? a : b), list[0]);
function clip(r, by, x = true, y = true) {
  if (x) { r.left = Math.max(r.left, by.left); r.right = Math.min(r.right, by.right); }
  if (y) { r.top = Math.max(r.top, by.top); r.bottom = Math.min(r.bottom, by.bottom); }
  return r;
}
const screenRect = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });

function isShown(el) {
  return el.checkVisibility
    ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false })
    : el.offsetParent !== null;
}

function canScroll(el, axis) {
  const s = getComputedStyle(el);
  if (axis === 'x') return el.scrollWidth > el.clientWidth + 4 && /(auto|scroll)/.test(s.overflowX);
  return el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(s.overflowY);
}

function scrollerOf(el, axis) {
  for (let p = el && parentOf(el); p; p = parentOf(p)) {
    if (p === document.body || p === document.documentElement) break;
    if (canScroll(p, axis)) return p;
  }
  return document.scrollingElement;
}

// The part of the page something belongs to: a sidebar, a header, the content.
function regionOf(el) {
  for (let p = parentOf(el); p && p !== document.body; p = parentOf(p)) {
    const s = getComputedStyle(p);
    if (/(fixed|sticky)/.test(s.position) || /(auto|scroll)/.test(s.overflowY)) return p;
  }
  return document.body;
}

// The part of an element that is really on screen. Along `freeAxis` it may lie
// outside a list that `from` is also in, because we can scroll there.
function reachableRect(el, freeAxis, from, cache) {
  const r = box(el);
  let freeX = false, freeY = false;
  for (let p = parentOf(el); p && p !== document.documentElement; p = parentOf(p)) {
    let c = cache.get(p);
    if (!c) {
      const s = getComputedStyle(p);
      const clipX = s.overflowX !== 'visible', clipY = s.overflowY !== 'visible';
      c = { clipX, clipY, rect: clipX || clipY ? box(p) : null,
        sx: clipX && canScroll(p, 'x'), sy: clipY && canScroll(p, 'y'), has: !!from && p.contains(from) };
      cache.set(p, c);
    }
    if (!c.rect || (p === document.body)) continue;
    if (freeAxis === 'x' && c.sx && c.has) freeX = true;
    if (freeAxis === 'y' && c.sy && c.has) freeY = true;
    clip(r, c.rect, c.clipX && !freeX, c.clipY && !freeY);
  }
  const root = document.scrollingElement;
  if (freeAxis === 'x' && root.scrollWidth > innerWidth + 4) freeX = true;
  if (freeAxis === 'y' && root.scrollHeight > innerHeight + 4) freeY = true;
  return clip(r, screenRect(), !freeX, !freeY);
}

// On hover, a card may lay buttons over itself, even one as big as the card.
// Those aren't in the way: they belong to it.
function sameCard(el, over) {
  for (let p = over; p && p !== document.body; p = parentOf(p)) {
    if (p.contains(el)) { const a = area(box(p)), b = area(box(el)); return a > 0.9 * b && a < 2.2 * b; }
  }
  return false;
}

function hits(el, x, y) {
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
  const h = elementAt(x, y);
  return !!h && (h === el || el.contains(h) || (el.labels && [...el.labels].some((l) => l.contains(h))) || sameCard(el, h));
}

// Is any part of it on top, or is it completely covered by something else?
function isUncovered(el, r) {
  const w = r.right - r.left, h = r.bottom - r.top;
  let tested = false;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.15], [0.15, 0.5], [0.85, 0.85], [0.15, 0.15]]) {
    const got = hits(el, r.left + w * fx, r.top + h * fy);
    if (got) return true;
    if (got === false) tested = true;
  }
  return !tested; // entirely off screen: nothing to say against it
}

function collect(opt) {
  const { root = document, freeAxis = null, from = null, all = false } = opt || {};
  const cache = new Map();
  const out = [];
  const add = (el) => {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[inert]')) return;
    if (!isShown(el)) return;
    const full = box(el);
    if (full.right - full.left < 6 || full.bottom - full.top < 6) return;
    const r = reachableRect(el, freeAxis, from, cache);
    const w = r.right - r.left, h = r.bottom - r.top;
    // At least a sliver has to be reachable, not just an edge.
    if (w < Math.min(12, full.right - full.left) || h < Math.min(8, full.bottom - full.top)) return;
    if (!isUncovered(el, r)) return;
    out.push({ el, rect: full });
  };
  for (const el of findAll(root, SELECTOR)) {
    const role = el.getAttribute('role') || '';
    const ti = el.getAttribute('tabindex');
    // The page itself says "not in the tab order": duplicates and extras.
    if (ti === '-1' && !all && !ROVING.test(role) && !isText(el)) continue;
    // Bare <a> without a link, or a focusable box: only if it looks clickable.
    const bare = (el.tagName === 'A' && !el.hasAttribute('href') && !role) || (!role && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName) && !el.isContentEditable);
    if (bare && getComputedStyle(el).cursor !== 'pointer') continue;
    add(el);
  }
  if (out.length < 2 && !opt?.noGuess) {
    // Nothing we recognise: take whatever shows the "clickable" pointer.
    for (const el of findAll(root, 'div,span,li,img,label')) {
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      const p = parentOf(el);
      if (p && getComputedStyle(p).cursor === 'pointer') continue;
      if (!out.some((c) => c.el === el)) add(el);
    }
  }
  // A control inside another one (an icon in a card) is an extra of that card.
  // The other way round for a text field in a decorated box: the field counts.
  const found = new Set(out.map((c) => c.el)), extra = new Set();
  for (const el of found) {
    const text = isText(el);
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (!found.has(p)) continue;
      if (!text) { if (!isText(p)) extra.add(el); } else if (!p.matches('a,button')) extra.add(p);
    }
  }
  return out.filter((c) => !extra.has(c.el));
}

const overlap = (a1, a2, b1, b2) => Math.min(a2, b2) - Math.max(a1, b1);

function pickNext(from, list, dir) {
  const horizontal = dir === 'left' || dir === 'right';
  const forward = dir === 'right' || dir === 'down';
  const [n, f, pn, pf] = horizontal ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
  const F = from.rect, fm = mid(F);
  const home = from.el && regionOf(from.el);
  let best = null;
  for (const c of list) {
    if (c.el === from.el) continue;
    const R = c.rect, rm = mid(R);
    const ahead = forward ? R[n] - F[f] : F[n] - R[f];
    const centre = (horizontal ? rm.x - fm.x : rm.y - fm.y) * (forward ? 1 : -1);
    if (centre <= 1) continue;
    // Has to lie ahead; a little overlap is fine, being mostly beside is not.
    if (ahead < -0.5 * Math.min(R[f] - R[n], F[f] - F[n])) continue;
    const shared = overlap(F[pn], F[pf], R[pn], R[pf]);
    const inBeam = shared > Math.min(8, 0.2 * Math.min(F[pf] - F[pn], R[pf] - R[pn]));
    const gap = Math.max(0, -shared);
    const drift = Math.abs(horizontal ? rm.y - fm.y : rm.x - fm.x);
    let score = Math.max(0, ahead);
    if (horizontal) {
      if (!inBeam && gap > innerHeight * 0.35) continue;
      score += inBeam ? drift * 0.3 : 5000 + gap * 3;
    } else {
      // Between posters, the column matters most. Between small controls, as in
      // settings, the nearest line does.
      const small = area(F) < 15000;
      score += inBeam ? drift * 0.12 : gap * (small ? 0.12 : 0.35) + (small ? 8 : 40);
      // From a poster, go to the next poster: skip the small arrows and heading
      // links between rows. A heading right above can still be reached by up.
      const extra = area(F) > 15000 && area(R) < 9000 && R.bottom - R.top < 36;
      if (extra && !(dir === 'up' && inBeam && c.el.tagName === 'A')) score += 220;
    }
    // Rather stay in the same part of the page. Looking that up is slow, so only
    // for one that could still win.
    if (best && score >= best.score) continue;
    if (!horizontal && !inBeam && home && regionOf(c.el) !== home) score += 1200;
    if (!best || score < best.score) best = { ...c, score, inBeam };
  }
  return best;
}

// Where to start on a page we haven't been on: the main call to action if
// there is one, otherwise the first thing of some size in the content area.
function pickFirst(list) {
  if (!list.length) return null;
  const colourful = (el) => {
    const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (!m || (m[3] !== undefined && +m[3] < 0.6)) return false;
    const [r, g, b] = m.map(Number);
    return Math.max(r, g, b) - Math.min(r, g, b) > 90;
  };
  const inView = list.filter((c) => c.rect.top >= 0 && c.rect.bottom <= innerHeight + 200);
  const content = inView.filter((c) => c.rect.top > innerHeight * 0.075 && c.rect.left > innerWidth * 0.12);
  const main = content.find((c) => c.el.tagName === 'BUTTON' && c.rect.right - c.rect.left > 60 && colourful(c.el));
  if (main) return main;
  const big = content.filter((c) => area(c.rect) > 9000);
  const pool = big.length ? big : content.length ? content : inView.length ? inView : list;
  return least(pool, (c) => c.rect.top * 2 + c.rect.left);
}

// A row of links or buttons near the top with one that looks different: tabs.
function findTabs(list) {
  const real = list.filter((c) => c.el.getAttribute('role') === 'tab');
  const rows = new Map();
  for (const c of real.length > 1 ? real : list) {
    if (real.length < 2 && (c.rect.top > innerHeight * 0.35 || c.el.tagName === 'INPUT' || !c.el.textContent.trim())) continue;
    const key = `${Math.round(c.rect.top / 6)}:${Math.round((c.rect.bottom - c.rect.top) / 6)}:${c.el.tagName}`;
    (rows.get(key) || rows.set(key, []).get(key)).push(c);
  }
  const looks = (el) => { const s = getComputedStyle(el); return s.color + s.fontWeight; };
  let found = null;
  for (const row of rows.values()) {
    if (row.length < 2) continue;
    row.sort((a, b) => a.rect.left - b.rect.left);
    let at = row.findIndex((c) => c.el.getAttribute('aria-selected') === 'true' || (c.el.getAttribute('aria-current') || 'false') !== 'false');
    if (at < 0 && row.length > 2) {
      const counts = {};
      row.forEach((c) => { counts[looks(c.el)] = (counts[looks(c.el)] || 0) + 1; });
      const odd = row.filter((c) => counts[looks(c.el)] === 1);
      if (odd.length === 1 && Object.keys(counts).length === 2) at = row.indexOf(odd[0]);
    }
    if (at >= 0 && (!found || row.length > found.row.length)) found = { row, at };
  }
  return found;
}

// Everything that is open on top of the page: menus and dialogs.
function openLayers(ignored) {
  const marked = [...document.querySelectorAll('[aria-modal=true],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],dialog[open]')]
    .filter((el) => !ignored.has(el) && isShown(el) && area(box(el)) > 400);
  // Menus whose items have a role although the menu itself has none.
  for (const item of document.querySelectorAll('[role^=menuitem]')) {
    let p = parentOf(item);
    while (p && p.parentElement !== document.body && getComputedStyle(p).position === 'static') p = parentOf(p);
    if (p && !ignored.has(p) && !marked.includes(p) && isShown(item)) marked.push(p);
  }
  const usable = marked.filter((m) => collect({ root: m, noGuess: true, all: true }).length);
  // Anything drawn outside the app's main container.
  const kids = [...document.body.children].filter((k) => !/^(SCRIPT|STYLE|LINK|IFRAME)$/.test(k.tagName));
  if (kids.length > 1) {
    const app = kids.reduce((a, b) => (a.getElementsByTagName('*').length >= b.getElementsByTagName('*').length ? a : b));
    for (const k of kids) {
      if (k === app || ignored.has(k)) continue;
      const items = collect({ root: k, noGuess: true });
      if (!items.length) continue;
      // A small notice in a corner shouldn't hold the controller captive.
      const u = items.reduce((r, c) => ({ left: Math.min(r.left, c.rect.left), top: Math.min(r.top, c.rect.top), right: Math.max(r.right, c.rect.right), bottom: Math.max(r.bottom, c.rect.bottom) }), { left: 1e9, top: 1e9, right: 0, bottom: 0 });
      const covers = [...k.querySelectorAll('*')].slice(0, 40).some((e) => area(box(e)) > innerWidth * innerHeight * 0.5 && isShown(e));
      if (covers || (items.length > 2 && area(u) > 8000)) usable.push(k);
    }
  }
  return usable;
}
// The innermost, last drawn one is the one in front.
const topLayer = (ignored, layers = openLayers(ignored)) => layers.reduce((a, b) => (!a || a.contains(b) || a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? b : a), null);
const isMenu = (el) => el.matches('[role=menu]') || !!el.querySelector('[role^=menuitem]');
