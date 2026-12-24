import { start } from './rig.mjs';
const out = process.argv[2];
const r = await start('https://app.plex.tv/desktop/', { channel: 'chrome' });
await r.page.waitForTimeout(6000);
const show = async (n) => console.log(n.padEnd(8), JSON.stringify(await r.ring()), await r.page.evaluate(() => location.hash.slice(0, 60)));
for (const b of (process.argv[3] || '').split(',')) { await r.pad(b, { after: 500 }); await show(b); }
await r.page.screenshot({ path: `${out}/live.png` });
console.log(JSON.stringify(r.log.state), JSON.stringify(await r.sheet()));
await r.browser.close();
