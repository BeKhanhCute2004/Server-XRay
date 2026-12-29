// Drives the real desktop app: its page from the inside, everything around the page with real keys and a real mouse.
// Windows: the debugging port of WebView2 and windows.ps1. Linux, for trying things out: Xvfb, openbox, xdotool, xclip, imagemagick, webkit2gtk-driver.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { OUT, sleep } from '../e2e/lib.mjs';

export const WINDOWS = process.platform === 'win32', APP = resolve(process.env.APP ?? `target/release/server-xray${WINDOWS ? '.exe' : ''}`);
const SHOTS = process.env.SHOTS ?? '/tmp/ui-shots', PORT = 4477, KEY = 'element-6066-11e4-a52e-4f735466cecf';
const button = name => { const x = JSON.stringify(name); return `(//button[normalize-space()=${x} or @aria-label=${x}])[last()]`; };
/** Nothing may keep a test waiting for ever: after 20 seconds it fails and says at what. */
const soon = (work, what) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what} (đã chờ 20 giây)`)), 20000); })]).finally(() => clearTimeout(t)); };
export const until = async (f, t = 8000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f()) return true; return false; };

/** Talks to a page through the debugging port of its browser. */
export async function inside(port, t = 40000) {
  let page = null;
  await until(async () => (page = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).then(l => l.find(x => x.type === 'page'), () => null)), t);
  if (!page) return null;
  const ws = new WebSocket(page.webSocketDebuggerUrl), wait = new Map();
  let n = 0;
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('không nối được vào trang')); });
  ws.onmessage = e => { const m = JSON.parse(e.data), w = wait.get(m.id); wait.delete(m.id); if (m.error) w?.[1](new Error(m.error.message)); else w?.[0](m.result); };
  ws.onclose = () => { for (const [, no] of wait.values()) no(new Error('trang đã đóng')); wait.clear(); };
  const run = async (code, ...a) => {
    if (ws.readyState !== 1) throw new Error('trang đã đóng');
    const answer = new Promise((ok, no) => { wait.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: `(${code})(...${JSON.stringify(a)})`, returnByValue: true, awaitPromise: true, userGesture: true } })); });
    const r = await soon(answer, `trang không trả lời: ${code.slice(0, 80)}`);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value ?? null;
  };
  // The browser starts with an empty page and goes to the one of the app from there.
  await until(() => run(`() => document.readyState === 'complete' && !!document.body?.innerText.trim()`).catch(() => false), t);
  return {
    run, close: async () => ws.close(),
    // Whatever lies on top of a button would get the click of a person, so it may not be there.
    click: name => run(`(x, n) => {
      const b = document.evaluate(x, document, null, 9).singleNodeValue; if (!b) throw new Error('không thấy nút ' + n);
      b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!b.contains(top)) throw new Error('nút ' + n + ' bị che bởi ' + (top?.className || top?.tagName)); b.focus(); b.click();
    }`, button(name), name),
  };
}

/** Hands and eyes on Windows; see windows.ps1. */
async function onWindows() {
  const p = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'windows.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = [];
  createInterface({ input: p.stdout }).on('line', l => { const x = JSON.parse(l), [ok, no] = wait.shift(); if (x.ok) ok(x.value); else no(new Error(x.value)); });
  const ask = (op, a = {}) => soon(new Promise((ok, no) => { wait.push([ok, no]); p.stdin.write(`${JSON.stringify({ op, ...a })}\n`); }), `Windows không làm được ${op}`);
  const codes = { ctrl: 0x11, shift: 0x10, alt: 0x12, BackSpace: 0x08, Return: 0x0d, Escape: 0x1b, Insert: 0x2d, F4: 0x73, F5: 0x74, equal: 0xbb };
  const home = homedir(), local = process.env.LOCALAPPDATA, FLAGS = 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
  let app = null;
  return {
    env: { ...process.env }, home, places: [join(home, '.ssh'), join(process.env.APPDATA, 'server-xray'), join(local, 'dev.serverxray.desktop')],
    // The app would take the port from the environment, but not when it runs as administrator, as everything does on the machines of GitHub.
    // Then only the part of the registry counts that administrators write.
    async page(args, env) {
      execFileSync('reg', ['add', FLAGS, '/v', basename(APP), '/d', `--remote-debugging-port=${PORT}`, '/f'], { stdio: 'ignore' });
      app?.kill(); app = spawn(APP, args, { env, stdio: 'ignore' });
      const it = await inside(PORT);
      if (!it) throw new Error(`Không với tới trang của app. Tiến trình đang chạy:\n${execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object Name -match 'xray|webview2' | ForEach-Object { $_.ProcessId, $_.CommandLine -join ' ' }`], { encoding: 'utf8' })}`);
      return it;
    },
    plain: () => execFileSync('reg', ['delete', FLAGS, '/v', basename(APP), '/f'], { stdio: 'ignore' }),
    keys: k => ask('keys', { keys: k.split('+').map(x => codes[x] ?? x.toUpperCase().charCodeAt(0)) }), write: text => ask('write', { text }),
    copy: text => ask('copy', { text }), pasted: () => ask('pasted'), titles: () => ask('titles').then(t => [t?.value ?? t ?? []].flat()), front: title => ask('front', { title }),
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
  let driver = null;
  const wm = spawn('openbox', { env, stdio: 'ignore' }), windows = () => out('xdotool', 'search', '--onlyvisible', '--name', '.').split('\n').filter(Boolean).map(id => ({ id, name: out('xdotool', 'getwindowname', id) }));
  return {
    env, home, places: [home], plain: () => {},
    async page(args, env) {
      const send = async (method, path, body) => {
        const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: body && JSON.stringify(body) }), { value } = await r.json();
        if (value?.error) throw new Error(`${value.error}: ${value.message}`);
        return value;
      };
      if (!driver) {
        driver = spawn('dbus-run-session', ['--', 'WebKitWebDriver', `--port=${PORT}`], { env, stdio: 'ignore', detached: true });
        await until(() => send('GET', '/status').then(() => true, () => false));
      }
      const s = `/session/${(await send('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: APP, args } } } })).sessionId}`;
      return {
        run: (code, ...a) => send('POST', `${s}/execute/sync`, { script: `return (${code})(...arguments)`, args: a }),
        async click(name) { const e = await send('POST', `${s}/element`, { using: 'xpath', value: button(name) }); await send('POST', `${s}/element/${e[KEY]}/click`, {}); },
        close: () => Promise.race([send('DELETE', s).catch(() => {}), sleep(4000)]),
      };
    },
    keys: async k => { x('key', k); }, write: async text => { x('type', '--delay', '12', text); },
    copy: async input => { spawnSync('xclip', ['-selection', 'clipboard', '-i'], { env, input, stdio: ['pipe', 'ignore', 'ignore'] }); }, pasted: async () => out('timeout', '2', 'xclip', '-selection', 'clipboard', '-o'),
    titles: async () => windows().map(w => w.name), front: async () => true,
    mouse: async (px, py, { right = false, times = 1 } = {}) => {
      const s = out('xwininfo', '-id', windows().find(t => /server-xray$/.test(t.name)).id), [left, top] = ['X', 'Y'].map(k => Number(s.match(new RegExp(`Absolute upper-left ${k}:\\s+(-?\\d+)`))[1]));
      x('mousemove', String(Math.round(left + px)), String(Math.round(top + py))); x('click', '--repeat', String(times), '--delay', '50', right ? '3' : '1');
    },
    pid: async () => Number(out('pgrep', '-x', 'server-xray')), ports: async pid => out('ss', '-Hlntup').split('\n').filter(l => l.includes(`pid=${pid},`)).length,
    shot: async file => { execFileSync('import', ['-window', 'root', file], { env }); },
    stop: async () => { if (driver) process.kill(-driver.pid); wm.kill(); await sleep(300); screen.kill(); await sleep(200); },
  };
}

/** The app in its window. `ssh` is what its user has in ~/.ssh/config. */
export async function desktop(ssh) {
  const h = await (WINDOWS ? onWindows() : onLinux()), tested = { ...h.env, ...!WINDOWS && { TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' } };
  mkdirSync(join(h.home, '.ssh'), { recursive: true }); mkdirSync(SHOTS, { recursive: true });
  writeFileSync(join(h.home, '.ssh/config'), ssh);
  let page = null;
  const w = {
    ...h, framed: 0, opened: 0,
    /** Opens the app, also once more after it was closed. Keeps how long it took until there was a window, and until the page was in it. */
    async open(...args) {
      await page?.close(); const t = Date.now(); w.framed = 0;
      const seen = until(async () => (await h.titles()).length > 0, 40000).then(ok => { w.framed = ok ? Date.now() - t : -1; }, () => {});
      page = await h.page(args, tested); w.opened = Date.now() - t; await seen;
    },
    run: (code, ...a) => page.run(code, ...a), click: name => page.click(name),
    /** Waits until the code gives something true. */
    async until(code, t = 15000, ...a) { let v = null; await until(async () => (v = await w.run(code, ...a)), t); return v; },
    sees: (text, t) => w.until('t => document.body.innerText.includes(t)', t, text),
    shot: name => h.shot(join(SHOTS, `${name}.png`)),
    /** The files the app has to do with that hold one of these words. */
    files(...words) {
      const all = [], walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (f.isFile()) all.push(p); } };
      for (const p of h.places) if (statSync(p, { throwIfNoEntry: false })) walk(p);
      return all.filter(p => { if (!words.length) return true; try { const b = readFileSync(p); return words.some(x => b.includes(x) || b.includes(Buffer.from(x, 'utf16le'))); } catch { return false; } });
    },
    async stop() { await page?.close(); await h.stop(); },
  };
  try { await w.open(); } catch (e) { await w.shot('desktop-err').catch(() => {}); throw e; }
  return w;
}
