// The app's own menu, with a stand-in for the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { read } from './build.mjs';

// The menu at an address of its own, in a browser window as large as in the app.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src https://api.github.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
async function open(run, prepare = () => {}) {
  const files = { '/': ['menu/index.html', 'text/html'], '/menu.css': ['menu/menu.css', 'text/css'], '/menu.js': ['menu/menu.js', 'text/javascript'], '/gamepad.js': ['shared/gamepad.js', 'text/javascript'] };
  const web = createServer((q, r) => { const f = files[q.url]; if (!f) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': f[1], 'content-security-policy': CSP }).end(read(f[0])); });
  await new Promise((r) => { web.listen(0, '127.0.0.1', r); });
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
    const page = await browser.newPage({ viewport: { width: 560, height: 720 }, locale: 'de-DE' });
    const sent = [], problems = [];
    page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|api\.github/.test(m.location().url)) problems.push(m.text()); });
    const state = { version: '0.0', zoom: 100, fullscreen: true, swap: false, buttons: {}, vibrate: false, away: true, offline: false, remote: { on: false, failed: false, address: 'number', tailscale: { found: false, on: false }, network: true, public: false, reached: false, pair: null, pairing: false, phones: [] }, report: null };
    await page.exposeFunction('__host', (s) => { sent.push(JSON.parse(s)); });
    await page.addInitScript(() => { window.ipc = { postMessage: (s) => window.__host(s) }; });
    await prepare(page);
    await page.goto(`http://127.0.0.1:${web.address().port}/`);
    await page.waitForFunction(() => window.menuState);
    const set = () => page.evaluate((s) => window.menuState(s), state);
    const key = async (...ks) => { for (const k of ks) await page.keyboard.press(k); };
    const on = () => page.textContent('.item.on .label');
    const choose = async (label) => { for (let i = 0; i < 20 && !(await on()).startsWith(label); i++) await key('ArrowDown'); assert.equal((await on()).slice(0, label.length), label); await key('Enter'); };
    await set();
    await run({ page, state, sent, set, key, on, choose });
    assert.deepEqual(problems, []);
  } finally { await browser?.close(); web.close(); }
}

test('the test uses the same rules as the app', () => {
  assert.ok(readFileSync(new URL('../src/assets.rs', import.meta.url), 'utf8').includes(`"${CSP}"`));
});

test('menu', () => open(async ({ page, state, sent, set, key, on }) => {
    assert.equal(await on(), 'Back to Plex');
    await page.screenshot({ path: 'test-results/menu.png' });
    await key('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter'); assert.equal(await page.textContent('#title'), 'Phone remote');
    await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'remote', on: true });
    state.remote.on = true; state.remote.phones = [{ id: 'x1', name: 'iPhone', online: true }]; await set();
    await key('ArrowDown', 'Enter'); assert.deepEqual(sent.at(-1), { t: 'pair', on: true });
    state.remote.pairing = true; state.remote.pair = { host: 'http://192.168.0.2:48710/', qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9H0z" fill="#000"/></svg>' }; await set();
    assert.equal(await page.locator('.qr svg').count(), 1);
    await page.screenshot({ path: 'test-results/menu-pair.png' });
    await key('Escape'); assert.deepEqual(sent.at(-1), { t: 'pair', on: false });
    await key('ArrowDown', 'Enter'); assert.equal(await page.textContent('#title'), 'Remove iPhone?');
    await key('ArrowDown', 'Enter'); assert.deepEqual(sent.at(-1), { t: 'forget', id: 'x1' });
    await key('Escape'); assert.equal(await on(), 'Phone remote', 'returns to where it was');
    await key('ArrowDown', 'Enter'); await page.screenshot({ path: 'test-results/menu-buttons.png' });
    await key('Escape', 'Escape'); assert.deepEqual(sent.at(-1), { t: 'close' });
    state.offline = true; await set(); await key('ArrowUp'); assert.match(await page.textContent('#title'), /Can’t reach/);
    const offline = await page.locator('.item .label').allTextContents();
    assert.ok(offline.some((l) => /Problem report/.test(l)) && !offline.some((l) => /updates/.test(l)));
}));

test('adding a phone: networks that keep phones out', () => open(async ({ page, state, sent, set, key, on, choose }) => {
  const warning = () => page.locator('.warn').allTextContents().then((l) => l[0] || '');
  Object.assign(state.remote, { on: true, pairing: true, public: true, pair: { host: 'http://192.168.0.2:48710/', qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9H0z" fill="#000"/></svg>' } }); await set();
  await choose('Phone remote'); await choose('Add a phone'); assert.deepEqual(sent.at(-1), { t: 'pair', on: true });
  assert.match(await warning(), /treats this network as public/);
  await page.screenshot({ path: 'test-results/menu-public.png' });
  await choose('Open network settings'); assert.deepEqual(sent.at(-1), { t: 'networksettings' });
  await page.evaluate(() => dispatchEvent(new Event('focus'))); assert.deepEqual(sent.at(-1), { t: 'ready' }, 'looks again afterwards');
  // Set to private: no warning, until nobody has come by for half a minute.
  state.remote.public = false; await set(); assert.equal(await warning(), ''); assert.equal(await page.locator('.item').count(), 2);
  await page.clock.runFor(29000); assert.equal(await warning(), '');
  await page.clock.runFor(1200); assert.match(await warning(), /keeps devices apart.*hotspot/);
  assert.equal(await page.evaluate(() => document.getElementById('list').scrollTop), 0, 'and it can be seen');
  await page.screenshot({ path: 'test-results/menu-nobody.png' });
  await choose('New code'); await set(); assert.equal(await warning(), '', 'a new code, new patience');
  await page.clock.runFor(31000); state.remote.reached = true; await set(); assert.equal(await warning(), '', 'a phone has been here');
  await key('Escape');
}, (page) => page.clock.install()));

test('Tailscale is only offered where it is, and off at first', () => open(async ({ page, state, sent, set, key, choose }) => {
  const labels = () => page.locator('.item .label').allTextContents().then((l) => l.join('|'));
  state.remote.on = true; await set(); await choose('Phone remote');
  assert.doesNotMatch(await labels(), /Tailscale/);
  await choose('Address in the code'); assert.deepEqual(sent.at(-1), { t: 'address', to: 'name' });
  state.remote.address = 'name'; await set(); await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'address', to: 'number' }, 'no Tailscale in the choice');
  state.remote.address = 'number'; state.remote.tailscale.found = true; await set();
  await choose('Tailscale'); assert.deepEqual(sent.at(-1), { t: 'tailscale', on: true });
  state.remote.tailscale.on = true; state.remote.address = 'tailscale'; await set(); await page.screenshot({ path: 'test-results/menu-tailscale.png' });
  await choose('Address in the code'); assert.deepEqual(sent.at(-1), { t: 'address', to: 'number' });
  state.remote.pair = { host: 'http://100.64.0.2:48710/', qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"/>' }; await set();
  await choose('Add a phone'); assert.match(await page.textContent('#list'), /Turn on Tailscale on the phone/);
}));

test('pause when another app opens', () => open(async ({ page, state, sent, set, choose }) => {
  await choose('Pause when another'); assert.deepEqual(sent.at(-1), { t: 'away', on: false });
  state.away = false; await set(); assert.match(await page.textContent('.item.on'), /Off$/);
  await choose('Pause when another'); assert.deepEqual(sent.at(-1), { t: 'away', on: true });
  // Linux can't tell.
  state.away = null; await set(); assert.ok(!(await page.locator('.item .label').allTextContents()).some((l) => /another app/.test(l)));
}));

test('change buttons, and vibration', () => open(async ({ page, state, sent, set, key, on, choose }) => {
  await choose('Vibration'); assert.deepEqual(sent.at(-1), { t: 'vibrate', on: true });
  state.vibrate = true; await set(); await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'vibrate', on: false });
  await key('ArrowUp', 'Enter'); assert.equal(await page.textContent('#title'), 'Change buttons');
  assert.equal(await on(), 'X');
  // Left from the first choice goes round to the last one.
  await key('ArrowLeft'); assert.deepEqual(sent.at(-1), { t: 'button', from: 'x', to: 'none' });
  await key('ArrowRight'); assert.deepEqual(sent.at(-1), { t: 'button', from: 'x', to: 'y' });
  state.buttons = { x: 'mute' }; await set();
  assert.match(await page.textContent('.item.on'), /Changed.*Mute/);
  await page.screenshot({ path: 'test-results/menu-custom.png' });
  await choose('Back to normal'); assert.deepEqual(sent.at(-1), { t: 'resetbuttons' });
  await key('Escape'); assert.match(await on(), /^Change buttons/);
  await choose('Buttons'); assert.match(await page.textContent('#note'), /changed some/);
}));

const battery = (page, now) => page.addInitScript((now) => {
  const b = window.__battery = Object.assign(new EventTarget(), now);
  navigator.getBattery = async () => b;
}, now);
const clock = (page, want) => page.waitForFunction((want) => document.getElementById('clock').textContent === want, want);

test('clock and battery', () => open(async ({ page }) => {
  await clock(page, '82% · 21:45');
  await page.evaluate(() => { window.__battery.charging = true; window.__battery.dispatchEvent(new Event('chargingchange')); });
  await clock(page, '82% charging · 21:45');
  await page.screenshot({ path: 'test-results/menu-clock.png' });
  await page.clock.setFixedTime(new Date(2026, 0, 5, 21, 46));
  await clock(page, '82% charging · 21:46');
}, async (page) => { await page.clock.setFixedTime(new Date(2026, 0, 5, 21, 45)); await battery(page, { level: 0.82, charging: false }); }));

test('no battery, or a browser that doesn’t tell', async () => {
  const time = (page) => page.clock.setFixedTime(new Date(2026, 0, 5, 21, 45));
  await open(({ page }) => clock(page, '21:45'), async (page) => { await time(page); await battery(page, { level: 1, charging: true }); });
  await open(({ page }) => clock(page, '21:45'), async (page) => { await time(page); await page.addInitScript(() => { delete Navigator.prototype.getBattery; }); });
});

test('check for updates', async () => {
  let answer, asked = [];
  // Every request that isn't for the menu itself ends here, so nothing reaches GitHub.
  const github = (page) => page.route((u) => u.hostname !== '127.0.0.1', (r) => { asked.push(r.request()); return answer(r); });
  const tag = (tag_name, status = 200) => (r) => r.fulfill({ status, json: { tag_name }, headers: { 'access-control-allow-origin': '*' } });
  await open(async ({ page, state, sent, set, key, on, choose }) => {
    const note = (want) => page.waitForFunction((want) => new RegExp(want).test(document.getElementById('note').textContent), want);
    state.version = '0.9.1'; await set();
    assert.equal(asked.length, 0, 'nothing is asked before it is chosen');
    for (const [a, want] of [[tag('v0.9.1'), 'newest version, 0.9.1'], [tag('v0.8.12'), 'newest version'], [tag('v0.10.0'), 'Version 0.10.0 is available. You have 0.9.1'], [tag('1.0.0'), 'Version 1.0.0'],
      [tag('v1.0.0 <b>'), 'Couldn’t check'], [tag('v1.0'), 'Couldn’t check'], [tag(undefined, 404), 'Couldn’t check'], [(r) => r.abort(), 'Couldn’t check'], [(r) => r.fulfill({ body: 'null', headers: { 'access-control-allow-origin': '*' } }), 'Couldn’t check']]) {
      answer = a; await choose('Check for updates'); await note(want); await key('Escape');
    }
    assert.equal(asked.length, 9);
    for (const r of asked) {
      assert.equal(`${r.method()} ${r.url()}`, 'GET https://api.github.com/repos/tylerbarna/bumperr/releases/latest');
      const h = await r.allHeaders(); assert.ok(!h.referer && !h.cookie);
    }
    answer = (r) => r.abort(); await choose('Check for updates'); await note('Couldn’t');
    assert.equal(await on(), 'Try again');
    let go; const wait = new Promise((r) => { go = r; });
    answer = async (r) => { await wait; return tag('v0.10.0')(r); };
    await key('Enter'); await note('Asking'); assert.equal(await on(), 'Back'); go(); await note('Version 0.10.0');
    await page.screenshot({ path: 'test-results/menu-update.png' });
    assert.match(await on(), /Open the download page/);
    await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'releases' }, 'no address in it');
    await key('Escape'); assert.equal(await on(), 'Check for updates');
  }, github);
});

test('update now', async () => {
  let asked = 0;
  await open(async ({ page, state, sent, set, on, key, choose }) => {
    const note = () => page.textContent('#note');
    const shown = (l) => page.waitForFunction((l) => document.querySelector('.item.on .label').textContent.startsWith(l), l);
    // As the app does it: a version that was found comes back with the state.
    Object.assign(state, { version: '0.9.1', updatable: true, autocheck: false, due: false }); await set();
    await choose('Check for updates'); await shown('Update now');
    assert.deepEqual(sent.slice(-2), [{ t: 'checked', version: '' }, { t: 'checked', version: '0.10.0' }]);
    state.found = '0.10.0'; await set();
    await page.screenshot({ path: 'test-results/menu-update-now.png' });
    await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'update', version: '0.10.0' });
    state.update = { phase: 'downloading' }; await set(); assert.match(await note(), /^Downloading .* closes and opens again/); assert.equal(await on(), 'Back');
    await page.screenshot({ path: 'test-results/menu-updating.png' });
    await key('Escape'); assert.equal(await on(), 'Check for updates', 'one item more, but the same one is selected');
    await key('Enter'); assert.equal(asked, 1, 'no new question while it downloads');
    state.update = { phase: 'installing' }; await set(); assert.match(await note(), /^Installing/);
    state.update = { phase: 'failed', why: 'The download is damaged, so nothing was changed.' }; await set();
    assert.match(await note(), /damaged/); assert.match(await on(), /^Try again/);
    await page.screenshot({ path: 'test-results/menu-update-failed.png' });
    await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'update', version: '0.10.0' });
    await key('ArrowDown'); assert.match(await on(), /^Open the download page/); await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'releases' });
    await key('ArrowDown', 'ArrowDown'); assert.match(await on(), /^Check automatically/);
    await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'autocheck', on: true });
  }, (page) => page.route((u) => u.hostname !== '127.0.0.1', (r) => { asked++; return r.fulfill({ json: { tag_name: 'v0.10.0' }, headers: { 'access-control-allow-origin': '*' } }); }));
});

test('checking once a day', async () => {
  let asked = 0;
  await open(async ({ page, state, sent, set, key, on }) => {
    Object.assign(state, { version: '0.9.1', updatable: true, autocheck: true, due: true, offline: true }); await set();
    assert.equal(asked, 0, 'not without a connection');
    state.offline = false; await set(); await set();
    while (!sent.some((m) => m.version === '0.10.0')) await page.waitForTimeout(20);
    await set(); await page.waitForTimeout(100); // The app's answer may be late.
    assert.equal(asked, 1); assert.deepEqual(sent.filter((m) => m.t === 'checked').map((m) => m.version), ['', '0.10.0']);
    Object.assign(state, { due: false, found: '0.10.0' }); await set();
    assert.equal(await on(), 'Back to Plex', 'A still goes back'); assert.ok(!sent.some((m) => m.t === 'update'));
    await page.screenshot({ path: 'test-results/menu-found.png' });
    await key('ArrowDown'); assert.equal(await on(), 'Version 0.10.0 is available');
    await key('Enter'); assert.match(await on(), /^Update now/); assert.equal(asked, 1);
  }, (page) => page.route((u) => u.hostname !== '127.0.0.1', (r) => { asked++; return r.fulfill({ json: { tag_name: 'v0.10.0' }, headers: { 'access-control-allow-origin': '*' } }); }));
});

test('problem report', () => open(async ({ page, state, sent, set, key, on, choose }) => {
  await choose('Problem reportTell us what doesn’t work');
  const asked = sent.at(-1);
  assert.equal(asked.t, 'report'); assert.match(asked.engine, /^(Chrome|Edg)\/[\d.]+$/); assert.deepEqual(asked.pads, ['Pad (Vendor: 1 Product: 2)']);
  assert.equal(await on(), 'Back', 'until the app has answered');
  const cell = Array.from({ length: 99 }, (_, y) => Array.from({ length: 99 }, (_, x) => ((x * 7 + y * 3) % 5 < 2 ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
  state.report = { device: 'Windows, Xbox 360 Controller (XInput STANDARD GAMEPAD)', version: '0.2.1 (Windows, Edge 143)', qr: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 99 99"><path d="${cell}"/></svg>`,
    what: `(Please write here what happened.)\n\nSize 100%, full screen on, swap A and B off, phone remote on\nLast problems:${'\n- stop did not work and this line is as long as a line can be, eighty characters.'.repeat(6)}` };
  await set();
  assert.match(await on(), /Open the form here/);
  for (const t of [state.report.device, state.report.version, state.report.what]) assert.ok((await page.textContent('.below')).includes(t));
  const seen = (sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(), l = document.getElementById('list').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; });
  assert.ok(await seen('.qr') && await seen('.item >> nth=1'), 'the code and both items fit');
  await page.screenshot({ path: 'test-results/menu-report.png' });
  await key('Enter'); assert.deepEqual(sent.at(-1), { t: 'openreport' }, 'no address in it');
  const press = async (k, n) => { for (let i = 0; i < n; i++) { await key(k); await page.waitForTimeout(250); } };
  await press('ArrowDown', 8);
  assert.equal(await on(), 'Back'); assert.ok(await seen('.below .text >> nth=2'), 'the end of the text can be reached');
  await page.screenshot({ path: 'test-results/menu-report-end.png' });
  await press('ArrowUp', 8);
  assert.match(await on(), /Open the form here/); assert.ok(await seen('.qr'));
  await key('Escape'); assert.match(await on(), /Problem report/);
}, (page) => page.addInitScript(() => { navigator.getGamepads = () => [null, { id: 'Pad (Vendor: 1 Product: 2)', connected: true, index: 1, mapping: 'standard', axes: [], buttons: [] }]; })));

// Browsers show a page no controller until a button is pressed in it.
test('the first press after the menu opens', async () => {
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
    const page = await browser.newPage();
    const run = (from, to) => page.evaluate(async ([code, from, to]) => {
      const createPads = new Function(`${code}; return createPads;`)();
      let t = 0; const seen = [];
      const pad = (down) => [{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === 0, value: 0 })) }];
      const pads = createPads({ now: () => t, onDown: (n) => seen.push(n) });
      for (; t < 2000; t += 16) pads.step(t < from ? [null] : pad(t < to));
      return seen;
    }, [read('shared/gamepad.js'), from, to]);
    assert.deepEqual(await run(900, 1000), ['a'], 'a new press counts, although the controller was hidden until then');
    assert.deepEqual(await run(0, 900), [], 'a button still held from before does not');
  } finally { await browser?.close(); }
});
