// Opens the desktop app on a screen of its own and drives the real window through WebDriver (Linux).
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { OUT, sleep } from '../e2e/lib.mjs';
import { SHOTS } from './lib.mjs';

export const APP = process.env.APP ?? 'target/release/server-xray';
const DISPLAY = process.env.TEST_DISPLAY ?? ':87', KEY = 'element-6066-11e4-a52e-4f735466cecf';

/** The app in a window, with a home folder of its own. */
export async function desktop(args = [], { home = `${OUT}/home`, keep = false, size = '1440x900', env = {} } = {}) {
  if (!keep) rmSync(home, { recursive: true, force: true });
  mkdirSync(`${home}/.ssh`, { recursive: true });
  writeFileSync(`${home}/.ssh/config`, `Host *\n  IdentityFile ${OUT}/key\n`);
  const e = { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/data`, DISPLAY, LC_ALL: 'C.UTF-8', TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true', LIBGL_ALWAYS_SOFTWARE: '1', ...env };
  delete e.SSH_AUTH_SOCK; delete e.WAYLAND_DISPLAY;
  const x = spawn('Xvfb', [DISPLAY, '-screen', '0', `${size}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { execFileSync('xdpyinfo', { env: e, stdio: 'ignore' }); break; } catch { await sleep(100); } }
  const wm = spawn('openbox', { env: e, stdio: 'ignore' }), driver = spawn('dbus-run-session', ['--', 'WebKitWebDriver', '--port=4477'], { env: e, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  const send = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:4477${path}`, { method, body: body && JSON.stringify(body) }), { value } = await r.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  for (let i = 0; i < 80; i++) { try { await send('GET', '/status'); break; } catch { await sleep(100); } }
  let s = '';
  const open = async () => { const began = Date.now(); s = `/session/${(await send('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: APP, args } } } })).sessionId}`; w.opened = Date.now() - began; };
  const w = {
    /** Opens the app once more after it was closed. */
    async again() { await send('DELETE', s).catch(() => {}); await open(); },
    run: (code, ...args) => send('POST', `${s}/execute/sync`, { script: `return (${code})(...arguments)`, args }),
    /** Waits until the code gives something true. */
    async until(code, t = 15000, ...args) { for (const end = Date.now() + t; Date.now() < end; await sleep(60)) { const v = await w.run(code, ...args); if (v) return v; } return null; },
    find: async xpath => (await send('POST', `${s}/element`, { using: 'xpath', value: xpath }))[KEY],
    async click(name, inside = '') { await send('POST', `${s}/element/${await w.find(`(//${inside}button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])[last()]`)}/click`, {}); },
    sees: (text, t) => w.until('t => document.body.innerText.includes(t)', t, text),
    type: async (css, text) => { const e = (await send('POST', `${s}/element`, { using: 'css selector', value: css }))[KEY]; await send('POST', `${s}/element/${e}/value`, { text }); },
    // Real key presses and windows, for what lies outside of the page.
    x: (...a) => execFileSync('xdotool', a, { env: e, encoding: 'utf8' }).trim(),
    /** Moves the mouse over a place of the page. */
    point(x, y) {
      const s = execFileSync('xwininfo', ['-id', w.titles().find(t => /server-xray$/.test(t.name)).id], { env: e, encoding: 'utf8' }), [left, top] = ['X', 'Y'].map(k => Number(s.match(new RegExp(`Absolute upper-left ${k}:\\s+(-?\\d+)`))[1]));
      w.x('mousemove', String(Math.round(left + x)), String(Math.round(top + y)));
    },
    titles: () => { try { return execFileSync('xdotool', ['search', '--onlyvisible', '--name', '.'], { env: e, encoding: 'utf8' }).trim().split('\n').map(i => ({ id: i, name: w.x('getwindowname', i) })); } catch { return []; } },
    shot: name => { mkdirSync(SHOTS, { recursive: true }); execFileSync('import', ['-window', 'root', `${SHOTS}/${name}.png`], { env: e }); },
    env: e, home,
    async stop() { await Promise.race([send('DELETE', s).catch(() => {}), sleep(4000)]); process.kill(-driver.pid); wm.kill(); await sleep(300); x.kill(); await sleep(200); },
  };
  await open();
  return w;
}
