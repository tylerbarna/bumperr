// Everything the app draws on top of Plex: focus ring, pointer, messages, the
// on-screen keyboard and a list for drop-down boxes. It lives in a closed
// shadow root, so Plex's styles can't change it and ours can't change Plex.
function createOverlay() {
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:strict';
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    * { box-sizing: border-box; font-family: "Segoe UI Variable", "Segoe UI", system-ui, sans-serif; }
    .ring { position: absolute; left: 0; top: 0; border-radius: 9px; border: 3px solid #ffd27a; opacity: 0;
      box-shadow: 0 0 0 2px rgba(0,0,0,.75), 0 0 22px 2px rgba(255,190,80,.4); will-change: transform; }
    .ring.on { opacity: 1; }
    .dot { position: absolute; left: 0; top: 0; width: 26px; height: 26px; margin: -3px 0 0 -3px; display: none; filter: drop-shadow(0 1px 2px #000); }
    .toast { position: absolute; left: 50%; bottom: 7%; transform: translateX(-50%); max-width: 80%; padding: 12px 20px; border-radius: 14px;
      background: rgba(18,20,26,.94); color: #f4f4f6; font-size: 18px; opacity: 0; transition: opacity .18s; text-align: center; }
    .toast.on { opacity: 1; }
    .scrub { position: absolute; left: 6%; right: 6%; bottom: 7%; padding: 16px 24px 14px; border-radius: 16px; background: rgba(18,20,26,.94); color: #f4f4f6; display: none; }
    .scrub.on { display: block; }
    .scrub .times { display: flex; justify-content: space-between; align-items: baseline; font-size: 16px; color: #b9bcc7; font-variant-numeric: tabular-nums; }
    .scrub .times b { font-size: 26px; color: #fff; } .scrub .times b i { margin-left: 12px; font: 17px "Segoe UI", system-ui, sans-serif; color: #ffd27a; }
    .scrub .bar { position: relative; height: 8px; margin: 12px 0; border-radius: 4px; background: #3a3f4c; }
    .scrub .bar div { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 4px; background: #ffd27a; }
    .scrub .bar i { position: absolute; top: -5px; bottom: -5px; width: 3px; margin-left: -1px; background: #fff; }
    .shot { position: absolute; bottom: calc(100% + 14px); width: 300px; height: 169px; border-radius: 10px; border: 3px solid #ffd27a; background: #000; box-shadow: 0 8px 30px #000; overflow: hidden; }
    .shot img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .sheet { position: absolute; left: 0; right: 0; bottom: 0; padding: 14px 16px 18px; background: rgba(14,16,21,.97); color: #f4f4f6; display: none;
      box-shadow: 0 -12px 40px rgba(0,0,0,.6); pointer-events: auto; }
    .sheet.on { display: block; }
    .echo { max-width: 900px; margin: 0 auto 10px; min-height: 40px; padding: 7px 14px; border-radius: 9px; background: #23262f; font-size: 19px; white-space: pre; overflow: hidden; display: flex; justify-content: flex-end; }
    .echo span { flex: 1 0 auto; }
    .echo i { width: 2px; background: #ffd27a; margin-left: 2px; }
    .keys { max-width: 900px; margin: 0 auto; display: grid; gap: 6px; }
    .row { display: flex; gap: 6px; justify-content: center; }
    .k { flex: 1 1 0; min-width: 0; height: 44px; border-radius: 8px; background: #2b2f3a; font-size: 19px; display: flex; align-items: center; justify-content: center; }
    .k.w { flex-grow: 2.2; font-size: 15px; }
    .k.sel, .o.sel { outline: 3px solid #ffd27a; background: #474d5e; }
    .tips { max-width: 900px; margin: 10px auto 0; font-size: 14px; color: #b9bcc7; text-align: center; }
    .list { position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%); min-width: 320px; max-width: 80%; max-height: 76%; overflow: hidden auto; display: none;
      background: rgba(18,20,26,.98); color: #f4f4f6; border-radius: 14px; padding: 8px; box-shadow: 0 20px 60px #000; pointer-events: auto; }
    .list.on { display: block; }
    .o { padding: 12px 16px; border-radius: 8px; font-size: 18px; }
    .o.cur::after { content: " \\2713"; color: #ffd27a; }
    @media (prefers-reduced-motion: no-preference) { .ring.glide { transition: transform .09s ease-out, width .09s ease-out, height .09s ease-out; } }
  `);
  root.adoptedStyleSheets = [sheet];
  const make = (cls, parent) => { const e = document.createElement('div'); e.className = cls; (parent || root).appendChild(e); return e; };
  const ring = make('ring glide'), toastEl = make('toast'), sheetEl = make('sheet'), listEl = make('list'), dot = make('dot'), scrubEl = make('scrub');
  const clock = (s) => { const t = Math.floor(s), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M3 2l15 11-7 .8L7.500 21z'); path.setAttribute('fill', '#fff'); path.setAttribute('stroke', '#111'); path.setAttribute('stroke-width', '1.4');
  svg.appendChild(path); dot.appendChild(svg);

  const attach = () => { if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host); };
  let toastTimer = 0;
  return {
    attach,
    ring(r) {
      if (!r) { ring.classList.remove('on'); return; }
      attach();
      const pad = 4;
      ring.style.width = `${Math.round(r.right - r.left + pad * 2)}px`;
      ring.style.height = `${Math.round(r.bottom - r.top + pad * 2)}px`;
      ring.style.transform = `translate(${Math.round(r.left - pad)}px,${Math.round(r.top - pad)}px)`;
      ring.classList.add('on');
    },
    pointer(p) {
      dot.style.display = p ? 'block' : 'none';
      if (p) { attach(); dot.style.transform = `translate(${p.x}px,${p.y}px)`; }
    },
    toast(text, ms = 2600) {
      attach();
      toastEl.textContent = text;
      toastEl.classList.add('on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms);
    },
    // Where a jump would go: `at` is now (the white line), `to` the new place.
    scrub(s) {
      scrubEl.classList.toggle('on', !!s);
      if (!s) return;
      attach();
      scrubEl.textContent = '';
      const times = make('times', scrubEl), bar = make('bar', scrubEl), by = Math.round(s.to - s.at);
      const text = (tag, t, into = times) => { const e = document.createElement(tag); e.textContent = t; into.append(e); return e; };
      text('span', clock(s.at)); const to = text('b', clock(s.to)); text('span', clock(s.of));
      if (by) text('i', `${by < 0 ? '−' : '+'}${clock(Math.abs(by))}`, to);
      make('', bar).style.width = `${s.to / s.of * 100}%`; text('i', '', bar).style.left = `${s.at / s.of * 100}%`;
      if (s.picture) {
        const shot = make('shot', scrubEl);
        shot.append(s.picture);
        shot.style.left = `clamp(0px, calc(24px + (100% - 48px) * ${s.to / s.of} - 150px), calc(100% - 300px))`;
      }
      make('tips', scrubEl).textContent = 'Left and right: choose, hold to go faster   ·   A jump   ·   B cancel';
    },
    keyboard: createKeyboard(sheetEl, make, attach),
    list: createList(listEl, make, attach),
  };
}

function createKeyboard(el, make, attach) {
  const LAYOUTS = {
    abc: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm.@'],
    ABC: ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM.@'],
    sym: ['1234567890', '!@#$%^&*()', '-_=+[]{}\\|', ';:\'",.<>/?`~'],
    num: ['123', '456', '789', '0'],
  };
  const LAST = [['shift', '⇧'], ['sym', '#+='], ['space', 'Space'], ['back', '⌫'], ['enter', 'Enter'], ['close', 'Done']];
  let open = null, layout = 'abc', row = 1, col = 0, rows = [], echo;

  function value() {
    const f = open.field();
    if (!f) return '';
    const v = f.isContentEditable ? f.textContent : f.value || '';
    return f.type === 'password' ? '•'.repeat(v.length) : v;
  }
  function draw() {
    el.textContent = '';
    const box = make('echo', el);
    echo = document.createElement('span');
    box.append(echo, document.createElement('i'));
    const keys = make('keys', el);
    rows = LAYOUTS[layout].map((r) => [...r].map((c) => [c, c]));
    rows.push(layout === 'num' ? LAST.slice(3) : LAST);
    row = Math.min(row, rows.length - 1);
    col = Math.min(col, rows[row].length - 1);
    rows.forEach((r, i) => {
      const line = make('row', keys);
      r.forEach(([id, label], j) => {
        const k = make(`k${label.length > 1 || i === rows.length - 1 ? ' w' : ''}${i === row && j === col ? ' sel' : ''}`, line);
        k.textContent = label;
        k.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); row = i; col = j; press(id); };
      });
    });
    make('tips', el).textContent = 'A type   ·   X delete   ·   Y space   ·   ☰ enter   ·   B close';
    refresh();
  }
  function refresh() { if (open && echo) echo.textContent = value(); }
  function press(id) {
    if (id === 'shift') { layout = layout === 'ABC' ? 'abc' : 'ABC'; draw(); return; }
    if (id === 'sym') { layout = layout === 'sym' ? 'abc' : 'sym'; draw(); return; }
    if (id === 'close') { close(); return; }
    const o = open;
    if (id === 'space') o.type(' ');
    else if (id === 'back') o.key('Backspace');
    else if (id === 'enter') { o.key('Enter'); close(); return; }
    else { o.type(id); if (layout === 'ABC') layout = 'abc'; }
    draw();
    setTimeout(refresh, 60); setTimeout(refresh, 200);
  }
  function close() { el.classList.remove('on'); const o = open; open = null; if (o && o.closed) o.closed(); }
  return {
    get isOpen() { return !!open; },
    show(o) {
      attach(); open = o; layout = o.digits ? 'num' : 'abc'; row = o.digits ? 0 : 1; col = 0;
      el.classList.add('on'); draw();
    },
    close,
    button(name) {
      const width = () => rows[row].length;
      const to = (r) => { const at = (col + 0.5) / width(); row = (r + rows.length) % rows.length; col = Math.min(width() - 1, Math.floor(at * width())); };
      if (name === 'left') col = (col + width() - 1) % width();
      else if (name === 'right') col = (col + 1) % width();
      else if (name === 'up') to(row - 1);
      else if (name === 'down') to(row + 1);
      else if (name === 'a') return press(rows[row][col][0]);
      else if (name === 'x') return press('back');
      else if (name === 'y') return press('space');
      else if (name === 'menu') return press('enter');
      else if (name === 'lb' || name === 'l3') return press('shift');
      else if (name === 'rb') return press('sym');
      else if (name === 'b') return close();
      else return undefined;
      return draw();
    },
  };
}

function createList(el, make, attach) {
  let open = null, at = 0;
  const draw = () => [...el.children].forEach((o, i) => { o.classList.toggle('sel', i === at); if (i === at) o.scrollIntoView({ block: 'nearest' }); });
  const close = () => { el.classList.remove('on'); open = null; };
  return {
    get isOpen() { return !!open; },
    show(items, current, done) {
      attach(); open = { items, done }; at = Math.max(0, current);
      el.textContent = '';
      items.forEach((text, i) => {
        const o = make(`o${i === current ? ' cur' : ''}`, el);
        o.textContent = text;
        o.onpointerdown = (e) => { e.preventDefault(); close(); done(i); };
      });
      el.classList.add('on'); draw();
    },
    button(name) {
      const n = open.items.length;
      if (name === 'up') at = (at + n - 1) % n;
      else if (name === 'down') at = (at + 1) % n;
      else if (name === 'lb' || name === 'lt') at = Math.max(0, at - 8);
      else if (name === 'rb' || name === 'rt') at = Math.min(n - 1, at + 8);
      else if (name === 'a') { const o = open, i = at; close(); o.done(i); return; }
      else if (name === 'b') { close(); return; }
      draw();
    },
  };
}
