'use strict';
// The phone remote. Plain web page, no account, nothing goes anywhere but to the handheld.
const $ = (id) => document.getElementById(id);
const b64 = { to: (u) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  from: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) };
const text = new TextEncoder(), untext = new TextDecoder();

// The key arrives after the # of the pairing link and stays there on purpose:
// an iPhone gives a page on the home screen its own empty storage, and only the
// address comes along.
const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };
const secret = () => {
  const raw = /^#[\w-]{8,24}\.[\w-]{43}$/.test(location.hash) ? location.hash.slice(1) : store.get('pair');
  if (!raw) return null;
  const [id, key] = raw.split('.');
  return { raw, id, key: b64.from(key) };
};

const nonce = (n) => { const u = new Uint8Array(24); new DataView(u.buffer).setUint32(0, n, true); return u; };
const derive = (label, key, s, c) => { const l = text.encode(label), u = new Uint8Array(l.length + 64); u.set(l); u.set(key, l.length); u.set(s, l.length + 32); u.set(c, l.length + 48); return nacl.hash(u).slice(0, 32); };

function status(kind, words) { $('dot').className = kind; $('status').textContent = words; }
function tip(words) { $('tip').hidden = !words; $('tip').textContent = words || ''; }

// One try at one address of the handheld. `ready` is called once both sides have
// proven that they know this phone's key. `over` is called once, with the reason
// if there is a clear one: 'no' (this phone isn't known there) or 'bye'.
// `proven` is called when a connection that was in doubt turns out to work.
function dial(host, pair, { ready, news, over, proven = () => {} }) {
  const sock = new WebSocket(`ws://${host}:${location.port}/ws`);
  const l = { ready: false, heard: 0 };
  let keys = null, sent = 0, got = 0, why = '', timer = 0;
  let asked = 0, answered = 0, needed = 0, due = Infinity;
  const seal = (o) => { const out = nacl.secretbox(text.encode(JSON.stringify(o)), nonce(sent), keys.send); sent += 1; return out; };
  // Not left to the socket: closing one that nobody answers can take minutes.
  l.end = () => { clearTimeout(timer); if (!over) return; const f = over; over = null; l.ready = false; sock.onmessage = null; sock.close(); f(why); };
  l.send = (o) => { if (sock.readyState !== 1) { l.end(); return false; } sock.send(seal(o)); return true; };
  // After a phone slept, a dead connection still looks open, and old messages can
  // still come in. Only an answer to a question asked from now on counts.
  l.doubt = () => { needed = asked + 1; };
  l.sure = () => answered >= needed;
  l.check = (patience = 3000) => {
    if (asked === answered || asked < needed) { asked += 1; if (!l.send({ c: 'alive' })) return; }
    const at = Date.now() + patience;
    if (at < due) { due = at; clearTimeout(timer); timer = setTimeout(l.end, patience); }
  };
  timer = setTimeout(l.end, 4000);
  sock.binaryType = 'arraybuffer';
  sock.onclose = l.end;
  sock.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.no && !l.ready) { why = 'no'; l.end(); return; }
      if (keys || m.v !== 1) return;
      const s = b64.from(m.n), c = nacl.randomBytes(16);
      keys = { send: derive('bumperr1 c2s', pair.key, s, c), read: derive('bumperr1 s2c', pair.key, s, c) };
      const name = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad|Macintosh/.test(navigator.userAgent) ? 'iPad or Mac' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser';
      sock.send(JSON.stringify({ v: 1, id: pair.id, n: b64.to(c), m: b64.to(seal({ name })) }));
      return;
    }
    const plain = keys && nacl.secretbox.open(new Uint8Array(e.data), nonce(got), keys.read);
    if (!plain) { l.end(); return; }
    got += 1;
    l.heard = Date.now();
    const m = JSON.parse(untext.decode(plain));
    if (m.ok) { clearTimeout(timer); l.ready = true; ready(m); } else if (m.bye) { why = 'bye'; l.end(); } else if (m.alive) {
      answered += 1;
      if (answered === asked) { clearTimeout(timer); due = Infinity; }
      if (l.sure()) proven();
    } else news(m);
  };
  return l;
}

// How many buttons to show. Chosen on each phone. It is in the address as well,
// for the same reason as the key.
let level = [store.get('level'), location.search.slice(1)].find((l) => /^[123]$/.test(l)) || '2';
function layout(to) {
  level = to;
  $('app').dataset.level = to;
  for (const b of $('levels').children) b.setAttribute('aria-pressed', b.dataset.to === to);
  if (to !== '3' && !$('touch').hidden) $('mode').click();
  history.replaceState(null, '', `?${to}${location.hash}`);
}
const choosing = (on) => { $('levels').hidden = !on; $('layout').setAttribute('aria-expanded', on); };
$('layout').onclick = () => choosing($('levels').hidden);
for (const b of $('levels').children) b.onclick = () => { store.set('level', b.dataset.to); layout(b.dataset.to); choosing(false); };
layout(level);

// Where the handheld can be found, as it said itself when they last spoke.
let known = {};
try { known = JSON.parse(store.get('at')) || {}; } catch (e) { /* never spoke */ }
const isNumber = (host) => /^[\d.]+$/.test(host);
// Opened at the handheld's number in Tailscale, which works from anywhere.
const anywhere = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(location.hostname);
const saved = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
let link = null, good = '', wait = 500, timer = 0, state = {};
let closed = false, refusals = 0, removed = {};

// Says what is wrong, as far as a phone can tell.
function trouble(no) {
  const offline = !navigator.onLine;
  status('off', no ? 'Not paired any more' : offline ? 'Phone is offline' : 'Not connected');
  tip(no ? 'This phone was removed, or the code was used or too old. Add it again from the menu on the handheld.'
    : offline ? 'This phone has no network. Connect it to the same network as the handheld.'
      : closed ? 'Bumperr was closed, or its phone remote was turned off. This page connects again when it’s back.'
        : refusals > 1 ? 'The handheld is probably on, but Bumperr isn’t open or its phone remote is off.'
          : refusals < 0 ? 'No answer. The handheld is probably asleep or on another network. If it’s on, check that Bumperr is open.'
            : anywhere ? 'Is Bumperr open, and is Tailscale on, here and on the handheld?' : 'Is Bumperr open, and is the phone on the same Wi-Fi?');
}

function connect() {
  clearTimeout(timer);
  const pair = secret();
  if (!pair) { status('off', 'Not paired'); tip('On the handheld, open Menu › Phone remote › Add a phone, and scan the code.'); return; }
  if (link) return;
  // Don't keep asking: after several refusals the handheld makes a phone wait, even with a new code.
  if (removed.raw === pair.raw && Date.now() - removed.at < 65000) { trouble(true); return; }
  const hosts = [...new Set([good || location.hostname, location.hostname, ...(known.id === pair.id ? known.at : [])])];
  let no = false, fast = 0, slow = 0;
  const next = () => {
    const host = hosts.shift(), begun = performance.now();
    let was = false;
    const l = link = dial(host, pair, {
      ready: (m) => {
        was = true; wait = 500; closed = false; refusals = 0; good = host;
        // After pairing we get our own key; the one from the code has expired.
        const raw = m.secret || pair.raw;
        store.set('pair', raw);
        if (location.hash.slice(1) !== raw) history.replaceState(null, '', `${location.search}#${raw}`);
        known = { id: raw.split('.')[0], at: m.at || [] };
        store.set('at', JSON.stringify(known));
        status('on', m.name ? `Connected to ${m.name}` : 'Connected');
        tip(saved ? '' : /iPhone|iPad/.test(navigator.userAgent) ? 'Tip: Share › Add to Home Screen keeps this remote one tap away.' : /Android/.test(navigator.userAgent) ? 'Tip: browser menu › Add to Home screen keeps this remote one tap away.' : '');
        settle();
        sendLate();
      },
      news: show, proven: sendLate,
      over: (why) => {
        if (link !== l) return;
        link = null;
        if (why === 'bye') closed = true;
        if (why === 'no') no = true;
        // How a name fails says nothing: the phone may just not find names.
        else if (!was && isNumber(host)) { if (performance.now() - begun < 700) fast += 1; else slow += 1; }
        // Another handheld may have the old number by now. So a no is final only
        // from the one we spoke to, or if nobody else knows this phone either.
        const more = !was && hosts.length && !(no && host === good);
        if (more && !document.hidden) { next(); return; }
        if (no && !more) { removed = { raw: pair.raw, at: Date.now() }; good = ''; trouble(true); return; }
        // A phone may also give up fast on a device that was silent before, so one slow try outweighs them.
        if (navigator.onLine) { if (slow) refusals = -Infinity; else if (fast) refusals += 1; }
        trouble();
        if (document.hidden) return;
        timer = setTimeout(connect, was && late ? 0 : wait);
        wait = Math.min(8000, wait * 1.7);
      },
    });
  };
  next();
}
// Someone is waiting: now, not when the next try is due.
function hurry() { wait = 500; if (!link) { status('', 'Connecting…'); connect(); } }
// False if it can't be sent right now.
function send(o) {
  if (!link || !link.ready) { hurry(); return false; }
  // While something plays, the handheld reports every second. Otherwise it is asked every 12.
  if (Date.now() - link.heard > (state.playing ? 3000 : 15000)) link.doubt();
  if (link.sure()) return link.send(o);
  link.check(700);
  return false;
}
// For a press, which shouldn't get lost: the latest one waits a moment for the
// connection. It is sent once at most, because a second "pause" would undo the first.
let late = null;
function press(o, done = () => {}) {
  if (send(o)) { late = null; done(); } else late = { o, done, until: Date.now() + 2000 };
}
function sendLate() {
  const l = late;
  late = null;
  if (l && link && Date.now() < l.until && link.send(l.o)) l.done();
}
const check = () => { if (link && link.ready) { link.doubt(); link.check(); } else hurry(); };
setInterval(() => { if (link && link.ready && !document.hidden) link.check(); }, 12000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
for (const n of ['online', 'offline']) addEventListener(n, check);
addEventListener('hashchange', () => { const old = link; link = null; late = null; good = ''; if (old) old.end(); hurry(); });

// A home screen icon keeps the address it was made at. So a page in a normal tab
// moves from the number to the name, which stays the same, if the name works on
// this phone. A page opened from the home screen never moves: an iPhone shows
// other addresses in a window on top.
let stay = saved || anywhere || !isNumber(location.hostname), mover = 0, held = false, touched = -3000;
for (const n of ['pointerdown', 'pointerup', 'pointercancel', 'keydown', 'input']) addEventListener(n, () => { held = n === 'pointerdown'; touched = performance.now(); }, true);
const busy = () => held || !$('levels').hidden || performance.now() - touched < 3000 || document.hidden || !$('touch').hidden || $('text').value || document.activeElement === $('text');
function settle() {
  clearTimeout(mover);
  const pair = secret(), name = known.at.find((a) => a.endsWith('.local'));
  if (stay || !name || !link || !link.ready) return;
  if (busy()) { mover = setTimeout(settle, 3000); return; }
  stay = true; // One try. Only an answer from the name itself changes this.
  const probe = dial(name, pair, {
    ready: () => {
      probe.end();
      if (!busy()) { location.replace(`http://${name}:${location.port}/?${level}#${pair.raw}`); return; }
      stay = false;
      mover = setTimeout(settle, 3000);
    },
    news: () => {}, over: () => {},
  });
}

const clock = (s) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(Math.floor(s) % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
let seeking = false;
function show(s) {
  state = s;
  $('show').hidden = !s.covered;
  $('now').hidden = !s.media;
  $('title').textContent = s.title || (s.playing ? 'Playing' : 'Paused');
  $('sub').textContent = s.sub || '';
  $('seek').max = Math.max(1, s.of);
  $('seek').disabled = !s.of;
  if (!seeking) { $('seek').value = s.at; $('at').textContent = clock(s.at); }
  $('of').textContent = s.of ? clock(s.of) : 'Live';
  $('mute').setAttribute('aria-pressed', s.muted);
  for (const b of document.querySelectorAll('[data-c=info]')) b.textContent = s.player ? 'Subtitles' : 'Options';
  const was = !$('typing').hidden;
  $('typing').hidden = !s.field;
  $('text').type = s.secret ? 'password' : 'text';
  if (was && !s.field) { $('text').value = ''; $('text').blur(); }
}
$('seek').oninput = () => { seeking = true; $('at').textContent = clock($('seek').value); };
$('seek').onchange = () => { seeking = false; press({ c: 'seekto', to: +$('seek').value }); };
$('typing').onsubmit = (e) => { e.preventDefault(); const v = $('text').value; if (v) press({ c: 'text', s: v }, () => { if ($('text').value === v) $('text').value = ''; }); };

const buzz = () => { if (navigator.vibrate) navigator.vibrate(8); };
for (const b of document.querySelectorAll('[data-c]')) {
  const hold = b.hasAttribute('data-hold'), c = b.dataset.c;
  const dir = /^(up|down|left|right)$/.test(c);
  let t = 0;
  const stop = () => { clearTimeout(t); b.classList.remove('press'); };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('press'); buzz(); press({ c });
    if (hold) { const again = () => { send(dir ? { c, r: true } : { c }); t = setTimeout(again, dir ? 110 : 320); }; t = setTimeout(again, 400); }
  });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, stop);
  // Keyboards and screen readers click without a pointer.
  b.addEventListener('click', (e) => { if (e.detail === 0) press({ c }); });
}

$('mode').onclick = () => { const on = $('touch').hidden; $('touch').hidden = !on; $('pad').hidden = on; $('mode').setAttribute('aria-pressed', on); if (!on && state.pointer) send({ c: 'left' }); };
const fingers = new Map();
let moved = 0, most = 0, sum = { x: 0, y: 0 }, due = 0;
const flush = () => { due = 0; if (sum.x || sum.y) { if (most > 1) send({ c: 'wheel', dy: -sum.y * 2.5 }); else send({ c: 'move', dx: sum.x * 1.7, dy: sum.y * 1.7 }); sum = { x: 0, y: 0 }; } };
$('touch').addEventListener('pointerdown', (e) => { e.preventDefault(); $('touch').setPointerCapture(e.pointerId); if (!fingers.size) { moved = 0; most = 0; } fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); most = Math.max(most, fingers.size); });
$('touch').addEventListener('pointermove', (e) => { const f = fingers.get(e.pointerId); if (!f) return; const dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy); sum.x += dx / fingers.size; sum.y += dy / fingers.size; if (!due) due = setTimeout(flush, 28); });
for (const n of ['pointerup', 'pointercancel']) $('touch').addEventListener(n, (e) => { fingers.delete(e.pointerId); if (!fingers.size && moved < 8 && n === 'pointerup' && most === 1) { buzz(); if (!state.pointer) send({ c: 'move', dx: 0, dy: 0 }); send({ c: 'click' }); } });
document.addEventListener('contextmenu', (e) => { if (e.target.id !== 'text') e.preventDefault(); });
connect();
