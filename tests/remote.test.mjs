// The real server and the real phone page, talking to each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const PROGRAM = fileURLToPath(new URL(`../target/debug/bumperr${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// A handheld with this computer name.
async function handheld(name) {
  const app = spawn(PROGRAM, { env: { ...process.env, BUMPERR_REMOTE_ONLY: name } });
  const lines = [];
  createInterface({ input: app.stdout }).on('line', (l) => lines.push(l));
  const wait = async (f, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const l = lines.find(f); if (l) return l; await pause(20); } throw new Error(`nothing matched; got ${lines.slice(-5)}`); };
  const port = (await wait((l) => l.startsWith('port'))).split(' ')[1];
  const tell = (s) => app.stdin.write(`${s}\n`);
  const pair = async () => { const n = lines.length; tell('pair'); return (await wait((l) => l.startsWith('secret') && lines.lastIndexOf(l) >= n)).split(' ')[1]; };
  return { app, lines, wait, port, tell, pair, url: `http://127.0.0.1:${port}/` };
}
// In a test 127.0.0.1 is the handheld's number, and test-ally.local its name.
const launch = () => chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: ['--host-resolver-rules=MAP test-ally.local 127.0.0.1'] });
async function open(browser, address, { size = { width: 390, height: 844 }, before } = {}) {
  const c = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile' });
  const p = await c.newPage();
  p.problems = [];
  p.on('console', (m) => { if (m.type() === 'error') p.problems.push(m.text()); });
  p.on('pageerror', (e) => p.problems.push(e.message));
  if (before) await before(p);
  await p.goto(address);
  return p;
}

test('phone remote', async (t) => {
  // Not a name a phone could look up, so this one has only its number.
  const { app, lines, wait, port, tell, pair, url } = await handheld('Test PC');
  const browser = await launch();
  const phone = (hash) => open(browser, url + hash);
  const get = (o) => new Promise((r) => { http.get({ host: '127.0.0.1', port, ...o }, (res) => { res.resume(); r(res); }).on('upgrade', (res, sock) => { sock.destroy(); r(res); }).on('error', () => r({ statusCode: 0 })); });
  let secret, page;
  try {
    await t.test('pairs once and gets its own key', async () => {
      secret = await pair();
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
    await t.test('simple, standard and full', async () => {
      const shown = (p) => p.evaluate(() => [...document.querySelectorAll('#app button')].filter((b) => b.checkVisibility()).map((b) => b.dataset.c || b.id));
      const choose = async (p, name) => { await p.tap('#layout'); await p.tap(`#levels button:has-text("${name}")`); assert.ok(await p.isHidden('#levels')); return shown(p); };
      tell(`state ${JSON.stringify({ player: true, media: true, playing: true, title: 'A Film You Like', sub: '', at: 65, of: 3700, vol: 50, muted: false, field: false, secret: false, pointer: false })}`);
      await page.waitForSelector('#typing', { state: 'hidden' });
      const standard = await shown(page); assert.ok(standard.includes('info') && standard.includes('rew') && !standard.includes('mode') && !standard.includes('tabnext'));
      assert.equal(await page.textContent('[data-c=info][data-in="2"]'), 'Subtitles');
      const all = await choose(page, 'Full');
      assert.deepEqual(['up', 'ok', 'back', 'home', 'search', 'mode', 'tabprev', 'playitem', 'info', 'tabnext', 'prev', 'rew', 'playpause', 'fwd', 'next', 'voldown', 'mute', 'volup', 'stop', 'menu'].filter((c) => !all.includes(c)), []);
      assert.equal(new Set(all).size, all.length, 'nothing twice');
      await page.tap('#mode'); assert.ok(await page.isVisible('#touch'));
      assert.deepEqual((await choose(page, 'Simple')).sort(), ['back', 'down', 'home', 'layout', 'left', 'ok', 'playpause', 'right', 'up', 'voldown', 'volup']);
      // Every layout fits on small and large phones, with a film on.
      for (const [name, file] of [['Simple', 'simple'], ['Standard', 'standard'], ['Full', 'full']]) {
        for (const size of [{ width: 320, height: 568 }, { width: 390, height: 664 }, { width: 430, height: 932 }]) {
          await page.setViewportSize(size); await choose(page, name);
          assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#app button')].filter((b) => b.checkVisibility() && (b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth)).map((b) => b.textContent)), [], `${name} ${size.width}`);
          const over = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight); if (size.height > 600) assert.ok(over <= 0, `${name} is ${over} too high for ${size.height}`);
        }
        await page.setViewportSize({ width: 844, height: 390 }); await page.screenshot({ path: `test-results/phone-wide-${file}.png` });
        await page.setViewportSize({ width: 390, height: 664 }); await page.screenshot({ path: `test-results/phone-${file}.png` });
      }
      // It is kept: here, and in a home screen icon on an iPhone, which has only the address.
      await choose(page, 'Simple'); await page.reload(); await page.waitForSelector('#dot.on'); assert.ok(!(await shown(page)).includes('search'));
      const icon = await phone(new URL(page.url()).search + new URL(page.url()).hash); await icon.waitForSelector('#dot.on'); assert.ok(!(await shown(icon)).includes('search'));
      // A change made in the icon is stronger than its old address.
      const was = icon.url(); await choose(icon, 'Full'); await icon.goto('about:blank'); await icon.goto(was); await icon.waitForSelector('#dot.on'); assert.ok((await shown(icon)).includes('tabnext'));
      await icon.context().close();
      await page.tap('#layout'); await page.screenshot({ path: 'test-results/phone-layout.png' }); await page.tap('#levels button:has-text("Full")');
      await page.setViewportSize({ width: 390, height: 844 });
      assert.deepEqual(page.problems, []);
    });
    await t.test('offers to show Bumperr only while another app covers it', async () => {
      const s = { player: true, media: true, playing: false, title: 'A Film You Like', sub: '', at: 65, of: 3700, vol: 50, muted: false, field: false, secret: false, pointer: false };
      assert.ok(await page.isHidden('#show'));
      tell(`state ${JSON.stringify({ ...s, covered: true })}`); await page.waitForSelector('#show', { state: 'visible' });
      for (const [l, size] of [['1', { width: 390, height: 664 }], ['2', { width: 390, height: 664 }], ['3', { width: 390, height: 844 }], ['3', { width: 844, height: 390 }]]) {
        await page.setViewportSize(size); await page.evaluate((to) => layout(to), l); assert.ok(await page.isVisible('#show'));
        assert.ok(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight) <= 0, `fits in ${l}, ${size.width} wide`); await page.screenshot({ path: `test-results/phone-covered-${l}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.tap('#show'); await wait((l) => l === '{"c":"show"}');
      tell(`state ${JSON.stringify({ ...s, covered: false })}`); await page.waitForSelector('#show', { state: 'hidden' });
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
    await t.test('trying in vain with a removed phone doesn\'t lock it out', async () => {
      for (let i = 0; i < 12; i += 1) { await page.tap('.ok'); await pause(30); }
      assert.match(await page.textContent('#status'), /Not paired/);
      await page.goto(`${url}#${await pair()}`);
      await page.waitForSelector('#dot.on');
    });
    await t.test('turns strangers away', async () => {
      assert.equal((await get({ path: '/' })).statusCode, 200);
      assert.match((await get({ path: '/' })).headers['content-security-policy'], /default-src 'none'/);
      assert.equal((await get({ path: '/', headers: { host: `evil.example:${port}` } })).statusCode, 403, 'other host name');
      assert.equal((await get({ path: '/../Cargo.toml' })).statusCode, 404);
      assert.equal((await get({ path: '/', method: 'POST' })).statusCode, 405);
      const up = (origin) => get({ path: '/ws', headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', ...(origin && { origin }) } });
      assert.equal((await up()).statusCode, 403);
      for (const bad of ['http://evil.example', `http://evil.example:${port}`, `http://test-ally.local.evil.example:${port}`, `http://8.8.8.8:${port}`, `https://127.0.0.1:${port}`, 'http://127.0.0.1', 'http://127.0.0.1:80', `http://test-ally.local:${port}/`, `http://a@test-ally.local:${port}`, 'null']) assert.equal((await up(bad)).statusCode, 403, bad);
      for (const own of [`http://127.0.0.1:${port}`, `http://test-ally.local:${port}`, `http://192.168.1.20:${port}`]) assert.equal((await up(own)).statusCode, 101, own);
      // Guessing is stopped after a few tries.
      const guess = () => new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } }); w.onmessage = (e) => { if (/"n"/.test(e.data)) w.send('{"v":1,"id":"AAAAAAAAAAAA","n":"AAAAAAAAAAAAAAAAAAAAAA","m":"AAAA"}'); else r('no'); }; w.onerror = () => r('blocked'); });
      const got = []; for (let i = 0; i < 12; i += 1) got.push(await guess());
      assert.equal(got[0], 'no'); assert.equal(got.at(-1), 'blocked');
    });
  } finally { await browser.close(); app.stdin.end(); app.kill(); }
});

test('the first press after a while', async (t) => {
  const ally = await handheld('Test PC'), browser = await launch();
  const played = () => ally.lines.filter((l) => l === '{"c":"playpause"}').length;
  // A connection can be cut without the page noticing (dead), or its messages can be kept back (kept).
  // A page of a locked phone is hidden. Everything else is the real page.
  const p = await open(browser, `${ally.url}#${await ally.pair()}`, { before: (q) => q.addInitScript(() => {
    window.port = 0; window.sockets = []; let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.lock = (on) => { hidden = on; document.dispatchEvent(new Event('visibilitychange')); };
    const Real = WebSocket;
    window.WebSocket = class extends Real {
      constructor(u) { super(window.port ? `ws://127.0.0.1:${window.port}/ws` : u); this.unheard = 0; window.sockets.push(this); }
      send(d) { if (this.dead) this.unheard += 1; else super.send(d); }
      set onmessage(f) { super.onmessage = f && ((e) => { if (this.kept) this.kept.push(() => f(e)); else if (!this.dead) f(e); }); }
    };
  }) });
  // Also after a test that failed: starts with a connection that works.
  const ready = async () => { await p.evaluate(() => { if (sockets.at(-1).dead && link) link.end(); if (document.hidden) lock(false); }); await p.waitForFunction(() => link && link.ready && link.sure(), null, { timeout: 5000 }); };
  const once = (what, press) => t.test(`arrives once: ${what}`, async () => { await ready(); const n = played(); await press(); await pause(2300); assert.equal(played() - n, 1); });
  const tap = () => document.querySelector('#pp').dispatchEvent(new PointerEvent('click', { detail: 0 }));
  try {
    await ready(); await p.evaluate(() => { stay = true; });
    ally.tell('state {"player":true,"media":true,"playing":false,"title":"A Film","sub":"","at":65,"of":3700,"vol":50,"muted":false,"field":true,"secret":false,"pointer":false}');
    await p.waitForSelector('#typing:not([hidden])');
    await once('while disconnected', async () => {
      await p.evaluate(() => { lock(true); link.end(); }); await pause(700);
      assert.equal(await p.evaluate(() => link), null, 'a locked phone doesn\'t connect');
      await p.evaluate(`lock(false); (${tap})()`);
    });
    await once('into a dead connection that looks open', async () => {
      await p.evaluate(`lock(true); sockets.at(-1).dead = true; lock(false); (${tap})()`);
    });
    assert.equal(await p.evaluate(() => sockets.at(-2).unheard), 1, 'only the question went there');
    await once('while the connection is in doubt, but works', () => p.evaluate(`lock(true); lock(false); (${tap})()`));
    await once('pressed again because nothing happened', () => p.evaluate(`lock(true); lock(false); (${tap})(); (${tap})()`));
    await once('with a finger', () => p.tap('#pp'));
    await once('without having been locked, while something plays', async () => {
      ally.tell('state {"player":true,"media":true,"playing":true,"title":"A Film","sub":"","at":66,"of":3700,"vol":50,"muted":false,"field":true,"secret":false,"pointer":false}');
      await p.waitForFunction(() => state.playing);
      await p.evaluate(() => { sockets.at(-1).dead = true; }); await pause(3200); await p.evaluate(tap);
    });
    await t.test('an answer from before the phone slept proves nothing', async () => {
      await ready();
      const sure = await p.evaluate(async () => {
        const s = sockets.at(-1), waits = async (n) => { for (let i = 0; i < 300 && s.kept.length < n; i += 1) await new Promise((r) => setTimeout(r, 10)); };
        s.kept = []; link.check(); await waits(1); lock(true); lock(false); await waits(2);
        s.kept.shift()(); const early = link.sure(); s.kept.shift()(); s.kept = null; return [early, link.sure()];
      });
      assert.deepEqual(sure, [false, true]);
    });
    await t.test('is forgotten if it takes too long, but typed text stays', async () => {
      const n = played();
      await p.fill('#text', 'a film');
      await p.evaluate(`port = 1; link.end(); (${tap})()`); await pause(2300);
      await p.evaluate(() => { port = 0; hurry(); }); await ready(); await pause(400);
      assert.equal(played(), n);
      await p.evaluate(() => { lock(true); port = 1; link.end(); lock(false); }); await p.tap('#typing button[type=submit]'); await pause(2300);
      await p.evaluate(() => { port = 0; hurry(); }); await ready(); await pause(400);
      assert.equal(await p.inputValue('#text'), 'a film'); assert.ok(!ally.lines.some((l) => /a film/.test(l)));
      await p.evaluate(() => { lock(true); lock(false); }); await p.tap('#typing button[type=submit]');
      await ally.wait((l) => l === '{"c":"text","s":"a film"}'); assert.equal(await p.inputValue('#text'), '');
    });
    await t.test('holding a button and the touchpad are not kept', async () => {
      await ready();
      assert.equal(await p.evaluate(() => { late = null; lock(true); lock(false); send({ c: 'up', r: true }); send({ c: 'move', dx: 5, dy: 5 }); return late; }), null);
      await pause(500); assert.ok(!ally.lines.some((l) => /"move"|"r":true/.test(l)));
    });
    assert.deepEqual(p.problems.filter((x) => !/ERR_/.test(x)), []);
  } finally { await browser.close(); ally.app.kill('SIGKILL'); }
});

test('finding the handheld again', async (t) => {
  const ally = await handheld('Test-Ally'), other = await handheld('Test-Ally');
  const browser = await launch();
  const named = `http://test-ally.local:${ally.port}/`;
  const on = (p) => p.waitForSelector('#dot.on');
  // Lets a test send the page's connections elsewhere: moved[address] = port.
  const wires = (p) => p.addInitScript(() => { window.moved = {}; const Real = WebSocket; window.WebSocket = class extends Real { constructor(u) { const h = new URL(u).hostname; super(h in window.moved ? `ws://127.0.0.1:${window.moved[h]}/ws` : u); } }; });
  const homeScreen = async (p) => { await wires(p); await p.addInitScript(() => { navigator.standalone = true; }); };
  const says = (p, what) => p.waitForFunction((w) => new RegExp(w).test(document.querySelector('#tip').textContent), what, { timeout: 20000 });
  try {
    await t.test('moves to the name in a normal tab, with its own key', async () => {
      const code = await ally.pair(), p = await open(browser, `${ally.url}?1#${code}`);
      await p.waitForURL((u) => u.href.startsWith(named)); await on(p);
      assert.equal(new URL(p.url()).search, '?1', 'keeps the layout');
      assert.notEqual(new URL(p.url()).hash, `#${code}`);
      await pause(500); assert.ok(p.url().startsWith(named), 'stays there');
      assert.deepEqual(p.problems, []);
      await p.context().close();
    });
    await t.test('doesn\'t move under someone\'s finger', async () => {
      const p = await open(browser, `${ally.url}#${await ally.pair()}`, { before: (q) => q.addInitScript(() => addEventListener('DOMContentLoaded', () => dispatchEvent(new Event('pointerdown')))) });
      await on(p); await pause(3500); assert.ok(p.url().startsWith(ally.url));
      await p.evaluate(() => dispatchEvent(new Event('pointerup')));
      await p.waitForURL((u) => u.href.startsWith(named), { timeout: 8000 }); await on(p);
      await p.context().close();
    });
    await t.test('doesn\'t move if the name is someone else, or an impostor', async () => {
      const stays = async (before) => {
        const p = await open(browser, `${ally.url}#${await ally.pair()}`, { before });
        await on(p); await pause(800);
        assert.ok(p.url().startsWith(ally.url)); await on(p); assert.match(await p.textContent('#tip'), /^Tip/);
        await p.context().close();
      };
      await stays(async (p) => { await wires(p); await p.addInitScript((port) => { window.moved['test-ally.local'] = port; }, other.port); });
      let asked = 0;
      await stays((p) => p.routeWebSocket(/test-ally\.local/, (ws) => { ws.send('{"v":1,"n":"AAAAAAAAAAAAAAAAAAAAAA"}'); ws.onMessage(() => { asked += 1; ws.send('{"ok":1}'); ws.send(Buffer.alloc(80, 7)); }); }));
      assert.equal(asked, 1);
    });
    let icon;
    await t.test('from the home screen it stays, but finds the handheld at its other address', async () => {
      icon = await open(browser, `${ally.url}#${await ally.pair()}`, { before: homeScreen });
      await on(icon); await pause(800); assert.ok(icon.url().startsWith(ally.url));
      // Another handheld got the old number. It doesn't know this phone.
      await icon.evaluate((port) => { good = ''; window.moved['127.0.0.1'] = port; link.end(); }, other.port);
      await icon.waitForFunction(() => link && link.ready);
      assert.equal(await icon.evaluate(() => good), 'test-ally.local');
      await icon.tap('.ok'); await ally.wait((l) => l === '{"c":"ok"}');
      // And back, when the name stops working instead.
      await icon.evaluate((port) => { window.moved = { 'test-ally.local': port }; link.end(); }, other.port);
      await icon.waitForFunction(() => good === '127.0.0.1' && link && link.ready);
      assert.ok(icon.url().startsWith(ally.url));
    });
    await t.test('says that it was closed, at once', async () => {
      const begun = Date.now(), ended = new Promise((r) => { ally.app.on('exit', () => r(Date.now() - begun)); });
      ally.app.stdin.end();
      await says(icon, '^Bumperr was closed');
      assert.ok(Date.now() - begun < 1000); assert.ok(await ended < 500, 'closing isn\'t held up');
      await pause(1500); await says(icon, '^Bumperr was closed');
      await icon.context().close();
    });
    await t.test('tells asleep, not open and offline apart', { skip: process.platform === 'win32' && 'needs signals' }, async () => {
      const p = await open(browser, `${other.url}#${await other.pair()}`, { before: homeScreen });
      await on(p);
      other.app.kill('SIGSTOP');
      await p.evaluate(() => check());
      await says(p, '^No answer');
      other.app.kill('SIGCONT');
      await on(p);
      other.app.kill('SIGKILL');
      await says(p, 'probably on, but');
      await p.context().setOffline(true);
      await says(p, 'has no network');
      assert.equal(await p.textContent('#status'), 'Phone is offline');
    });
  } finally { await browser.close(); for (const h of [ally, other]) h.app.kill('SIGKILL'); }
});
