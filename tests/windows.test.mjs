// The real app on a real Windows desktop: what happens when another program
// covers it. Windows open and take the focus, so this only runs on GitHub's
// machine, or with DESKTOP=1. It uses a folder of its own, never your Plex sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const run = process.platform === 'win32' && (process.env.CI || process.env.DESKTOP);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 8000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await f(); } catch (e) { last = e.message; } if (last === true) return; await pause(100); } assert.fail(`${what}: ${last}`); };

// Another program. It opens a window when told to, and keeps saying which window is in front.
const OTHER = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public static string Front() { var s = new StringBuilder(200); GetWindowTextW(GetForegroundWindow(), s, 200); return s.ToString(); }
}
'@
$form = New-Object Windows.Forms.Form; $form.Text = 'Another program'; $form.StartPosition = 'CenterScreen'
if ($env:LARGE) { $form.WindowState = 'Maximized' } else { $form.Width = 300; $form.Height = 160 }
$form.Add_Shown({ [W]::keybd_event(18, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(18, 0, 2, [UIntPtr]::Zero); [void][W]::SetForegroundWindow($form.Handle) })
$t = New-Object Windows.Forms.Timer; $t.Interval = 200; $t.Add_Tick({ [Console]::Out.WriteLine("front " + [W]::Front()); [Console]::Out.Flush() }); $t.Start()
[Windows.Forms.Application]::Run($form)
`;

test('another program covers Bumperr', { skip: !run && 'needs a Windows desktop of its own', timeout: 120000 }, async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'bumperr-desktop-')), script = join(data, 'other.ps1');
  writeFileSync(script, OTHER);
  // A phone that is paired already. Windows keeps its key encrypted.
  const id = randomBytes(9).toString('base64url'), key = randomBytes(32);
  const sealed = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String('${key.toString('base64')}'), $null, 'CurrentUser'))`], { encoding: 'utf8' });
  assert.equal(sealed.status, 0, sealed.stderr);
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ remote: true, welcomed: true, devices: [{ id, name: 'Test', key: Buffer.from(sealed.stdout.trim(), 'base64').toString('base64url') }] }));
  const app = spawn(fileURLToPath(new URL('../target/debug/bumperr.exe', import.meta.url)), { env: { ...process.env, BUMPERR_DATA: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9555 --mute-audio' } });
  let said = ''; for (const o of [app.stderr, app.stdout]) o.on('data', (d) => { said += d; }); app.on('exit', (c) => { said += `(ended with ${c})`; });
  const others = []; let front = '', view, edge;
  const open = (large) => { const o = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { env: { ...process.env, LARGE: large ? '1' : '' } }); others.push(o); createInterface({ input: o.stdout }).on('line', (l) => { if (l.startsWith('front ')) front = l.slice(6); }); return o; };
  try {
    await until('the window opens', async () => { view = await chromium.connectOverCDP('http://127.0.0.1:9555', { timeout: 2000 }); return true; }, 45000);
    const pages = () => view.contexts().flatMap((c) => c.pages());
    await until('Plex loads', async () => pages().some((p) => /plex\.tv/.test(p.url())) || pages().map((p) => p.url()).join(), 30000);
    const plex = pages().find((p) => /plex\.tv/.test(p.url())); await plex.waitForLoadState('domcontentloaded');
    // A moving picture instead of a film, as nobody is signed in.
    await plex.evaluate(async () => {
      const c = document.createElement('canvas'), v = document.createElement('video'); c.width = 640; c.height = 360;
      const g = c.getContext('2d'); g.fillRect(0, 0, 1, 1); setInterval(() => { g.fillStyle = `hsl(${Date.now() / 20 % 360} 60% 40%)`; g.fillRect(0, 0, 640, 360); }, 50);
      v.muted = true; v.srcObject = c.captureStream(); v.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:999999;object-fit:fill'; document.body.append(v); window.film = v; await v.play();
    });
    edge = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
    const phone = await edge.newPage(); await phone.goto(`http://127.0.0.1:48710/#${id}.${key.toString('base64url')}`); await phone.waitForSelector('#dot.on');
    const paused = () => plex.evaluate(() => window.film.paused), ours = () => /^Bumperr/.test(front) || `"${front}" is in front`, theirs = () => front === 'Another program' || `"${front}" is in front`;
    const covered = (yes) => phone.waitForSelector('#show', { state: yes ? 'visible' : 'hidden', timeout: 8000 });

    await t.test('a small window in front changes nothing', async () => {
      const o = open(false); await until('it comes to the front', theirs, 20000); await pause(2500);
      assert.equal(await paused(), false); assert.ok(await phone.isHidden('#show')); o.kill(); await pause(1500);
    });
    await t.test('a large one pauses, and the phone brings Bumperr back', async () => {
      open(true); await until('it comes to the front', theirs, 20000);
      await until('the film pauses', async () => await paused() || 'still playing'); await covered(true);
      await phone.click('#show'); await until('Bumperr comes back', ours); await covered(false);
      await pause(1500); assert.equal(await paused(), true, 'stays paused');
    });
    await t.test('the phone\'s Menu button brings it back with the menu', async () => {
      await plex.evaluate(() => window.film.play()); others.at(-1).kill(); open(true);
      await until('it comes to the front', theirs, 20000); await covered(true);
      await phone.click('#menu'); await until('Bumperr comes back', ours);
      await until('the menu opens', async () => pages().some((p) => /bumperr\.localhost|^bumperr:/.test(p.url())) || pages().map((p) => p.url()).join());
    });
    await t.test('its own menu doesn\'t pause, and the switch turns it off', async () => {
      const menu = pages().find((p) => /bumperr/.test(p.url()));
      await plex.evaluate(() => window.film.play()); await pause(2000); assert.equal(await paused(), false, 'the menu is open');
      await menu.locator('.item', { hasText: 'Pause when another app opens' }).click(); await phone.click('#menu'); await pause(800);
      others.at(-1).kill(); await pause(1500); open(true); await until('it comes to the front', theirs, 20000); await covered(true); await pause(1000);
      assert.equal(await paused(), false);
    });
  } catch (e) {
    const ps = (c) => spawnSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).stdout;
    console.error(`In front: ${front}\nThe app said: ${said.slice(-600)}\nPort asked for: ${ps("@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -match 'remote-debugging-port=9555' }).Count")}\nWebView2: ${ps("(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue).pv; Get-Process bumperr | Select-Object MainWindowTitle, Responding | Out-String")}`);
    throw e;
  } finally {
    for (const o of others) o.kill(); await view?.close().catch(() => {}); await edge?.close(); app.kill(); await pause(1500);
    try { rmSync(data, { recursive: true, force: true }); } catch { /* still in use */ }
  }
});
