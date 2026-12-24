// Runs the page engine in a real browser with a pretend controller, and does
// what the Windows app does with its messages (the same DevTools input calls).
import { chromium } from 'playwright';
import { pageScript } from './build.mjs';

const KEYS = { Escape: 27, Enter: 13, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32, x: 88, '/': 191, '[': 219, ']': 221 };
const CODES = { ' ': 'Space', x: 'KeyX', '/': 'Slash', '[': 'BracketLeft', ']': 'BracketRight' };

export async function start(url, { channel = process.env.BROWSER_CHANNEL || 'chrome', headless = true, width = 1280, height = 720, real = true, zoom = 1 } = {}) {
  const browser = await chromium.launch({ channel, headless, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const log = [];
  // SLOW=4 makes the page's own work take four times as long, as on a small machine.
  if (process.env.SLOW) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW });
  await context.exposeBinding('__host', async (_s, text) => {
    const m = JSON.parse(text);
    if (m.t === 'state') { log.state = m; return; }
    log.push(m);
    if (!real) return;
    if (m.t === 'mouse') {
      const at = { x: m.x / zoom, y: m.y / zoom };
      const send = (type, o) => cdp.send('Input.dispatchMouseEvent', { type, ...at, ...o }).catch(() => {});
      if (m.k === 'move') await send('mouseMoved', {});
      if (m.k === 'wheel') await send('mouseWheel', { deltaX: m.dx, deltaY: m.dy });
      if (m.k === 'click' || m.k === 'context') {
        const button = m.k === 'click' ? 'left' : 'right';
        await send('mousePressed', { button, clickCount: 1 });
        await send('mouseReleased', { button, clickCount: 1 });
      }
    }
    if (m.t === 'key') {
      const base = { key: m.key, code: CODES[m.key] || m.key, windowsVirtualKeyCode: KEYS[m.key], modifiers: m.mods };
      const text = m.key === 'Enter' ? '\r' : m.key.length === 1 ? m.key : undefined;
      await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text }).catch(() => {});
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }).catch(() => {});
    }
    if (m.t === 'text') for (const c of m.s) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c }).catch(() => {});
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: c }).catch(() => {});
    }
  });
  // Closed shadow roots are opened for the tests, so they can see the ring.
  await context.addInitScript(`
    window.ipc = { postMessage: (s) => window.__host(s) };
    const real = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (o) { const r = real.call(this, { ...o, mode: 'open' }); if (o.mode === 'closed') window.__ui = r; return r; };
    window.__pad = { index: 0, connected: true, mapping: 'standard', id: 'test', buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
    navigator.getGamepads = () => [null, window.__pad];
    document.hasFocus = () => true;
  `);
  await context.addInitScript(pageScript());
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  const NAMES = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'l3', 'r3', 'up', 'down', 'left', 'right'];
  const rig = {
    browser, page, log, cdp,
    async pad(name, { hold = 70, after = 350 } = {}) {
      const i = NAMES.indexOf(name);
      await page.evaluate((n) => { window.__pad.buttons[n] = { pressed: true, value: 1 }; }, i);
      await page.waitForTimeout(hold);
      await page.evaluate((n) => { window.__pad.buttons[n] = { pressed: false, value: 0 }; }, i).catch(() => {});
      await page.waitForTimeout(after);
    },
    async axes(v, ms) { await page.evaluate((a) => { window.__pad.axes = a; }, v); await page.waitForTimeout(ms); await page.evaluate(() => { window.__pad.axes = [0, 0, 0, 0]; }); await page.waitForTimeout(80); },
    // What is under the ring, found the way a person would: by where it is.
    ring: () => page.evaluate(() => {
      const r = window.__ui?.querySelector('.ring');
      if (!r || !r.classList.contains('on')) return null;
      const m = new DOMMatrix(r.style.transform);
      const b = { x: m.e + 4, y: m.f + 4, w: parseFloat(r.style.width) - 8, h: parseFloat(r.style.height) - 8 };
      const el = [...document.querySelectorAll('*')].filter((e) => { const k = e.getBoundingClientRect(); return Math.abs(k.left - b.x) < 2 && Math.abs(k.top - b.y) < 2 && Math.abs(k.width - b.w) < 2.5 && Math.abs(k.height - b.h) < 2.5; })
        .find((e) => e.matches('a,button,input,select,textarea,[role],[tabindex]'));
      return { ...b, id: el?.id || '', text: (el?.getAttribute('aria-label') || el?.textContent || el?.tagName || '?').trim().slice(0, 40), tag: el?.tagName };
    }),
    sheet: () => page.evaluate(() => ({ keys: !!window.__ui?.querySelector('.sheet.on'), list: !!window.__ui?.querySelector('.list.on'), toast: window.__ui?.querySelector('.toast.on')?.textContent || '' })),
    cmd: (c) => page.evaluate((m) => window.__bumperr.command(m), c),
  };
  return rig;
}
