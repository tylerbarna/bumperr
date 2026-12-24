// The app's own menu, with a stand-in for the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { read } from './build.mjs';

test('menu', async () => {
  const files = { '/': ['menu/index.html', 'text/html'], '/menu.css': ['menu/menu.css', 'text/css'], '/menu.js': ['menu/menu.js', 'text/javascript'], '/gamepad.js': ['shared/gamepad.js', 'text/javascript'] };
  const web = createServer((q, r) => { const f = files[q.url]; if (!f) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': f[1], 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:" }).end(read(f[0])); });
  await new Promise((r) => { web.listen(0, '127.0.0.1', r); });
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 560, height: 720 } });
    const sent = [], problems = [];
    page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) problems.push(m.text()); });
    const state = { version: '0.0', zoom: 100, fullscreen: true, swap: false, offline: false, remote: { on: false, failed: false, byname: false, network: true, pair: null, pairing: false, phones: [] } };
    await page.exposeFunction('__host', (s) => { sent.push(JSON.parse(s)); });
    await page.addInitScript(() => { window.ipc = { postMessage: (s) => window.__host(s) }; });
    await page.goto(`http://127.0.0.1:${web.address().port}/`);
    await page.waitForFunction(() => window.menuState);
    const set = () => page.evaluate((s) => window.menuState(s), state);
    const key = async (...ks) => { for (const k of ks) await page.keyboard.press(k); };
    const on = () => page.textContent('.item.on .label');
    await set(); assert.equal(await on(), 'Back to Plex');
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
    assert.deepEqual(problems, []);
  } finally { await browser.close(); web.close(); }
});

// Browsers show a page no controller until a button is pressed in it.
test('the first press after the menu opens', async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  try {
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
  } finally { await browser.close(); }
});
