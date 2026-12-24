'use strict';
// The phone remote. Plain web page, no account, nothing leaves the home network.
const $ = (id) => document.getElementById(id);
const b64 = { to: (u) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  from: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) };
const text = new TextEncoder(), untext = new TextDecoder();

// The key arrives after the # of the pairing link and stays there on purpose:
// an iPhone gives a page on the home screen its own empty storage, and only the
// address comes along.
const store = { get: () => { try { return localStorage.getItem('pair'); } catch (e) { return null; } }, set: (v) => { try { localStorage.setItem('pair', v); } catch (e) { /* private mode */ } }, clear: () => { try { localStorage.removeItem('pair'); } catch (e) { /* same */ } } };
const secret = () => {
  const raw = /^#[\w-]{8,24}\.[\w-]{43}$/.test(location.hash) ? location.hash.slice(1) : store.get();
  if (!raw) return null;
  const [id, key] = raw.split('.');
  return { raw, id, key: b64.from(key) };
};

let ws = null, link = null, wait = 500, timer = 0, state = {}, refused = false;
const nonce = (n) => { const u = new Uint8Array(24); new DataView(u.buffer).setUint32(0, n, true); return u; };
const derive = (label, key, s, c) => { const l = text.encode(label), u = new Uint8Array(l.length + 64); u.set(l); u.set(key, l.length); u.set(s, l.length + 32); u.set(c, l.length + 48); return nacl.hash(u).slice(0, 32); };
const seal = (o) => { const out = nacl.secretbox(text.encode(JSON.stringify(o)), nonce(link.sent), link.send); link.sent += 1; return out; };

function status(kind, words) { $('dot').className = kind; $('status').textContent = words; }
function tip(words) { $('tip').hidden = !words; $('tip').textContent = words || ''; }

function connect() {
  clearTimeout(timer);
  const pair = secret();
  if (!pair) { status('off', 'Not paired'); tip('On the handheld, open Menu › Phone remote › Add a phone, and scan the code.'); return; }
  if (ws && ws.readyState < 2) return;
  link = null;
  status('', 'Connecting…');
  const sock = ws = new WebSocket(`ws://${location.host}/ws`);
  sock.binaryType = 'arraybuffer';
  const giveUp = setTimeout(() => sock.close(), 5000);
  sock.onmessage = (e) => {
    if (sock !== ws) return;
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.no) { refused = true; return; }
      if (link || m.v !== 1) return;
      const s = b64.from(m.n), c = nacl.randomBytes(16);
      link = { send: derive('pfh1 c2s', pair.key, s, c), read: derive('pfh1 s2c', pair.key, s, c), sent: 0, got: 0, ready: false };
      const name = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad|Macintosh/.test(navigator.userAgent) ? 'iPad or Mac' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser';
      const hello = { v: 1, id: pair.id, n: b64.to(c), m: b64.to(seal({ name })) };
      sock.send(JSON.stringify(hello));
      return;
    }
    if (!link) return;
    const plain = nacl.secretbox.open(new Uint8Array(e.data), nonce(link.got), link.read);
    if (!plain) { sock.close(); return; }
    link.got += 1;
    const m = JSON.parse(untext.decode(plain));
    if (m.ok) {
      clearTimeout(giveUp);
      link.ready = true; wait = 500; refused = false;
      // After pairing we get our own key; the one from the code has expired.
      const raw = m.secret || pair.raw;
      store.set(raw);
      if (location.hash.slice(1) !== raw) history.replaceState(null, '', `#${raw}`);
      status('on', m.name ? `Connected to ${m.name}` : 'Connected');
      const saved = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
      tip(saved ? '' : /iPhone|iPad/.test(navigator.userAgent) ? 'Tip: Share › Add to Home Screen keeps this remote one tap away.' : /Android/.test(navigator.userAgent) ? 'Tip: browser menu › Add to Home screen keeps this remote one tap away.' : '');
    } else show(m);
  };
  sock.onclose = () => {
    clearTimeout(giveUp);
    if (sock !== ws) return;
    link = null;
    if (refused) {
      refused = false;
      status('off', 'Not paired any more');
      tip('This phone was removed, or the code was used or too old. Add it again from the menu on the handheld.');
      return;
    }
    status('off', 'Not connected');
    if (document.hidden) return;
    tip('Is Plex for Handhelds open, and is the phone on the same Wi-Fi?');
    timer = setTimeout(connect, wait);
    wait = Math.min(8000, wait * 1.7);
  };
}
function send(o) {
  if (!link || !link.ready || !ws || ws.readyState !== 1) { if (!timer || !ws || ws.readyState > 1) { wait = 500; connect(); } return false; }
  ws.send(seal(o));
  return true;
}
setInterval(() => { if (link && link.ready && !document.hidden) send({ c: 'ping' }); }, 12000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { wait = 500; if (!ws || ws.readyState > 1) connect(); else send({ c: 'ping' }); } });
addEventListener('hashchange', () => { if (ws) { const old = ws; ws = null; old.close(); } connect(); });

const clock = (s) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(Math.floor(s) % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
let seeking = false;
function show(s) {
  state = s;
  $('now').hidden = !s.media;
  $('title').textContent = s.title || (s.playing ? 'Playing' : 'Paused');
  $('sub').textContent = s.sub || '';
  $('seek').max = Math.max(1, s.of);
  $('seek').disabled = !s.of;
  if (!seeking) { $('seek').value = s.at; $('at').textContent = clock(s.at); }
  $('of').textContent = s.of ? clock(s.of) : 'Live';
  $('mute').setAttribute('aria-pressed', s.muted);
  const was = !$('typing').hidden;
  $('typing').hidden = !s.field;
  $('text').type = s.secret ? 'password' : 'text';
  if (was && !s.field) { $('text').value = ''; $('text').blur(); }
}
$('seek').oninput = () => { seeking = true; $('at').textContent = clock($('seek').value); };
$('seek').onchange = () => { seeking = false; send({ c: 'seekto', to: +$('seek').value }); };
$('typing').onsubmit = (e) => { e.preventDefault(); const v = $('text').value; if (v && send({ c: 'text', s: v })) $('text').value = ''; };

const buzz = () => { if (navigator.vibrate) navigator.vibrate(8); };
for (const b of document.querySelectorAll('[data-c]')) {
  const hold = b.hasAttribute('data-hold'), c = b.dataset.c;
  const dir = /^(up|down|left|right)$/.test(c);
  let t = 0;
  const stop = () => { clearTimeout(t); b.classList.remove('press'); };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('press'); buzz(); send({ c });
    if (hold) { const again = () => { send(dir ? { c, r: true } : { c }); t = setTimeout(again, dir ? 110 : 320); }; t = setTimeout(again, 400); }
  });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, stop);
  // Keyboards and screen readers click without a pointer.
  b.addEventListener('click', (e) => { if (e.detail === 0) send({ c }); });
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
