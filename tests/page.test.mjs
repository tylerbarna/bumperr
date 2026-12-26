// The controller engine, tested in a real browser on the mock page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { start } from './rig.mjs';
import { pageScript } from './build.mjs';

const MOCK = new URL('./mock.html', import.meta.url).href;
const id = async (r) => (await r.ring())?.id;
// Plays the film, and waits until it really does: that takes a while on a small machine.
const play = async (r, press = () => r.pad('a')) => {
  await press();
  await r.page.waitForFunction(() => { const v = document.querySelector('#player video'); return v && v.readyState > 2 && !v.paused && v.currentTime > 0.05; });
  await r.page.waitForTimeout(300);
};
const seq = async (r, names) => { for (const n of names.split(' ')) await r.pad(n); };

test('controller engine', { concurrency: process.env.CI ? 2 : 5 }, async (t) => {
  // ONLY='some words' runs just the tests with that in their name.
  const it = (name, hash, opts, fn) => t.test(name, { skip: !new RegExp(process.env.ONLY || '').test(name) }, async () => {
    const r = await start(`${MOCK}${opts.changed ? '?v=changed' : ''}${hash}`, opts);
    try { await r.page.waitForTimeout(250); await fn(r, () => r.page.evaluate(() => window.events)); } catch (e) {
      const seen = await r.page.evaluate(() => JSON.stringify({ events: window.events, videos: [...document.querySelectorAll('video')].map((v) => [v.paused, v.currentTime, v.readyState]) })).catch(() => '');
      e.message += `\nThe page then: ${seen}\nThe app last sent: ${r.log.slice(-12).map((m) => JSON.stringify(m)).join(' ')}`; throw e;
    } finally { await r.browser.close(); }
  });

  await Promise.all([
    it('moves between posters, rows and the sidebar', '#!/', {}, async (r) => {
      await r.pad('down'); assert.equal(await id(r), 'c0-0');
      await seq(r, 'right right'); assert.equal(await id(r), 'c0-2');
      await r.pad('down'); assert.equal(await id(r), 'c1-2', 'poster to poster, not the heading');
      await r.pad('up'); assert.equal(await id(r), 'c0-2');
      await seq(r, 'left left'); assert.equal(await id(r), 'c0-0');
      await r.pad('left'); assert.match(await id(r), /^s-/, 'the sidebar is left of the first poster');
      await r.pad('right'); assert.match(await id(r), /^c/);
      await r.pad('down'); assert.equal(await id(r), 'c1-0');
      await r.pad('up'); assert.equal(await id(r), 'h1', 'a heading right above stays reachable');
    }),
    it('goes far along a list that is built while scrolling', '#!/', {}, async (r) => {
      await seq(r, 'down down');
      await r.pad('right', { hold: 3500, after: 500 });
      const far = +(await id(r)).split('-')[1];
      assert.ok(far > 15, `got to ${far}`);
      await r.pad('right'); assert.equal(await id(r), `c1-${far + 1}`);
    }),
    it('opens a page with the item itself, starts on Play, and comes back to it', '#!/', {}, async (r, ev) => {
      await seq(r, 'down down right'); assert.equal(await id(r), 'c1-1');
      await r.page.waitForTimeout(500);
      await r.pad('a', { after: 1600 });
      assert.ok(r.log.some((m) => m.k === 'click'), 'a real click, although the mouse was already there');
      assert.equal(await r.page.evaluate(() => location.hash), '#!/item/c1-1');
      assert.deepEqual(await ev(), [], 'must not press the play or select button on the poster');
      assert.equal(await id(r), 'mainplay');
      await r.pad('b', { after: 1600 });
      assert.equal(await id(r), 'c1-1');
    }),
    it('X plays and Y opens the menu, which keeps the focus until B', '#!/', {}, async (r, ev) => {
      await seq(r, 'down right');
      await r.pad('y', { after: 900 });
      assert.deepEqual(await ev(), ['more c0-1']);
      assert.equal(await id(r), 'm0');
      await seq(r, 'down down down'); assert.equal(await id(r), 'm2', 'stays inside the menu');
      await r.pad('b', { after: 700 });
      assert.equal(await r.page.evaluate(() => !!document.querySelector('#pop')), false);
      await r.page.waitForTimeout(300);
      await r.pad('x', { after: 900 });
      assert.equal((await ev()).at(-1), 'play c0-1');
      assert.equal(r.log.filter((m) => m.k === 'click').length, 2, 'real clicks, not scripted ones');
    }),
    ...['right', 'left'].map((side) => it(`a second menu on the ${side}, and the way back`, '#!/', {}, async (r, ev) => {
      const other = side === 'right' ? 'left' : 'right', there = () => r.page.evaluate(() => !!document.querySelector('#sub'));
      await r.page.evaluate((s) => { window.nested = s; }, side);
      await seq(r, 'down right right'); await r.pad('y', { after: 900 });
      await seq(r, 'down down'); await r.pad('down', { after: 900 });
      assert.ok(await there()); assert.equal(await id(r), 'm3', 'opening it does not move the ring');
      await r.pad('up', { after: 600 }); assert.equal(await id(r), 'm2'); assert.ok(!await there());
      await r.pad('down', { after: 900 }); await r.pad(side, { after: 600 }); assert.equal(await id(r), 'n0');
      await seq(r, 'down down'); assert.equal(await id(r), 'n1', 'up and down stay in it');
      await r.pad(other, { after: 700 }); assert.equal(await id(r), 'm3'); assert.ok(await there());
      await r.pad('up', { after: 500 }); assert.equal(await id(r), 'm2', 'the first menu works as before');
      await r.pad('down', { after: 900 }); await r.pad('a', { after: 900 }); assert.equal(await id(r), 'n0', 'A goes in as well');
      await r.pad('b', { after: 700 }); assert.equal(await id(r), 'm3', 'B goes back one menu');
      await r.pad(side, { after: 600 }); await r.pad('down'); await r.pad('a', { after: 700 });
      assert.deepEqual((await ev()).slice(1), ['sub Two']);
      await r.pad('y', { after: 900 }); assert.match(await id(r), /^m/); await r.pad('b', { after: 700 });
      assert.equal(await r.page.evaluate(() => !!document.querySelector('#pop')), false, 'B closes the first menu');
    })),
    it('tiles that cover themselves with a play button on hover', '#!/tv', {}, async (r, ev) => {
      await r.pad('down', { after: 600 }); assert.equal(await id(r), 'ch0');
      await r.pad('right', { after: 20 }); await r.pad('left', { after: 600 });
      assert.equal(await id(r), 'ch0', 'a hovered tile can still be reached');
      await r.pad('right', { after: 600 }); await r.pad('x', { after: 700 });
      assert.deepEqual((await ev()).slice(0, 1), ['channel 1']);
    }),
    it('LB and RB switch tabs', '#!/library', {}, async (r) => {
      await r.pad('rb', { after: 900 }); assert.equal(await r.page.evaluate(() => location.hash), '#!/tab/1');
      await r.pad('rb', { after: 900 }); assert.equal(await r.page.evaluate(() => location.hash), '#!/tab/2');
      await r.pad('lb', { after: 900 }); assert.equal(await r.page.evaluate(() => location.hash), '#!/tab/1');
    }),
    it('tiles without links work (choosing a user)', '#!/users', {}, async (r, ev) => {
      await seq(r, 'down right'); assert.equal(await id(r), 'u1');
      await r.pad('a'); assert.deepEqual(await ev(), ['user Two']);
    }),
    it('settings: drop-down, tick box, keyboard and password', '#!/settings', {}, async (r, ev) => {
      for (let i = 0; i < 4 && await id(r) !== 'lang'; i += 1) await r.pad(i ? 'up' : 'down');
      await r.pad('a'); assert.equal((await r.sheet()).list, true);
      await seq(r, 'down down a'); assert.deepEqual(await ev(), ['lang Welsh']);
      await seq(r, 'down a'); assert.equal(await r.page.evaluate(() => document.querySelector('#chk').checked), true);
      await seq(r, 'down a'); assert.equal((await r.sheet()).keys, true);
      await seq(r, 'a right a y x b');
      assert.equal(await r.page.evaluate(() => document.querySelector('#name').value), 'qw');
      await r.page.waitForTimeout(400);
      await seq(r, 'down a a');
      assert.equal(await r.page.evaluate(() => document.querySelector('#pw').value.length), 1);
      assert.equal(await r.page.evaluate(() => window.__ui.querySelector('.echo').textContent), '•', 'passwords are not shown');
    }),
    it('player: pause, seek, controls, subtitles, leave', '#!/item/x', {}, async (r, ev) => {
      const v = (k) => r.page.evaluate((p) => window.video[p], k);
      await r.pad('down'); await play(r);
      await r.pad('a'); assert.equal(await v('paused'), true);
      await r.pad('a'); assert.equal(await v('paused'), false);
      // Left and right only choose a place. A goes there.
      const bar = () => r.page.evaluate(() => window.__ui.querySelector('.scrub.on b')?.textContent || null), near = async (s) => { const t = await v('currentTime'); assert.ok(Math.abs(t - s) < 6, `at ${t}, not ${s}`); };
      await r.page.evaluate(() => { window.video.currentTime = 100; });
      await seq(r, 'right right left right'); await near(100); assert.match(await bar(), /^2:0\d\+0:(19|20)$/); await r.page.screenshot({ path: 'test-results/scrub.png' });
      await r.pad('a'); await near(120); assert.equal(await bar(), null); assert.equal(await v('paused'), false);
      await seq(r, 'left left b'); await near(120); assert.equal(await bar(), null); assert.equal(await v('isConnected'), true, 'B only cancels');
      await r.pad('left', { after: 2900 }); await near(113); assert.equal(await bar(), null, 'waiting is enough');
      await r.pad('b'); assert.equal(await v('isConnected'), true, 'B a little too late');
      // The stick: a light push does nothing, a firm one shows the bar first.
      const stick = async (x, ms) => { await r.page.evaluate((n) => { window.__pad.axes[0] = n; }, x); await r.page.waitForTimeout(ms); await r.page.evaluate(() => { window.__pad.axes[0] = 0; }); await r.page.waitForTimeout(100); };
      await stick(0.7, 500); assert.equal(await bar(), null);
      await stick(1, 150); assert.match(await bar(), /^\d:\d\d$/); await r.page.waitForTimeout(2700); await near(117);
      await stick(1, 1200); await r.pad('a'); assert.ok(await v('currentTime') > 150, 'holding goes on');
      assert.equal(await r.ring(), null, 'nothing over the picture while watching');
      await r.pad('down', { after: 700 }); assert.ok(['pp', 'stop'].includes(await id(r)));
      for (let i = 0; i < 3 && await id(r) !== 'set'; i += 1) await r.pad('right');
      await r.pad('a', { after: 900 });
      await r.pad('up'); assert.equal(await id(r), 'subs');
      await seq(r, 'a down a'); assert.ok((await ev()).includes('subs English'));
      await r.pad('b'); await r.pad('b', { after: 900 });
      assert.equal(await r.page.evaluate(() => !!document.querySelector('video')), false, 'leaves although shortcuts are blocked');
      assert.equal(r.log.state.player, false);
    }),
    ...['', ', also if Plex’s own way is gone'].map((how) => it(`another app in front pauses${how}`, '#!/item/x', { changed: !!how }, async (r) => {
      const v = (k) => r.page.evaluate((p) => window.video[p], k), away = async () => { await r.cmd({ c: 'away' }); await r.page.waitForTimeout(900); };
      await away(); assert.equal(await r.page.evaluate(() => !!document.querySelector('video')), false, 'nothing to pause');
      // Music goes on, also in a video element without a picture.
      if (!how) { await r.page.evaluate(() => { const m = document.createElement('video'); m.id = 'music'; m.src = wav; m.loop = true; m.style.cssText = 'position:fixed;width:40px;height:20px'; document.body.append(m); return m.play(); }); await away(); assert.equal(await r.page.evaluate(() => { const m = document.querySelector('#music'), was = m.paused; m.remove(); return was; }), false); }
      await r.pad('down'); await play(r);
      // Bumperr's own menu is no other app.
      await r.cmd({ c: 'pause', on: true }); await r.page.waitForTimeout(500); assert.equal(await v('paused'), false);
      await r.cmd({ c: 'pause', on: false }); await r.page.waitForTimeout(300); assert.equal(await v('paused'), false);
      await seq(r, 'right right'); const at = await v('currentTime');
      await away(); assert.equal(await v('paused'), true); assert.ok(await v('currentTime') < at + 3, 'and doesn’t jump');
      await away(); assert.equal(await v('paused'), true, 'never starts it');
      await r.pad('a'); assert.equal(await v('paused'), false);
    })),
    it('shows Plex\'s own pictures while choosing a place', '#!/item/x', {}, async (r, ev) => {
      const shot = () => r.page.evaluate(() => decodeURIComponent(window.__ui.querySelector('.scrub.on .shot img')?.src || '').match(/>(\d+)</)?.[1] ?? null);
      await r.page.evaluate(() => { window.pictures = true; });
      await r.pad('down'); await play(r); await r.page.evaluate(() => { window.video.currentTime = 200; });
      await r.pad('right', { hold: 900, after: 400 }); const first = +await shot(), to = await r.page.evaluate(() => window.__ui.querySelector('.scrub b').firstChild.textContent);
      const [m, s] = to.split(':').map(Number); assert.ok(Math.abs(first - (m * 60 + s)) <= 2, `picture of ${first} at ${to}`);
      await r.page.screenshot({ path: 'test-results/scrub-picture.png' });
      await r.pad('left', { after: 500 }); assert.ok(Math.abs(+await shot() - first + 10) <= 2, 'follows');
      await r.pad('b', { after: 500 }); assert.equal(await shot(), null); assert.ok(await r.page.evaluate(() => window.video.currentTime) < 215);
      // Pictures that don't load: no empty frame, and choosing works the same.
      await r.page.evaluate(() => { window.pictures = 'broken'; window.video.currentTime = 200; });
      await seq(r, 'right right'); await r.page.waitForTimeout(400);
      assert.equal(await r.page.evaluate(() => !!window.__ui.querySelector('.scrub.on') && !window.__ui.querySelector('.shot')), true);
      await r.pad('a'); assert.ok(Math.abs(await r.page.evaluate(() => window.video.currentTime) - 221) < 5);
      // A video that never gets there: Plex's own bar is clicked, once.
      await r.page.evaluate(() => { window.video.currentTime = 200; }); await r.page.waitForTimeout(300);
      await r.page.evaluate(() => { Object.defineProperty(window.video, 'seeking', { get: () => true }); });
      await seq(r, 'right right a'); await r.page.waitForTimeout(5000);
      const bar = (await ev()).filter((e) => /^bar/.test(e)); assert.equal(bar.length, 1); assert.ok(Math.abs(+bar[0].slice(4) - 221) <= 3, bar[0]);
    }),
    it('Y opens the subtitles, LB and RB the other choices', '#!/item/x', {}, async (r, ev) => {
      const panel = () => r.page.evaluate(() => !!document.querySelector('#panel'));
      await r.pad('down'); await play(r); await r.page.evaluate(() => { window.likePlex = true; });
      await r.pad('y', { after: 1800 }); assert.equal(await id(r), 'subtitlesStream0');
      await seq(r, 'down a'); await r.page.waitForTimeout(1500);
      assert.equal((await ev()).at(-1), 'subtitlesStream English'); assert.equal(await panel(), false, 'closes the panel again'); assert.equal(await r.ring(), null);
      await r.pad('y', { after: 1800 }); await r.pad('rb', { after: 1200 }); assert.equal(await id(r), 'audioStream0');
      await r.pad('b', { after: 2000 }); assert.equal(await panel(), false);
      assert.equal(await r.page.evaluate(() => window.video.paused), false, 'the film goes on');
      await r.pad('a'); assert.equal(await r.page.evaluate(() => window.video.paused), true, 'and the buttons do what they did');
      // An ordinary drop-down instead.
      await r.page.evaluate(() => { window.likePlex = false; }); await r.pad('y', { after: 1800 }); assert.equal((await r.sheet()).list, true);
      await seq(r, 'down a'); await r.page.waitForTimeout(1200); assert.ok((await ev()).includes('subs English')); assert.equal(await panel(), false);
    }),
    it('redesign: Y shows the controls if the choices can’t be found', '#!/item/x', { changed: true }, async (r) => {
      await r.pad('down'); await play(r); await r.pad('y', { after: 2600 }); assert.ok(await r.ring());
    }),
    it('changed buttons and vibration', '#!/item/x', {}, async (r) => {
      const v = (k) => r.page.evaluate((p) => window.video[p], k);
      await r.page.evaluate(() => { window.taps = 0; window.__pad.vibrationActuator = { playEffect: async () => { window.taps += 1; } }; });
      await r.pad('down'); await seq(r, 'right right right right'); assert.equal(await r.page.evaluate(() => window.taps), 0, 'off until it is turned on');
      await r.cmd({ c: 'config', swapAB: false, vibrate: true, buttons: { x: 'mute', lb: 'none', rb: 'playpause' } });
      await r.pad('right'); assert.equal(await r.page.evaluate(() => window.taps), 1);
      await seq(r, 'left left left left'); await play(r, () => r.page.evaluate(() => { document.querySelector('#mainplay').click(); }));
      await r.pad('x'); assert.equal(await v('muted'), true); assert.equal(await v('paused'), false);
      await r.pad('rb'); assert.equal(await v('paused'), true); const at = await v('currentTime');
      await r.pad('lb'); assert.equal(await v('currentTime'), at);
      // A phone's buttons stay as they are labeled.
      await r.cmd({ c: 'playitem' }); await r.page.waitForTimeout(300); assert.equal(await v('paused'), false);
    }),
    it('A takes an offer such as Skip intro, but only while playing', '#!/item/x', {}, async (r, ev) => {
      await r.pad('down'); await r.pad('a', { after: 4500 });
      await r.page.evaluate(() => window.offer()); await r.pad('a', { after: 600 });
      assert.equal((await ev()).at(-1), 'skipped'); assert.equal(await r.page.evaluate(() => window.video.paused), false);
      await r.pad('a', { after: 4300 }); assert.equal(await r.page.evaluate(() => window.video.paused), true);
      await r.pad('a'); assert.equal(await r.page.evaluate(() => window.video.paused), false);
      assert.equal(await r.page.evaluate(() => location.hash), '#!/item/x');
    }),
    it('right stick: pointer, scrolling and back to the ring', '#!/', {}, async (r) => {
      await r.pad('r3');
      const x0 = await r.page.evaluate(() => new DOMMatrix(window.__ui.querySelector('.dot').style.transform).e);
      await r.axes([1, 0, 0, 0], 400);
      assert.ok(await r.page.evaluate(() => new DOMMatrix(window.__ui.querySelector('.dot').style.transform).e) > x0 + 80);
      await r.axes([0, 0, 0, 1], 400);
      assert.ok(await r.page.evaluate(() => document.querySelector('#main').scrollTop) > 100);
      await r.pad('down'); assert.ok(await r.ring());
    }),
    it('View opens search with the keyboard', '#!/', {}, async (r) => {
      await r.pad('view', { after: 700 }); await r.pad('a');
      assert.equal(await r.page.evaluate(() => document.querySelector('#search').value), 'q');
    }),
    it('the phone can type into a field but never trigger shortcuts', '#!/settings', {}, async (r) => {
      await r.cmd({ c: 'text', s: 'x' }); await r.page.waitForTimeout(150);
      assert.equal(r.log.some((m) => m.t === 'text'), false);
      await r.page.click('#name'); await r.cmd({ c: 'text', s: 'Hello you' }); await r.page.waitForTimeout(500);
      assert.equal(await r.page.evaluate(() => document.querySelector('#name').value), 'Hello you');
    }),
    it('display scaling is measured and corrected', '#!/', { zoom: 1.5 }, async (r) => {
      await seq(r, 'down right'); await r.pad('a', { after: 900 });
      assert.equal(await r.page.evaluate(() => location.hash), '#!/item/c0-1');
    }),
    it('tells the server its name, and changes nothing else', '#!/', {}, async (r) => {
      const seen = [];
      await r.page.route('https://server.test/**', (route) => { const q = route.request(); if (q.method() === 'GET') seen.push([q.url().split('server.test/')[1], q.headers()['x-plex-device-name'], q.headers()['x-plex-product']]); route.fulfill({ body: 'ok', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); });
      await r.page.evaluate(async () => {
        const ask = (url, headers = {}) => new Promise((done) => { const x = new XMLHttpRequest(); x.open('GET', new URL(url, 'https://server.test/')); for (const k in headers) x.setRequestHeader(k, headers[k]); x.onloadend = done; x.send(); });
        await ask('a?X-Plex-Product=Plex%20Web&X-Plex-Device-Name=Chrome&X-Plex-Token=t%26u#x');
        await ask('b?q=Chrome'); await ask('c', { 'X-Plex-Device-Name': 'Chrome', 'X-Plex-Product': 'Plex Web' });
      });
      assert.deepEqual(seen, [['a?X-Plex-Product=Plex%20Web&X-Plex-Device-Name=Bumperr&X-Plex-Token=t%26u', undefined, undefined], ['b?q=Chrome', undefined, undefined], ['c', 'Bumperr', 'Plex Web']]);
    }),
    it('works without real input events', '#!/', { real: false }, async (r) => {
      await seq(r, 'down right'); await r.pad('a', { after: 1200 });
      assert.equal(await r.page.evaluate(() => location.hash), '#!/item/c0-1');
    }),
    it('redesign: menus and going back still work', '#!/', { changed: true }, async (r, ev) => {
      await seq(r, 'down down'); assert.equal(await id(r), 'c1-0');
      await r.pad('x', { after: 1100 }); assert.deepEqual((await ev()).slice(0, 1), ['play c1-0']);
      const v = (k) => r.page.evaluate((p) => window.video[p], k);
      await r.pad('a', { after: 2200 }); assert.equal(await v('paused'), true);
      await r.pad('a', { after: 900 }); assert.equal(await v('paused'), false);
      const before = await v('currentTime');
      await seq(r, 'right right right'); await r.pad('a', { after: 900 }); assert.ok(await v('currentTime') > before + 25);
      await r.pad('b', { after: 3500 }); assert.equal(await r.page.evaluate(() => !!document.querySelector('video')), false);
      assert.match(r.page.url(), /mock.html/, 'still on the site');
    }),
    it('a sign-in form in a frame', '#!/signin', {}, async (r, ev) => {
      const inside = (f) => r.page.evaluate(f);
      await seq(r, 'down down'); await r.pad('a', { after: 700 }); assert.deepEqual(await ev(), ['email']);
      assert.ok(r.log.some((m) => m.k === 'click'), 'with real clicks');
      await r.pad('down'); await r.pad('a', { after: 600 }); assert.equal((await r.sheet()).keys, true);
      await seq(r, 'a right a');
      assert.equal(await inside(() => window.frame.contentDocument.querySelector('#mail').value), 'qw');
      assert.equal(await inside(() => window.__ui.querySelector('.echo').textContent), 'qw');
      await r.pad('b', { after: 700 });
      await r.cmd({ c: 'text', s: 'x' }); assert.equal(r.log.filter((m) => m.t === 'text').length, 2);
    }),
    it('back never leaves the site', '#!/', {}, async (r) => {
      await seq(r, 'b b b'); assert.match(r.page.url(), /mock.html/);
    }),
    it('home: hold B, and the menu button', '#!/settings', {}, async (r) => {
      await r.pad('menu'); assert.ok(r.log.some((m) => m.t === 'menu'));
      await r.pad('l3', { after: 600 }); assert.equal(await r.page.evaluate(() => location.hash), '#!/');
    }),
  ]);
});

// Playwright makes every page believe that it has the focus, so this one talks
// to the browser without it.
test('the controller works after a frame with the focus is gone', { skip: !!process.env.ONLY }, async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: ['--remote-debugging-port=9457'] });
  try {
    const target = await (await fetch(`http://127.0.0.1:9457/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map();
    await new Promise((r) => { socket.onopen = r; });
    socket.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
    const call = (method, params = {}) => new Promise((r) => { const id = waiting.size + 1; waiting.set(id, r); socket.send(JSON.stringify({ id, method, params })); });
    const js = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const until = async (expression) => { for (let i = 0; i < 60; i += 1) { if (await js(expression)) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`never true: ${expression}`); };
    const pad = async (i) => { for (const on of [true, false]) { await js(`__pad.buttons[${i}] = { pressed: ${on}, value: ${+on} }`); await new Promise((r) => setTimeout(r, on ? 120 : 500)); } };
    await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', { source: `if (window === top) { window.__pad = { index: 0, connected: true, mapping: 'standard', id: 'test', buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] }; navigator.getGamepads = () => [window.__pad]; ${pageScript()} }` });
    await call('Page.navigate', { url: `${MOCK}#!/signin` });
    await until('!!window.frame?.contentDocument?.querySelector("#email")');
    const [x, y] = JSON.parse(await js('(() => { const f = frame.getBoundingClientRect(), r = frame.contentDocument.querySelector("#email").getBoundingClientRect(); return JSON.stringify([f.left + r.left + 20, f.top + r.top + 20]); })()'));
    for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await until('document.activeElement === frame && document.hasFocus()');
    await new Promise((r) => setTimeout(r, 600));
    await js('frame.remove(); location.hash = "#!/users"');
    await new Promise((r) => setTimeout(r, 1500));
    await pad(12); await pad(15); await pad(0);
    assert.match(await js('events.join()'), /user (One|Two)/);
    socket.close();
  } finally { await browser.close(); }
});
