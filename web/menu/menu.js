'use strict';
// The app's own menu. It has its own web view, which Plex's page can't see.
const post = (m) => window.ipc.postMessage(JSON.stringify(m));
const $ = (id) => document.getElementById(id);
let state = null, screen = 'main', at = 0;
const memory = {};

const ZOOMS = [75, 90, 100, 110, 125, 150, 175, 200];
const step = (by) => { const i = ZOOMS.findIndex((z) => z >= state.zoom); post({ t: 'zoom', to: ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? ZOOMS.length - 1 : i) + by))] }); };
const onOff = (b) => (b ? 'On' : 'Off');
const go = (s) => () => { memory[screen] = at; screen = s; at = memory[s] || 0; if (s === 'pair') { at = 0; post({ t: 'pair', on: true }); } draw(); };
const send = (t, more) => () => post({ t, ...more });

// The buttons that can be changed, and what a button can do. The same names as in src/settings.rs.
const CUSTOM = { x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', view: 'View', l3: 'Left stick press', r3: 'Right stick press' };
const DOES = { x: 'Play', y: 'Options, subtitles', lb: 'Previous tab', rb: 'Next tab', lt: 'Page up, rewind', rt: 'Page down, forward', view: 'Search', l3: 'Home', r3: 'Mouse pointer',
  playpause: 'Pause and play', stop: 'Leave the player', mute: 'Mute', volup: 'Volume up', voldown: 'Volume down', none: 'Nothing' };

const SCREENS = {
  main: () => ({
    title: state.offline ? 'Can’t reach Plex' : 'Menu',
    note: state.offline ? 'Check the Wi-Fi connection, then try again.' : '',
    items: state.offline
      ? [{ label: 'Try again', run: send('reload') }, { label: 'Close the app', run: send('quit') }]
      : [
        { label: 'Back to Plex', run: send('close') },
        { label: 'Home', run: send('home') },
        { label: 'Search', run: send('search') },
        { label: 'Phone remote', value: state.remote.on ? 'On' : 'Off', run: go('remote') },
        { label: 'Buttons', small: 'What every button does', run: go('buttons') },
        { label: 'Mouse pointer', small: 'For anything the D-pad can’t reach', run: send('pointer') },
        { label: 'Size', small: 'Left and right to change', value: `${state.zoom}%`, left: () => step(-1), right: () => step(1), run: () => step(1) },
        // Linux: always full screen.
        ...(state.fullscreen === null ? [] : [{ label: 'Full screen', value: onOff(state.fullscreen), run: () => post({ t: 'fullscreen', on: !state.fullscreen }) }]),
        { label: 'Swap A and B', small: 'For Nintendo-style controllers', value: onOff(state.swap), run: () => post({ t: 'swap', on: !state.swap }) },
        { label: 'Change buttons', small: 'Choose what X, Y and others do', run: go('custom') },
        { label: 'Vibration', small: 'A light tap at the end of a list', value: onOff(state.vibrate), run: () => { if (!state.vibrate) pads.buzz(); post({ t: 'vibrate', on: !state.vibrate }); } },
        { label: 'Reload Plex', run: send('reload') },
        { label: 'Close the app', danger: true, run: send('quit') },
      ],
  }),
  remote: () => {
    const r = state.remote;
    const items = [{ label: 'Phone remote', value: onOff(r.on), run: () => post({ t: 'remote', on: !r.on }) }];
    if (r.on) {
      items.push({ label: 'Add a phone', run: go('pair') });
      for (const p of r.phones) items.push({ label: p.name, small: p.online ? 'Connected' : 'Not connected', value: 'Remove', run: () => { ask = p; go('forget')(); } });
      items.push({ label: 'Address in the code', small: r.byname ? 'Keeps working if the router changes the number. Doesn’t work on every phone.' : 'Works on every phone', value: r.byname ? 'Name' : 'Number', run: () => post({ t: 'byname', on: !r.byname }) });
    }
    return { title: 'Phone remote', items,
      note: r.failed ? 'The remote couldn’t start. Another program may be using port 48710.' : r.on ? '' : 'Use your phone as a remote. It works only on your home network and only for phones you add here.' };
  },
  forget: () => ({ title: `Remove ${ask.name}?`, note: 'It can’t control Plex any more until you add it again.', items: [
    { label: 'Keep it', run: () => back() }, { label: 'Remove', danger: true, run: () => { post({ t: 'forget', id: ask.id }); back(); } }] }),
  pair: () => {
    const p = state.remote.pair;
    return { title: 'Add a phone', qr: p && p.qr,
      text: p ? [['1. ', 'Connect the phone to the same Wi-Fi.'], ['2. ', 'Point its camera at the code and open the link.'], ...(state.fullscreen === null ? [] : [['3. ', 'If Windows asks, allow access on private networks.']]), ['', 'The code works for one phone, for five minutes. Don’t share a photo of it.']]
        : [['', !state.remote.network ? 'The handheld isn’t connected to a home network.' : state.remote.pairing ? 'Making a code…' : 'Done. The phone is connected.']],
      items: [{ label: p ? 'Cancel' : 'Done', run: () => back() }, ...(p ? [{ label: 'New code', run: send('pair', { on: true }) }] : [])] };
  },
  custom: () => ({ title: 'Change buttons', note: 'Press left or right to choose. The on-screen keyboard and this menu keep their own buttons.', items: [
    ...Object.keys(CUSTOM).map((from) => {
      const all = Object.keys(DOES), now = state.buttons[from] || from;
      const turn = (by) => () => post({ t: 'button', from, to: all[(all.indexOf(now) + by + all.length) % all.length] });
      return { label: CUSTOM[from], small: now === from ? '' : 'Changed', value: DOES[now], left: turn(-1), right: turn(1), run: turn(1) };
    }),
    { label: 'Back to normal', run: send('resetbuttons') }, { label: 'Done', run: () => back() }] }),
  buttons: () => ({ title: 'Buttons', note: Object.keys(state.buttons).length ? 'You changed some of these under Change buttons.' : '', keys: [
    ['h', 'Everywhere'], ['D-pad, left stick', 'Move'], ['A', 'Choose'], ['B', 'Back. Hold for Home'], ['X', 'Play the selected item'], ['Y', 'More options for it'],
    ['LB  RB', 'Previous or next tab'], ['LT  RT', 'Page up or down'], ['Right stick', 'Scroll. Press for a mouse pointer'], ['View', 'Search'], ['Menu', 'This menu'],
    ['h', 'While watching'], ['A', 'Pause and play. Also “Skip intro” when offered'], ['Left, right', 'Back 10 or forward 30 seconds'], ['Up, down', 'Show the player’s controls'],
    ['LT  RT', 'Back or forward 10 minutes'], ['LB  RB', 'Previous or next episode'], ['Y', 'Subtitles, sound and quality'], ['B', 'Leave the player'],
    ['h', 'On-screen keyboard'], ['X', 'Delete'], ['Y', 'Space'], ['Menu', 'Enter'], ['LB  RB', 'Capitals, symbols']],
    items: [{ label: 'Back', run: () => back() }] }),
};
let ask = null, items = [];
const PARENT = { remote: 'main', buttons: 'main', custom: 'main', pair: 'remote', forget: 'remote' };

function back() {
  if (!PARENT[screen]) { post({ t: 'close' }); return; }
  if (screen === 'pair') post({ t: 'pair', on: false });
  screen = PARENT[screen]; at = memory[screen] || 0; draw();
}
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

function draw() {
  if (!state) return;
  const s = SCREENS[screen]();
  items = s.items;
  at = Math.min(at, items.length - 1);
  $('title').textContent = s.title;
  $('note').textContent = s.note || '';
  $('version').textContent = `Unofficial · ${state.version}`;
  const list = $('list');
  list.textContent = '';
  if (s.qr) {
    const box = make('div', 'qr');
    box.append(document.importNode(new DOMParser().parseFromString(s.qr, 'image/svg+xml').documentElement, true));
    list.append(box);
  }
  for (const [b, t] of s.text || []) { const p = make('div', 'text'); p.append(make('b', '', b), t); list.append(p); }
  if (s.keys) {
    const k = make('div', 'keys');
    for (const [b, t] of s.keys) { if (b === 'h') k.append(make('h2', '', t)); else k.append(make('b', '', b), make('span', '', t)); }
    list.append(k);
  }
  items.forEach((it, i) => {
    const b = make('button', `item${i === at ? ' on' : ''}${it.danger ? ' danger' : ''}`);
    const l = make('span', 'label', it.label);
    if (it.small) l.append(make('small', '', it.small));
    b.append(l);
    if (it.value) b.append(make('span', 'value', it.value));
    b.onclick = () => { at = i; draw(); it.run(); };
    list.append(b);
  });
  show();
}
function show() {
  document.querySelectorAll('.item').forEach((e, i) => { e.classList.toggle('on', i === at); if (i === at) e.scrollIntoView({ block: 'nearest' }); });
  if (at === 0) $('list').scrollTop = 0;
}
function press(name) {
  if (!state) return;
  const it = items[at];
  if (screen === 'buttons' && (name === 'up' || name === 'down')) $('list').scrollBy({ top: name === 'up' ? -160 : 160, behavior: 'smooth' });
  else if (name === 'up') { at = (at + items.length - 1) % items.length; show(); }
  else if (name === 'down') { at = (at + 1) % items.length; show(); }
  else if (name === 'left' && it.left) it.left();
  else if (name === 'right' && it.right) it.right();
  else if (name === 'a') it.run();
  else if (name === 'b') back();
  else if (name === 'menu') post({ t: 'close' });
}

window.menuState = (s) => { state = s; draw(); };
window.menuCommand = (m) => { const n = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'a', back: 'b' }[m.c]; if (n) press(n); };
const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Escape: 'b' };
addEventListener('keydown', (e) => { if (KEYS[e.key]) { e.preventDefault(); press(KEYS[e.key]); } });
const pads = createPads({ enabled: () => document.hasFocus(), swapAB: () => !!state && state.swap, onDown: press, onAxes: (a) => { if (a.ry) $('list').scrollBy(0, a.ry * 22); } });
pads.start();
post({ t: 'ready' });
