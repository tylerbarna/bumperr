'use strict';
// The app's own menu. It has its own web view, which Plex's page can't see.
const post = (m) => window.ipc.postMessage(JSON.stringify(m));
const $ = (id) => document.getElementById(id);
let state = null, screen = 'main', at = 0;
const memory = {};

const ZOOMS = [75, 90, 100, 110, 125, 150, 175, 200];
const step = (by) => { const i = ZOOMS.findIndex((z) => z >= state.zoom); post({ t: 'zoom', to: ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? ZOOMS.length - 1 : i) + by))] }); };
const onOff = (b) => (b ? 'On' : 'Off');
const go = (s) => () => { memory[screen] = at; screen = s; at = memory[s] || 0; if (s === 'pair') { at = 0; newCode(); } draw(); };
// Nothing says that a network keeps devices apart. But if no phone has come by after a while, that is a likely reason.
const PATIENCE = 30000;
let codeAt = 0;
function newCode() {
  codeAt = performance.now();
  setTimeout(() => { if (screen === 'pair' && !state.remote.reached) { at = 0; draw(); } }, PATIENCE + 100);
  post({ t: 'pair', on: true });
}
const send = (t, more) => () => post({ t, ...more });

// The buttons that can be changed, and what a button can do. The same names as in src/settings.rs.
const CUSTOM = { x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', view: 'View', l3: 'Left stick press', r3: 'Right stick press' };
const DOES = { x: 'Play', y: 'Options, subtitles', lb: 'Previous tab', rb: 'Next tab', lt: 'Page up, rewind', rt: 'Page down, forward', view: 'Search', l3: 'Home', r3: 'Mouse pointer',
  playpause: 'Pause and play', stop: 'Leave the player', mute: 'Mute', volup: 'Volume up', voldown: 'Volume down', none: 'Nothing' };

// Asked only when "Check for updates" is chosen, or once a day if someone turned that on.
const LATEST = 'https://api.github.com/repos/tylerbarna/bumperr/releases/latest';
const numbers = (v) => (/^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(v) || []).slice(1).map(Number);
let update = '', asked = -Infinity;
async function check() {
  if (update === 'busy') return;
  update = 'busy'; asked = performance.now();
  post({ t: 'checked', version: '' });
  try {
    const r = await fetch(LATEST, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) });
    const next = numbers((await r.json()).tag_name), now = numbers(state.version);
    const i = next.findIndex((n, k) => n !== now[k]);
    update = !next.length || !now.length ? 'failed' : i < 0 || next[i] < now[i] ? 'same' : next.join('.');
  } catch { update = 'failed'; }
  if (/\d/.test(update)) post({ t: 'checked', version: update });
  if (screen === 'updates') draw();
}
// The app is downloading or installing.
const busy = () => !!state.update && state.update.phase !== 'failed';
const report = { label: 'Problem report', small: 'Tell us what doesn’t work', run: () => {
  const engine = /Edg\/[\d.]+/.exec(navigator.userAgent) || /Chrome\/[\d.]+/.exec(navigator.userAgent);
  post({ t: 'report', engine: engine ? engine[0] : '', pads: [...navigator.getGamepads()].filter(Boolean).map((p) => p.id) });
  go('report')();
} };

const ADDRESS = {
  number: { value: 'Number', small: 'Works on every phone' },
  name: { value: 'Name', small: 'Keeps working if the router changes the number. Doesn’t work on every phone.' },
  tailscale: { value: 'Tailscale', small: 'Works anywhere, if the phone has Tailscale on too' },
};
const SCREENS = {
  main: () => ({
    title: state.offline ? 'Can’t reach Plex' : 'Menu',
    note: state.offline ? 'Check the Wi-Fi connection, then try again.' : '',
    items: state.offline
      ? [{ label: 'Try again', run: send('reload') }, report, { label: 'Close the app', run: send('quit') }]
      : [
        { label: 'Back to Plex', run: send('close') },
        ...(state.found ? [{ label: `Version ${state.found} is available`, run: () => { update = state.found; go('updates')(); } }] : []),
        { label: 'Home', run: send('home') },
        { label: 'Search', run: send('search') },
        { label: 'Phone remote', value: state.remote.on ? 'On' : 'Off', run: go('remote') },
        { label: 'Buttons', small: 'What every button does', run: go('buttons') },
        { label: 'Mouse pointer', small: 'For anything the D-pad can’t reach', run: send('pointer') },
        { label: 'Size', small: 'Left and right to change', value: `${state.zoom}%`, left: () => step(-1), right: () => step(1), run: () => step(1) },
        // Linux: always full screen.
        ...(state.fullscreen === null ? [] : [{ label: 'Full screen', value: onOff(state.fullscreen), run: () => post({ t: 'fullscreen', on: !state.fullscreen }) }]),
        ...(state.away === null ? [] : [{ label: 'Pause when another app opens', small: 'If it covers Bumperr. Not if it’s on another screen', value: onOff(state.away), run: () => post({ t: 'away', on: !state.away }) }]),
        { label: 'Swap A and B', small: 'For Nintendo-style controllers', value: onOff(state.swap), run: () => post({ t: 'swap', on: !state.swap }) },
        { label: 'Change buttons', small: 'Choose what X, Y and others do', run: go('custom') },
        { label: 'Vibration', small: 'A light tap at the end of a list', value: onOff(state.vibrate), run: () => { if (!state.vibrate) pads.buzz(); post({ t: 'vibrate', on: !state.vibrate }); } },
        { label: 'Reload Plex', run: send('reload') },
        { label: 'Check for updates', run: () => { if (busy()) update = state.found; else check(); go('updates')(); } },
        report,
        { label: 'Close the app', danger: true, run: send('quit') },
      ],
  }),
  remote: () => {
    const r = state.remote;
    const items = [{ label: 'Phone remote', value: onOff(r.on), run: () => post({ t: 'remote', on: !r.on }) }];
    if (r.on) {
      items.push({ label: 'Add a phone', run: go('pair') });
      for (const p of r.phones) items.push({ label: p.name, small: p.online ? 'Connected' : 'Not connected', value: 'Remove', run: () => { ask = p; go('forget')(); } });
      const t = r.tailscale, all = ['number', 'name', ...(t.on && t.found ? ['tailscale'] : [])], next = all[(all.indexOf(r.address) + 1) % all.length];
      if (t.found || t.on) items.push({ label: 'Tailscale', small: t.found ? 'Lets phones in your Tailscale network connect from anywhere' : 'Tailscale isn’t running on this device', value: onOff(t.on), run: () => post({ t: 'tailscale', on: !t.on }) });
      items.push({ label: 'Address in the code', ...ADDRESS[r.address], run: () => post({ t: 'address', to: next }) });
    }
    return { title: 'Phone remote', items,
      note: r.failed ? 'The remote couldn’t start. Another program may be using port 48710.' : r.on ? '' : 'Use your phone as a remote. It works while both are on the same network, and only for phones you add here.' };
  },
  forget: () => ({ title: `Remove ${ask.name}?`, note: 'It can’t control Plex any more until you add it again.', items: [
    { label: 'Keep it', run: () => back() }, { label: 'Remove', danger: true, run: () => { post({ t: 'forget', id: ask.id }); back(); } }] }),
  pair: () => {
    const r = state.remote, p = r.pair, far = r.address === 'tailscale';
    const late = !r.reached && performance.now() - codeAt > PATIENCE;
    const warn = !p || r.reached ? '' : r.public ? 'Windows treats this network as public, so it may keep phones out. If you trust it, open the settings below, choose this network, and set it to Private.'
      : !late ? '' : far ? 'No phone has reached Bumperr yet. Is Tailscale turned on, on the phone too?'
        : 'No phone has reached Bumperr yet. Guest, hotel and office Wi-Fi often keeps devices apart. Your phone’s own hotspot usually works.';
    return { title: 'Add a phone', qr: p && p.qr, warn,
      text: p ? [['1. ', far ? 'Turn on Tailscale on the phone.' : 'Connect the phone to the same Wi-Fi.'], ['2. ', 'Point its camera at the code and open the link.'], ...(state.fullscreen === null ? [] : [['3. ', 'If Windows asks, allow access on private networks.']]), ['', 'The code works for one phone, for five minutes. Don’t share a photo of it.']]
        : [['', !r.network ? 'The handheld isn’t connected to a network.' : r.pairing ? 'Making a code…' : 'Done. The phone is connected.']],
      items: [{ label: p ? 'Cancel' : 'Done', run: () => back() }, ...(p ? [{ label: 'New code', run: () => { newCode(); } }] : []),
        ...(p && r.public && !r.reached ? [{ label: 'Open network settings', small: 'In Windows. The code stays here meanwhile', run: send('networksettings') }] : [])] };
  },
  custom: () => ({ title: 'Change buttons', note: 'Press left or right to choose. The on-screen keyboard and this menu keep their own buttons.', items: [
    ...Object.keys(CUSTOM).map((from) => {
      const all = Object.keys(DOES), now = state.buttons[from] || from;
      const turn = (by) => () => post({ t: 'button', from, to: all[(all.indexOf(now) + by + all.length) % all.length] });
      return { label: CUSTOM[from], small: now === from ? '' : 'Changed', value: DOES[now], left: turn(-1), right: turn(1), run: turn(1) };
    }),
    { label: 'Back to normal', run: send('resetbuttons') }, { label: 'Done', run: () => back() }] }),
  updates: () => {
    const leave = { label: 'Back', run: () => back() };
    if (busy()) {
      return { title: 'Updates', items: [leave],
        note: `${state.update.phase === 'installing' ? 'Installing' : 'Downloading'} the new version… You can go back to Plex. Bumperr closes and opens again when it’s ready.` };
    }
    if (update === 'busy') return { title: 'Updates', note: 'Asking GitHub…', items: [leave] };
    const page = { small: 'In your normal browser', run: send('releases') }, failed = state.update && state.update.why;
    const now = { small: 'Bumperr closes and opens again', run: send('update', { version: update }) };
    return { title: 'Updates',
      note: failed || (update === 'same' ? `You have the newest version, ${state.version}.` : update === 'failed' ? 'Couldn’t check. Make sure you’re online, or try again later.' : `Version ${update} is available. You have ${state.version}.`),
      items: [
        ...(update === 'failed' ? [{ label: 'Try again', run: () => { check(); draw(); } }] : []),
        ...(!/\d/.test(update) ? [] : !state.updatable ? [{ label: 'Open the download page', ...page }]
          : [{ label: failed ? 'Try again' : 'Update now', ...now }, { label: failed ? 'Open the download page' : 'What’s new', ...page }]),
        leave,
        { label: 'Check automatically', small: 'Asks GitHub once a day, when you open this menu', value: onOff(state.autocheck), run: () => post({ t: 'autocheck', on: !state.autocheck }) }] };
  },
  report: () => {
    const r = state.report, done = { label: 'Back', run: () => back() };
    if (!r) return { title: 'Problem report', items: [done] };
    return { title: 'Problem report', qr: r.qr, big: true,
      note: 'Nothing has been sent. Scan this with your phone to open a form on GitHub with the text below filled in. Add what happened and send it there. Reports are public.',
      items: [{ label: 'Open the form here', small: 'In your normal browser', run: send('openreport') }, done],
      below: [['Device and controller\n', r.device], ['Version\n', r.version], ['What happened?\n', r.what]] };
  },
  buttons: () => ({ title: 'Buttons', note: Object.keys(state.buttons).length ? 'You changed some of these under Change buttons.' : '', keys: [
    ['h', 'Everywhere'], ['D-pad, left stick', 'Move'], ['A', 'Choose'], ['B', 'Back. Hold for Home'], ['X', 'Play the selected item'], ['Y', 'More options for it'],
    ['LB  RB', 'Previous or next tab'], ['LT  RT', 'Page up or down'], ['Right stick', 'Scroll. Press for a mouse pointer'], ['View', 'Search'], ['Menu', 'This menu'],
    ['h', 'While watching'], ['A', 'Pause and play. Also “Skip intro” when offered'], ['Left, right', 'Seek. A jumps, B cancels'], ['Up, down', 'Show the player’s controls'],
    ['LT  RT', 'Back or forward 10 minutes'], ['LB  RB', 'Previous or next episode'], ['Y', 'Subtitles, sound and quality'], ['B', 'Leave the player'],
    ['h', 'On-screen keyboard'], ['X', 'Delete'], ['Y', 'Space'], ['Menu', 'Enter'], ['LB  RB', 'Capitals, symbols']],
    items: [{ label: 'Back', run: () => back() }] }),
};
let ask = null, items = [], below = null;
const PARENT = { remote: 'main', buttons: 'main', custom: 'main', pair: 'remote', forget: 'remote', updates: 'main', report: 'main' };

function back() {
  if (!PARENT[screen]) { post({ t: 'close' }); return; }
  if (screen === 'pair') post({ t: 'pair', on: false });
  screen = PARENT[screen]; at = memory[screen] || 0; draw();
}
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

function draw() {
  if (!state) return;
  const s = SCREENS[screen]();
  items = s.items; below = s.below;
  at = Math.min(at, items.length - 1);
  $('title').textContent = s.title;
  $('note').textContent = s.note || '';
  $('version').textContent = `Unofficial · ${state.version}`;
  const list = $('list');
  list.textContent = '';
  if (below) list.scrollTop = 0;
  if (s.warn) list.append(make('div', 'text warn', s.warn));
  if (s.qr) {
    const box = make('div', s.big ? 'qr big' : 'qr');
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
  if (below) {
    const all = make('div', 'below');
    for (const [b, t] of below) { const p = make('div', 'text'); p.append(make('b', '', b), t); all.append(p); }
    list.append(all);
  }
  show();
}
function show() {
  document.querySelectorAll('.item').forEach((e, i) => { e.classList.toggle('on', i === at); if (i === at) e.scrollIntoView({ block: 'nearest' }); });
  if (at === 0 && !below) $('list').scrollTop = 0;
}
// With text below the items, up and down go through the items first and then scroll.
function scrolls(name) {
  if (screen === 'buttons') return name === 'up' || name === 'down';
  if (!below) return false;
  return name === 'down' ? at === items.length - 1
    : name === 'up' && (at === 0 || document.querySelector('.item.on').getBoundingClientRect().top < $('list').getBoundingClientRect().top);
}
function press(name) {
  if (!state) return;
  const it = items[at];
  if (scrolls(name)) $('list').scrollBy({ top: name === 'up' ? -160 : 160, behavior: 'smooth' });
  else if (name === 'up') { at = (at + items.length - 1) % items.length; show(); }
  else if (name === 'down') { at = (at + 1) % items.length; show(); }
  else if (name === 'left' && it.left) it.left();
  else if (name === 'right' && it.right) it.right();
  else if (name === 'a') it.run();
  else if (name === 'b') back();
  else if (name === 'menu') post({ t: 'close' });
}

// Browsers report a full battery on the charger where there is none.
let battery = null, real = false;
function clock() {
  real = real || (!!battery && (battery.level < 1 || !battery.charging));
  const power = real ? `${Math.round(battery.level * 100)}%${battery.charging ? ' charging' : ''} · ` : '';
  const text = power + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if ($('clock').textContent !== text) $('clock').textContent = text;
}
navigator.getBattery?.().then((b) => { battery = b; for (const e of ['levelchange', 'chargingchange']) b.addEventListener(e, clock); clock(); }, () => {});
setInterval(clock, 2000);
clock();

window.menuState = (s) => {
  // One item more near the top: what was selected stays selected.
  if (state && !state.found && s.found) { if (screen !== 'main') memory.main += memory.main > 0; else if (at) at++; }
  state = s; draw();
  // Not again right away, should the app's answer to the last check be late.
  if (s.due && !s.offline && performance.now() - asked > 60000) check();
};
// Back from Windows' settings: the network may be private by now.
addEventListener('focus', () => { if (screen === 'pair') post({ t: 'ready' }); });
window.menuCommand = (m) => { const n = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'a', back: 'b' }[m.c]; if (n) press(n); };
const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Escape: 'b' };
addEventListener('keydown', (e) => { if (KEYS[e.key]) { e.preventDefault(); press(KEYS[e.key]); } });
const pads = createPads({ enabled: () => document.hasFocus(), swapAB: () => !!state && state.swap, onDown: press, onAxes: (a) => { if (a.ry) $('list').scrollBy(0, a.ry * 22); } });
pads.start();
post({ t: 'ready' });
