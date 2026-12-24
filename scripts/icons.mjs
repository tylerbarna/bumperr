// Makes every icon file from assets/icon.svg.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
const at = (p) => new URL(`../assets/${p}`, import.meta.url);
const svg = readFileSync(at('icon.svg')).toString('base64');
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const page = await b.newPage();
const draw = (size, square) => page.evaluate(async ([s, n, sq]) => {
  const img = new Image(n, n); img.src = `data:image/svg+xml;base64,${s}`; await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: n, height: n }), x = c.getContext('2d');
  if (sq) { x.fillStyle = '#1b2033'; x.fillRect(0, 0, n, n); }
  x.drawImage(img, 0, 0, n, n);
  return { png: c.toDataURL('image/png').split(',')[1], raw: [...x.getImageData(0, 0, n, n).data] };
}, [svg, size, square]);
const sizes = [16, 24, 32, 48, 64, 128, 256], pngs = [];
for (const n of sizes) { const d = await draw(n); pngs.push(Buffer.from(d.png, 'base64')); if (n === 64) writeFileSync(at('icon-64.rgba'), Buffer.from(d.raw)); if (n === 256) writeFileSync(at('icon-256.png'), pngs.at(-1)); }
writeFileSync(at('icon-180.png'), Buffer.from((await draw(180, true)).png, 'base64'));
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((n, i) => { const o = 6 + 16 * i; head[o] = n % 256; head[o + 1] = n % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(offset, o + 12); offset += pngs[i].length; });
writeFileSync(at('icon.ico'), Buffer.concat([head, ...pngs]));
await b.close();
