// Joins the page scripts the same way src/assets.rs does.
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');
export const pageScript = () => `(() => {'use strict';\n${['shared/gamepad.js', 'page/nav.js', 'page/overlay.js', 'page/main.js'].map(read).join('\n')}\n})();`;
export { read };
