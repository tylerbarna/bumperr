// Tries the engine on the real Plex website, signed out, with a pretend
// controller. Not part of `npm test`, because it needs the internet and Plex.
//   node tests/live.mjs down,right,x,a,b
import { start } from './rig.mjs';
const r = await start('https://app.plex.tv/desktop/');
await r.page.waitForTimeout(5500);
for (const b of (process.argv[2] || 'down,right,down,up,left').split(',')) {
  await r.pad(b, { after: b === 'x' ? 7000 : 1200 });
  const video = await r.page.evaluate(() => { const v = document.querySelector('video'); return v ? `${v.paused ? 'paused' : 'playing'} at ${Math.round(v.currentTime)} s` : 'no video'; });
  console.log(b.padEnd(6), ((await r.ring())?.text || '-').padEnd(42), video, (await r.sheet()).toast);
}
await r.page.screenshot({ path: 'test-results/live.png' }).catch(() => {});
await r.browser.close();
