// The real app updating itself from a server in this test. It runs a stand-in
// for Chrome, this same file, so nothing opens on the screen. Not on Windows,
// where the setup does the installing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const log = process.env.TEST_BROWSER_LOG;

// Speaks just enough DevTools protocol to open the menu and choose "Update now".
function browser() {
  const again = existsSync(log) && readFileSync(log, 'utf8').includes('browser');
  appendFileSync(log, 'browser\n');
  const tell = (method, params, sessionId) => writeSync(4, `${JSON.stringify({ method, params, sessionId })}\0`);
  const tab = (id) => tell('Target.attachedToTarget', { sessionId: id, targetInfo: { targetId: id, type: 'page' } });
  const say = (id, origin, ...messages) => {
    tell('Runtime.executionContextCreated', { context: { id: 1, origin, auxData: { isDefault: true, frameId: id } } }, id);
    for (const m of messages) tell('Runtime.bindingCalled', { executionContextId: 1, payload: JSON.stringify(m) }, id);
  };
  let rest = '';
  createReadStream(null, { fd: 3, encoding: 'utf8' }).on('data', (d) => {
    const all = (rest + d).split('\0'); rest = all.pop();
    for (const { method, params, sessionId } of all.map((m) => JSON.parse(m))) {
      if (method === 'Target.setAutoAttach') tab('page');
      if (method === 'Target.createTarget') tab('menu');
      if (method === 'Page.navigate' && sessionId === 'page') {
        // The second start is the new version: that is all we wanted to know.
        if (again) tell('Target.detachedFromTarget', { sessionId: 'page' }); else say('page', 'https://app.plex.tv', { t: 'menu' });
      }
      if (method === 'Page.navigate' && sessionId === 'menu') {
        const v = process.env.TEST_VERSION;
        say('menu', 'https://menu.bumperr.invalid', { t: 'update', version: '0.0.1' }, { t: 'update', version: `${v}/../x` }, { t: 'update', version: v }, { t: 'update', version: v });
      }
      const state = method === 'Runtime.evaluate' && /menuState\((.*)\)$/.exec(params.expression);
      if (state) {
        const { update, updatable } = JSON.parse(state[1]);
        appendFileSync(log, `${JSON.stringify({ update, updatable })}\n`);
        if (update?.phase === 'failed' || (!update && !updatable)) tell('Runtime.bindingCalled', { executionContextId: 1, payload: '{"t":"quit"}' }, 'menu');
      }
      if (method === 'Browser.close') process.exit();
    }
  }).on('end', () => process.exit());
}

const NAME = 'Bumperr-Linux-x86_64.tar.gz';
/** Runs an installed copy against a server with these files. */
async function update(change = () => {}, { elsewhere = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bumperr-'))), at = (...p) => join(dir, ...p);
  const asked = [];
  const web = createServer((q, r) => { asked.push(q.url); const f = files[q.url.split('/').pop()]; r.writeHead(f ? 200 : 404).end(f); });
  const files = {};
  try {
    // The new version writes down that it was started, and as which process.
    mkdirSync(at('new/bumperr'), { recursive: true });
    for (const f of ['install.sh', 'bumperr.desktop']) copyFileSync(join(root, 'installer/linux', f), at('new/bumperr', f));
    copyFileSync(join(root, 'assets/icon-256.png'), at('new/bumperr/bumperr.png'));
    writeFileSync(at('new/bumperr/bumperr'), `#!/bin/sh\n[ "\${1:-}" = --browser ] && exit\necho "new $$" >> "${at('log')}"\nexec "${at('real')}"\n`, { mode: 0o755 });
    assert.equal(spawnSync('tar', ['-czf', at(NAME), '-C', at('new'), 'bumperr']).status, 0);
    files[NAME] = readFileSync(at(NAME));
    files['SHA256SUMS.txt'] = `${'0'.repeat(64)}  Bumperr-Setup.exe\n${createHash('sha256').update(files[NAME]).digest('hex')}  ${NAME}\n`;
    change(files);
    await new Promise((r) => { web.listen(0, '127.0.0.1', r); });

    const app = at(elsewhere ? 'other' : 'home/.local/bin', 'bumperr');
    mkdirSync(join(app, '..'), { recursive: true });
    copyFileSync(join(root, 'target/debug/bumperr'), app); copyFileSync(app, at('real')); chmodSync(app, 0o755);
    const before = readFileSync(app);
    // What an earlier, interrupted update could have left.
    mkdirSync(at('data/Update/old'), { recursive: true });
    writeFileSync(at('chrome'), `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(import.meta.url)}"\n`, { mode: 0o755 });
    const child = spawn(app, { stdio: 'ignore', env: { PATH: process.env.PATH, HOME: at('home'), XDG_DATA_HOME: at('share'), BUMPERR_DATA: at('data'), BUMPERR_BROWSER: at('chrome'),
      BUMPERR_UPDATES: `http://127.0.0.1:${web.address().port}`, TEST_BROWSER_LOG: at('log'), TEST_VERSION: '9.10.11', http_proxy: '', no_proxy: '127.0.0.1' } });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
    const code = await new Promise((r) => { child.on('exit', r); });
    clearTimeout(timer);
    const lines = readFileSync(at('log'), 'utf8').trim().split('\n');
    return { code, pid: child.pid, asked, lines, changed: !before.equals(readFileSync(app)), left: existsSync(at('data/Update')),
      phases: lines.filter((l) => l[0] === '{').map((l) => JSON.parse(l).update).filter(Boolean) };
  } finally { web.close(); web.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); }
}

if (log) browser();
else if (process.platform !== 'win32') {
  test('downloads, checks, installs and opens the new version', async () => {
    const r = await update();
    assert.equal(r.code, 0); assert.ok(r.changed);
    assert.deepEqual(r.asked, ['/v9.10.11/SHA256SUMS.txt', `/v9.10.11/${NAME}`], 'one update at a time, and no made-up versions');
    assert.ok(r.phases.some((p) => p.phase === 'downloading') && r.phases.at(-1).phase === 'installing', JSON.stringify(r.phases));
    // The same process, so Steam doesn't think the app has ended. Only one copy
    // can be open, so the second browser means the first one was really gone.
    assert.deepEqual(r.lines.slice(-2), [`new ${r.pid}`, 'browser']);
    assert.ok(!r.left, 'the new version cleans up');
  });
  test('a copy that wasn’t installed leaves itself alone', async () => {
    const r = await update(undefined, { elsewhere: true });
    assert.equal(r.code, 0); assert.ok(!r.changed && !r.phases.length); assert.deepEqual(r.asked, []);
  });
  const REFUSED = {
    'a changed file': [(f) => { f[NAME] = Buffer.concat([f[NAME], Buffer.from('x')]); }, /damaged/],
    'no checksum for the file': [(f) => { f['SHA256SUMS.txt'] = `${'0'.repeat(64)}  Bumperr-Setup.exe\n`; }, /damaged/],
    'a missing file': [(f) => { delete f[NAME]; }, /doesn’t offer/],
    'an archive without the program': [(f) => { f[NAME] = Buffer.from('no archive'); f['SHA256SUMS.txt'] = `${createHash('sha256').update(f[NAME]).digest('hex')}  ${NAME}\n`; }, /unpacked/],
  };
  for (const [name, [change, why]] of Object.entries(REFUSED)) {
    test(`changes nothing: ${name}`, async () => {
      const r = await update(change);
      assert.equal(r.code, 0); assert.equal(r.phases.at(-1).phase, 'failed'); assert.match(r.phases.at(-1).why, why);
      assert.ok(!r.changed && !r.left); assert.equal(r.lines.filter((l) => l === 'browser').length, 1);
    });
  }
}
