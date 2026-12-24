import { start } from './rig.mjs';
const r = await start('https://app.plex.tv/desktop/', { });
await r.page.waitForTimeout(5000);
const v = () => r.page.evaluate(() => { const x = document.querySelector('video'); return location.hash.slice(0, 50) + ' ' + (x ? JSON.stringify({ p: x.paused, t: Math.round(x.currentTime), d: x.duration, rs: x.readyState, w: x.clientWidth, vol: x.volume }) : 'no video'); });
const step = async (b, after = 900) => { await r.pad(b, { after }); console.log(b.padEnd(6), JSON.stringify(await r.ring()), await v(), (await r.sheet()).toast); };
for (const b of (process.argv[2] || 'down,x').split(',')) await step(b, b === 'x' ? 9000 : 1200);
await r.page.screenshot({ path: 'test-results/live-play.png' });
console.log(JSON.stringify(r.log.state));
await r.browser.close();
