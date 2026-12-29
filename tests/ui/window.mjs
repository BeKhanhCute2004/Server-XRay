// Drives the real desktop app: its page through WebDriver, everything around the page with real keys and a real mouse.
// Windows: msedgedriver and windows.ps1. Linux, for trying things out: Xvfb, openbox, xdotool, xclip, imagemagick, webkit2gtk-driver.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { OUT, sleep } from '../e2e/lib.mjs';

export const WINDOWS = process.platform === 'win32', APP = resolve(process.env.APP ?? `target/release/server-xray${WINDOWS ? '.exe' : ''}`);
const SHOTS = process.env.SHOTS ?? '/tmp/ui-shots', PORT = 4477, KEY = 'element-6066-11e4-a52e-4f735466cecf';
export const until = async (f, t = 8000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f()) return true; return false; };

/** Hands and eyes on Windows; see windows.ps1. */
async function onWindows() {
  const p = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'windows.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = [];
  createInterface({ input: p.stdout }).on('line', l => { const x = JSON.parse(l), [ok, no] = wait.shift(); if (x.ok) ok(x.value); else no(new Error(x.value)); });
  const ask = (op, a = {}) => new Promise((ok, no) => { wait.push([ok, no]); p.stdin.write(`${JSON.stringify({ op, ...a })}\n`); });
  const names = { Return: '{ENTER}', Escape: '{ESC}', Insert: '{INSERT}', F4: '{F4}', F5: '{F5}', equal: '=' }, held = { ctrl: '^', shift: '+', alt: '%' };
  const home = homedir(), local = process.env.LOCALAPPDATA, FAR = 4478;
  let app = null;
  return {
    env: { ...process.env }, home, places: [join(home, '.ssh'), join(process.env.APPDATA, 'server-xray'), join(local, 'dev.serverxray.desktop')],
    driver: env => spawn(join(process.env.EDGEWEBDRIVER ?? '', 'msedgedriver.exe'), [`--port=${PORT}`], { env, stdio: 'ignore' }),
    // The driver asks an app through the environment to open its page to it. An app that runs as administrator, as everything does
    // on the machines of GitHub, only listens to the part of the registry that administrators write.
    async wants(args, env) {
      execFileSync('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', basename(APP), '/d', `--remote-debugging-port=${FAR}`, '/f'], { stdio: 'ignore' });
      app?.kill(); app = spawn(APP, args, { env, stdio: 'ignore' });
      const page = () => fetch(`http://127.0.0.1:${FAR}/json/list`).then(r => r.json()).then(l => l.some(t => t.type === 'page'), () => false);
      if (!await until(page, 40000)) throw new Error(`Không với tới trang của app. Tiến trình đang chạy:\n${execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object Name -match 'xray|webview2' | ForEach-Object { $_.ProcessId, $_.CommandLine -join ' ' }`], { encoding: 'utf8' })}`);
      return { browserName: 'webview2', 'ms:edgeOptions': { debuggerAddress: `127.0.0.1:${FAR}` } };
    },
    keys: k => { const l = k.split('+'), last = l.pop(); return ask('keys', { text: l.map(h => held[h]).join('') + (names[last] ?? last) }); },
    write: text => ask('keys', { text: text.replace(/[+^%~(){}[\]]/g, '{$&}') }),
    copy: text => ask('copy', { text }), pasted: () => ask('pasted'), titles: () => ask('titles'), front: title => ask('front', { title }),
    mouse: (x, y, { right = false, times = 1 } = {}) => ask('click', { x: Math.round(x), y: Math.round(y), right, times }),
    pid: () => ask('pid'), ports: pid => ask('ports', { pid }), shot: file => ask('shot', { file: resolve(file) }),
    stop: () => { p.kill(); app?.kill(); },
  };
}

/** The same on Linux, on a screen of its own and with a home folder of its own. */
async function onLinux() {
  const home = `${OUT}/home`, DISPLAY = process.env.TEST_DISPLAY ?? ':87', env = { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/data`, DISPLAY, LC_ALL: 'C.UTF-8', LIBGL_ALWAYS_SOFTWARE: '1' };
  delete env.SSH_AUTH_SOCK; delete env.WAYLAND_DISPLAY;
  rmSync(home, { recursive: true, force: true });
  const out = (cmd, ...a) => spawnSync(cmd, a, { encoding: 'utf8', env }).stdout.trim(), x = (...a) => execFileSync('xdotool', a, { env, encoding: 'utf8' }).trim();
  const screen = spawn('Xvfb', [DISPLAY, '-screen', '0', '1440x900x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await until(() => spawnSync('xdpyinfo', { env, stdio: 'ignore' }).status === 0);
  const wm = spawn('openbox', { env, stdio: 'ignore' }), windows = () => out('xdotool', 'search', '--onlyvisible', '--name', '.').split('\n').filter(Boolean).map(id => ({ id, name: out('xdotool', 'getwindowname', id) }));
  return {
    env, home, places: [home],
    driver: env => spawn('dbus-run-session', ['--', 'WebKitWebDriver', `--port=${PORT}`], { env, stdio: 'ignore', detached: true }),
    wants: async args => ({ 'webkitgtk:browserOptions': { binary: APP, args } }),
    keys: async k => { x('key', k); }, write: async text => { x('type', '--delay', '12', text); },
    copy: async input => { spawnSync('xclip', ['-selection', 'clipboard', '-i'], { env, input, stdio: ['pipe', 'ignore', 'ignore'] }); }, pasted: async () => out('timeout', '2', 'xclip', '-selection', 'clipboard', '-o'),
    titles: async () => windows().map(w => w.name), front: async () => true,
    mouse: async (px, py, { right = false, times = 1 } = {}) => {
      const s = out('xwininfo', '-id', windows().find(t => /server-xray$/.test(t.name)).id), [left, top] = ['X', 'Y'].map(k => Number(s.match(new RegExp(`Absolute upper-left ${k}:\\s+(-?\\d+)`))[1]));
      x('mousemove', String(Math.round(left + px)), String(Math.round(top + py))); x('click', '--repeat', String(times), '--delay', '50', right ? '3' : '1');
    },
    pid: async () => Number(out('pgrep', '-x', 'server-xray')), ports: async pid => out('ss', '-Hlntup').split('\n').filter(l => l.includes(`pid=${pid},`)).length,
    shot: async file => { execFileSync('import', ['-window', 'root', file], { env }); },
    stop: async () => { wm.kill(); await sleep(300); screen.kill(); await sleep(200); },
  };
}

/** The app in its window. `ssh` is what its user has in ~/.ssh/config. */
export async function desktop(args, ssh) {
  const h = await (WINDOWS ? onWindows() : onLinux()), tested = { ...h.env, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' };
  mkdirSync(join(h.home, '.ssh'), { recursive: true }); mkdirSync(SHOTS, { recursive: true });
  writeFileSync(join(h.home, '.ssh/config'), ssh);
  const driver = h.driver(tested);
  const send = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: body && JSON.stringify(body) }), { value } = await r.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  await until(() => send('GET', '/status').then(() => true, () => false));
  let s = '';
  const w = {
    ...h, opened: 0,
    /** Opens the app, once more after it was closed. */
    async open() { if (s) await send('DELETE', s).catch(() => {}); const t = Date.now(); s = `/session/${(await send('POST', '/session', { capabilities: { alwaysMatch: await h.wants(args, tested) } })).sessionId}`; w.opened = Date.now() - t; },
    run: (code, ...a) => send('POST', `${s}/execute/sync`, { script: `return (${code})(...arguments)`, args: a }),
    /** Waits until the code gives something true. */
    async until(code, t = 15000, ...a) { let v = null; await until(async () => (v = await w.run(code, ...a)), t); return v; },
    sees: (text, t) => w.until('t => document.body.innerText.includes(t)', t, text),
    async click(name) { const x = JSON.stringify(name), e = await send('POST', `${s}/element`, { using: 'xpath', value: `(//button[normalize-space()=${x} or @aria-label=${x}])[last()]` }); await send('POST', `${s}/element/${e[KEY]}/click`, {}); },
    shot: name => h.shot(join(SHOTS, `${name}.png`)),
    /** The files the app has to do with that hold one of these words. */
    files(...words) {
      const all = [], walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (f.isFile()) all.push(p); } };
      for (const p of h.places) if (statSync(p, { throwIfNoEntry: false })) walk(p);
      return all.filter(p => { if (!words.length) return true; try { const b = readFileSync(p); return words.some(x => b.includes(x) || b.includes(Buffer.from(x, 'utf16le'))); } catch { return false; } });
    },
    async stop() { await Promise.race([send('DELETE', s).catch(() => {}), sleep(4000)]); if (WINDOWS) driver.kill(); else process.kill(-driver.pid); await h.stop(); },
  };
  try { await w.open(); } catch (e) { await w.shot('desktop-err').catch(() => {}); throw e; }
  return w;
}
