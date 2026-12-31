// Starts `xray open` and speaks to it the way the page does.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
export const XRAY = process.env.XRAY ?? 'target/release/xray', OUT = process.env.OUT ?? '/tmp/e2e';
/** With WINE=1 the program under test is the Windows one, which sees this disk as Z: (see xray-wine.sh). */
export const WINE = process.env.WINE === '1', here = p => p.replace(/^Z:/, '').replaceAll('\\', '/');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const sh = (box, cmd) => execFileSync('docker', ['exec', `xe-${box}`, 'sh', '-c', cmd], { encoding: 'utf8' });
export const put = (box, path, text) => execFileSync('docker', ['exec', '-i', `xe-${box}`, 'sh', '-c', `cat > '${path}'`], { input: text });
/** A program under any name that listens and calls the way talk.py says */
export const talk = (box, name, ...args) => {
  sh(box, `mkdir -p /tmp/thu && ln -sf "$(command -v python3)" /tmp/thu/${name}`); put(box, '/tmp/thu/talk.py', readFileSync(new URL('talk.py', import.meta.url)));
  execFileSync('docker', ['exec', '-d', `xe-${box}`, `/tmp/thu/${name}`, '/tmp/thu/talk.py', ...args]);
};
export const hush = (box, name) => sh(box, `for p in $(pgrep -x '${name}'); do kill $p; done; true`);
/** In the order of up.sh, which hands out the addresses */
export const IPS = Object.fromEntries(['ubuntu2404', 'ubuntu2204', 'ubuntu2004', 'ubuntu1804', 'ubuntu1604', 'debian12', 'debian11', 'debian10', 'rockylinux9', 'rockylinux8', 'centos7', 'alpine', 'openrc',
  'ubuntu2604', 'debian13', 'rockylinux10', 'amazonlinux2023', 'opensuseleap16', 'opensuseleap15'].map((n, i) => [n, `10.77.0.${11 + i}`]));

let bad = 0;
export const check = (ok, what) => { console.log(`  ${ok ? 'đạt' : 'SAI'}  ${what}`); if (!ok) bad++; return ok; };
export const finish = () => { console.log(bad ? `\n${bad} chỗ sai` : '\nTất cả đều đạt'); process.exit(bad ? 1 : 0); };

/** A run with a home folder of its own. */
export async function start(env = {}, ...args) {
  const home = `${OUT}/home`;
  rmSync(home, { recursive: true, force: true }); mkdirSync(`${home}/.ssh`, { recursive: true });
  const own = process.platform === 'win32' ? { USERPROFILE: home, XRAY_DATA: `${home}/data` } : { HOME: home, XDG_DATA_HOME: `${home}/data` }, e = { ...process.env, ...own, ...env };
  if (!env.SSH_AUTH_SOCK) delete e.SSH_AUTH_SOCK;
  const p = spawn(XRAY, ['open', '--no-browser', ...args], { env: e, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((ok, no) => { let s = ''; p.stdout.on('data', d => { s += d; const m = s.match(/http:\S+/); if (m) ok(m[0]); }); p.on('exit', c => no(new Error(`xray thoát: ${c}`))); });
  const base = url.split('/#')[0], ticket = url.match(/t=([0-9a-f]+)/)[1];
  return { p, url, base, ticket, home, stop: () => new Promise(r => { p.on('exit', r); p.kill('SIGINT'); }) };
}
export async function api(run) {
  const r = await fetch(`${run.base}/api/enter`, { method: 'POST', headers: { 'x-xray-ticket': run.ticket } });
  const { key } = await r.json();
  const call = async (method, args = {}) => {
    const r = await fetch(`${run.base}/api/${method}`, { method: 'POST', headers: { 'x-xray-key': key, 'content-type': 'application/json' }, body: JSON.stringify(args) });
    const v = await r.json();
    if (!r.ok) throw Object.assign(new Error(v.error), { code: v.code });
    return v;
  };
  /** Connects and answers the questions from a list; gives back what was asked as well. */
  call.login = async (args, answers = []) => {
    const asked = [];
    let r = await call(args.method ?? 'connect', { ...args, method: undefined });
    while (r.ask) {
      asked.push(r.ask);
      const a = r.ask.kind === 'host_key' ? ['save'] : answers.shift();
      if (a === undefined) { await call('cancel', { ticket: r.ticket }); throw Object.assign(new Error(`hỏi thêm: ${JSON.stringify(r.ask)}`), { asked }); }
      r = await call('answer', { ticket: r.ticket, values: [].concat(a) }).catch(e => { throw Object.assign(e, { asked }); });
    }
    return { ...r, asked, kinds: asked.map(q => q.kind).join() };
  };
  call.key = key;
  return call;
}
export const fails = async (work, code) => { try { await work; return false; } catch (e) { return e.code === code ? e.message || true : (console.log(`       nhận ${e.code}: ${e.message}`), false); } };
