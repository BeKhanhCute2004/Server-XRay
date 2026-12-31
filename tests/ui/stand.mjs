// Stands in for the program and its servers: answers the page out of recorded sessions, for servers that cannot run here, such as Windows.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const file = path => new URL(`../../${path}`, import.meta.url);
export const recorded = name => JSON.parse(gunzipSync(readFileSync(file(`samples/${name}.json.gz`))).toString());

/** `servers`: { NAME: { session, group, production, slow } }, the last in ms for every scan. `asked` fills with what the page wanted, so that a test can look at it. */
export async function stand(p, servers) {
  const html = readFileSync(file('ui/dist/index.html'), 'utf8').replace('<html ', '<html data-xray="web" ');
  const asked = [], names = Object.keys(servers), live = {}, shells = {}, waiting = new Set();
  const info = name => {
    const { session: s, production = false } = servers[name], h = s.snapshot.host;
    return (live[name] ??= { id: name, name, profile: names.indexOf(name) + 1, address: s.target, ip: h.addresses.find(a => a.includes('.')), target: s.target, user: s.target.split('@')[0], root: true, windows: h.system === 'windows', production, operate: false, word: h.hostname, shells: 0, banner: '', via: [] });
  };
  const wake = () => { for (const go of waiting) go(); waiting.clear(); };
  /** What a shell prints, with the marks that tell where a command starts and ends. */
  const says = (id, text) => { shells[id].text += text; wake(); };
  const fail = (code, error) => ({ status: 400, body: { code, error } });
  const answers = {
    enter: () => ({ key: 'k' }),
    hello: () => ({ version: '2.0.0', user: 'toi', hosts: [], sessions: Object.values(live), store: 'C:\\Users\\toi\\AppData\\Local\\server-xray', store_trouble: null,
      profiles: names.map((name, i) => ({ id: i + 1, name, host: servers[name].session.target.split('@')[1], user: servers[name].session.target.split('@')[0], port: null, key: null, jump: null, sudo: false, production: !!servers[name].production, group: servers[name].group ?? '', note: '', used: 0, target: servers[name].session.target })) }),
    targets: () => [], history: () => [], journal: () => [],
    connect: a => ({ session: info(names[a.profile - 1]), sudo_trouble: null }),
    scan: async a => { await new Promise(ok => setTimeout(ok, servers[a.session].slow ?? 0)); return { id: asked.length, trouble: null, target: servers[a.session].session.target, snapshot: servers[a.session].session.snapshot, replaced: null, session: info(a.session) }; },
    // Who asks for a file and names a folder is told so.
    look: a => { const d = servers[a.session].session.details, other = a.id.replace(/^file:/, 'dir:'); return d[a.id] ?? (d[other] ? { ...d[other], moved: other } : fail('unread', `Bản ghi không có ${a.id}`)); },
    operate: a => { info(a.session).operate = a.on; return { session: info(a.session) }; },
    act: () => ({ ok: true, text: 'Xong.', said: '', denied: false }),
    disconnect: a => { delete live[a.session]; return {}; },
    shell_open: a => { const id = `t${Object.keys(shells).length + 1}`; shells[id] = { text: '', line: '', session: a.session, folder: a.folder }; info(a.session).shells++; says(id, servers[a.session].prompt ?? ''); return { id }; },
    shell_read: async a => {
      const all = Object.keys(shells).filter(id => shells[id].session === a.session);
      const news = () => all.flatMap(id => { const at = a.have[id] ?? 0, t = Buffer.from(shells[id].text); return t.length > at ? [{ id, title: a.session, at, next: t.length, skipped: 0, data: t.subarray(at).toString('base64'), over: null }] : []; });
      if (!news().length) await new Promise(go => { waiting.add(go); setTimeout(go, 5000); });
      return { all, got: news() };
    },
    shell_send: a => { servers[a.session].typed?.(a.text, shells[a.id], text => says(a.id, text)); return {}; },
    shell_size: () => ({}), shell_close: a => { delete shells[a.id]; wake(); return {}; },
  };
  await p.route('http://xray.test/**', async r => {
    const { pathname } = new URL(r.request().url()), method = pathname.replace('/api/', '');
    if (pathname === '/') return r.fulfill({ contentType: 'text/html', body: html });
    if (!answers[method]) return r.fulfill({ status: 404, json: { code: 'bad_request', error: `Chưa đóng thế ${method}` } });
    const args = r.request().postDataJSON() ?? {}, x = await answers[method](args);
    if (method !== 'shell_read') asked.push({ method, ...args });
    await r.fulfill({ status: x.status ?? 200, json: x.body ?? x }).catch(() => {});
  });
  return { url: 'http://xray.test/#t=mot-lan', asked, looks: () => asked.filter(x => x.method === 'look').map(x => `${x.session} ${x.id}`) };
}
