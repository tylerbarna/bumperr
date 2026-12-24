// The controller engine, tested in a real browser on the mock page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './rig.mjs';

const MOCK = new URL('./mock.html', import.meta.url).href;
const id = async (r) => (await r.ring())?.id;
const seq = async (r, names) => { for (const n of names.split(' ')) await r.pad(n); };

test('controller engine', { concurrency: 5 }, async (t) => {
  const it = (name, hash, opts, fn) => t.test(name, async () => {
    const r = await start(`${MOCK}${opts.changed ? '?v=changed' : ''}${hash}`, opts);
    try { await r.page.waitForTimeout(250); await fn(r, () => r.page.evaluate(() => window.events)); } finally { await r.browser.close(); }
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
      await r.pad('down'); await r.pad('a', { after: 900 });
      await r.pad('a'); assert.equal(await v('paused'), true);
      await r.pad('a'); assert.equal(await v('paused'), false);
      await r.pad('right'); assert.ok(await v('currentTime') > 29);
      await r.pad('left'); assert.ok(await v('currentTime') < 29);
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
    it('Y opens the subtitles, LB and RB the other choices', '#!/item/x', {}, async (r, ev) => {
      const panel = () => r.page.evaluate(() => !!document.querySelector('#panel'));
      await r.pad('down'); await r.pad('a', { after: 900 }); await r.page.evaluate(() => { window.likePlex = true; });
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
      await r.pad('down'); await r.pad('a', { after: 900 }); await r.pad('y', { after: 2600 }); assert.ok(await r.ring());
    }),
    it('changed buttons and vibration', '#!/item/x', {}, async (r) => {
      const v = (k) => r.page.evaluate((p) => window.video[p], k);
      await r.page.evaluate(() => { window.taps = 0; window.__pad.vibrationActuator = { playEffect: async () => { window.taps += 1; } }; });
      await r.pad('down'); await seq(r, 'right right right right'); assert.equal(await r.page.evaluate(() => window.taps), 0, 'off until it is turned on');
      await r.cmd({ c: 'config', swapAB: false, vibrate: true, buttons: { x: 'mute', lb: 'none', rb: 'playpause' } });
      await r.pad('right'); assert.equal(await r.page.evaluate(() => window.taps), 1);
      await seq(r, 'left left left left'); await r.page.evaluate(() => { document.querySelector('#mainplay').click(); }); await r.page.waitForTimeout(700);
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
      await r.pad('right', { after: 2200 }); assert.ok(await v('currentTime') > before + 25);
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
