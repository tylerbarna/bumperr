import { start } from './rig.mjs';
const r = await start(new URL('./mock.html', import.meta.url).href + process.argv[2]);
r.page.on('pageerror', (e) => console.log('ERR', e.message)); r.page.on('console', (m) => console.log('CON', m.text()));
await r.page.waitForTimeout(300);
for (const b of process.argv[3].split(',')) { await r.pad(b, { after: 700 }); console.log(b, JSON.stringify(await r.ring()), JSON.stringify(await r.sheet()), await r.page.evaluate(() => location.hash + ' ' + window.events.join())); }
await r.page.screenshot({ path: 'test-results/dbg.png' });
await r.browser.close();
