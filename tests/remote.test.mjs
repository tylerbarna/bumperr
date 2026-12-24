// The real server and the real phone page, talking to each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

test('phone remote', async (t) => {
  const app = spawn(fileURLToPath(new URL(`../target/debug/plex-for-handhelds${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url)), { env: { ...process.env, PFH_REMOTE_ONLY: '1' } });
  const lines = [];
  createInterface({ input: app.stdout }).on('line', (l) => lines.push(l));
  const wait = async (f, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const l = lines.find(f); if (l) return l; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`nothing matched; got ${lines.slice(-5)}`); };
  const port = (await wait((l) => l.startsWith('port'))).split(' ')[1];
  const url = `http://127.0.0.1:${port}/`;
  const tell = (s) => app.stdin.write(`${s}\n`);
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  const phone = async (hash, size = { width: 390, height: 844 }) => {
    const c = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile' });
    const p = await c.newPage();
    p.problems = [];
    p.on('console', (m) => { if (m.type() === 'error') p.problems.push(m.text()); });
    p.on('pageerror', (e) => p.problems.push(e.message));
    await p.goto(url + hash);
    return p;
  };
  const get = (o) => new Promise((r) => { http.get({ host: '127.0.0.1', port, ...o }, (res) => { res.resume(); r(res); }).on('error', () => r({ statusCode: 0 })); });
  let secret, page;
  try {
    await t.test('pairs once and gets its own key', async () => {
      tell('pair'); secret = (await wait((l) => l.startsWith('secret'))).split(' ')[1];
      page = await phone(`#${secret}`);
      await page.waitForSelector('#dot.on');
      assert.match(await wait((l) => l.startsWith('paired')), /Android phone$/);
      const own = await page.evaluate(() => location.hash.slice(1));
      assert.notEqual(own, secret);
      const thief = await phone(`#${secret}`);
      await thief.waitForSelector('#dot.off');
      assert.match(await thief.textContent('#status'), /Not paired/);
      await page.reload(); await page.waitForSelector('#dot.on');
      // A home screen icon on an iPhone: same address, empty storage.
      const icon = await phone(`#${own}`); await icon.waitForSelector('#dot.on'); await icon.context().close(); await thief.context().close();
      assert.deepEqual(page.problems, []);
    });
    await t.test('sends commands, with repeat while held', async () => {
      await page.tap('.ok'); await wait((l) => l === '{"c":"ok"}');
      const b = await page.locator('#pad').boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + 20); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
      assert.ok(lines.filter((l) => l === '{"c":"up","r":true}').length >= 2);
      const n = lines.length; await page.waitForTimeout(300); assert.equal(lines.length, n, 'stops when let go');
      await page.tap('#menu'); await wait((l) => l === '{"c":"menu"}');
      await page.tap('#pp'); await wait((l) => l === '{"c":"playpause"}');
    });
    await t.test('shows what is playing, seeks and types', async () => {
      const s = { player: true, media: true, playing: true, title: 'A <b>Test</b> Film', sub: '', at: 65, of: 3700, vol: 50, muted: false, field: true, secret: true, pointer: false };
      tell(`state ${JSON.stringify(s)}`);
      await page.waitForSelector('#now:not([hidden])');
      assert.equal(await page.textContent('#title'), s.title, 'shown as text, not as markup');
      assert.equal(await page.textContent('#at'), '1:05'); assert.equal(await page.textContent('#of'), '1:01:40');
      assert.equal(await page.getAttribute('#text', 'type'), 'password');
      tell(`state ${JSON.stringify({ ...s, title: 'A Film You Like', secret: false })}`); await page.waitForFunction(() => /Like/.test(document.querySelector('#title').textContent));
      await page.screenshot({ path: 'test-results/phone.png' });
      await page.fill('#text', 'pä ss'); await page.tap('#typing button[type=submit]');
      await wait((l) => l === '{"c":"text","s":"pä ss"}');
      await page.evaluate(() => { const e = document.querySelector('#seek'); e.value = 1200; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); });
      await wait((l) => l === '{"c":"seekto","to":1200.0}');
    });
    await t.test('touchpad moves, clicks', async () => {
      await page.tap('#mode');
      const b = await page.locator('#touch').boundingBox();
      await page.mouse.move(b.x + 50, b.y + 50); await page.mouse.down(); await page.mouse.move(b.x + 120, b.y + 60, { steps: 5 }); await page.mouse.up();
      assert.match(await wait((l) => l.startsWith('{"c":"move"')), /"dx":\d/);
      await page.touchscreen.tap(b.x + 60, b.y + 60); await wait((l) => l === '{"c":"click"}');
      await page.screenshot({ path: 'test-results/phone-touch.png' });
      await page.setViewportSize({ width: 844, height: 390 }); await page.tap('#mode'); await page.screenshot({ path: 'test-results/phone-wide.png' });
    });
    await t.test('a removed phone is cut off at once', async () => {
      tell(`forget ${(await page.evaluate(() => location.hash.slice(1))).split('.')[0]}`);
      await page.waitForSelector('#dot.off');
      await page.waitForFunction(() => /Not paired/.test(document.querySelector('#status').textContent));
    });
    await t.test('turns strangers away', async () => {
      assert.equal((await get({ path: '/' })).statusCode, 200);
      assert.match((await get({ path: '/' })).headers['content-security-policy'], /default-src 'none'/);
      assert.equal((await get({ path: '/', headers: { host: `evil.example:${port}` } })).statusCode, 403, 'other host name');
      assert.equal((await get({ path: '/../Cargo.toml' })).statusCode, 404);
      assert.equal((await get({ path: '/', method: 'POST' })).statusCode, 405);
      const up = (origin) => get({ path: '/ws', headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', ...(origin && { origin }) } });
      assert.equal((await up('http://evil.example')).statusCode, 403, 'another web page');
      assert.equal((await up()).statusCode, 403);
      // Guessing is stopped after a few tries.
      const guess = () => new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } }); w.onmessage = (e) => { if (/"n"/.test(e.data)) w.send('{"v":1,"id":"AAAAAAAAAAAA","n":"AAAAAAAAAAAAAAAAAAAAAA","m":"AAAA"}'); else r('no'); }; w.onerror = () => r('blocked'); });
      const got = []; for (let i = 0; i < 12; i += 1) got.push(await guess());
      assert.equal(got[0], 'no'); assert.equal(got.at(-1), 'blocked');
    });
  } finally { await browser.close(); app.stdin.end(); app.kill(); }
});
