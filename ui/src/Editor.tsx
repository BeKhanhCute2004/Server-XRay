import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { json } from '@codemirror/legacy-modes/mode/javascript';
import { nginx } from '@codemirror/legacy-modes/mode/nginx';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { python } from '@codemirror/legacy-modes/mode/python';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { xml } from '@codemirror/legacy-modes/mode/xml';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Fail, call, talk, why } from './api';
import { hold } from './desktop';
import { around, compare } from './lines';
import { Confirm, Modal } from './Modal';
import { last, split, written } from './names';
import { type Ops, rises } from './ops';
import type { Info, OpenFile, Saved } from './types';

const colours = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.comment, color: 'var(--dim)', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.definitionKeyword, tags.propertyName, tags.atom, tags.heading], color: 'var(--link)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--said)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--count)' },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: 'var(--own)' },
  { tag: tags.invalid, color: 'var(--crit)' },
]));
const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--panel)', fontSize: '14px' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--wash)', color: 'var(--dim)', borderRight: '1px solid var(--rule)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb,var(--net) 9%,transparent)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb,var(--net) 30%,transparent)' },
  '.cm-panels': { backgroundColor: 'var(--wash)', color: 'var(--text)' }, '.cm-panels-top': { borderBottom: '1px solid var(--rule)' },
  '.cm-specialChar': { color: 'var(--crit)' },
});
const WORDS = EditorState.phrases.of({
  Find: 'Tìm', Replace: 'Thay bằng', next: 'Tiếp', previous: 'Trước', all: 'Chọn hết', 'match case': 'phân biệt hoa thường', 'by word': 'cả từ', regexp: 'regex', replace: 'Thay', 'replace all': 'Thay hết', close: 'đóng',
  'current match': 'kết quả hiện tại', 'on line': 'ở dòng', 'replaced $ matches': 'đã thay $ chỗ', 'replaced match on line $': 'đã thay ở dòng $', 'Go to line': 'Tới dòng', go: 'Tới', 'Control character': 'Ký tự điều khiển',
});

/** Colours are a help, not a parser: a file nobody knows is read as "name = value" with # for notes. */
function language(path: string, text: string) {
  const name = last(path), first = text.slice(0, 80).split('\n')[0];
  if (/\.ya?ml$/.test(name)) return yaml;
  if (name.endsWith('.json')) return json;
  if (name.endsWith('.toml')) return toml;
  if (/^Dockerfile|\.dockerfile$/i.test(name)) return dockerFile;
  if (name.endsWith('.py') || /^#!.*python/.test(first)) return python;
  if (/\.(sh|bash|zsh)$|^\.(bash|zsh|profile)|^profile$|^crontab$/.test(name) || /^#!.*sh\b/.test(first)) return shell;
  if (path.includes('/nginx/')) return nginx;
  if (/\.ps[dm]?1$/i.test(name)) return powerShell;
  if (/\.(xml|config|csproj|xaml|x?html?|svg)$/i.test(name) || /^\ufeff?<\?xml/.test(first)) return xml;
  return properties;
}

/** The text field itself. The page only asks it for its text when it needs it. */
function Field({ file, text, box, onDirty, onSave }: { file: OpenFile; text: string; box: { current: EditorView | null }; onDirty: (d: boolean) => void; onSave: () => void }) {
  const el = useRef<HTMLDivElement>(null), save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    // Line ends stay exactly as they are; a \r that belongs to the file shows as a mark.
    const windows = file.text.includes('\r');
    const v = new EditorView({
      parent: el.current!,
      state: EditorState.create({ doc: text, extensions: [
        EditorState.lineSeparator.of('\n'), EditorState.tabSize.of(4), indentUnit.of(/^\t/m.test(file.text) ? '\t' : '  '), WORDS,
        lineNumbers(), history(), drawSelection(), highlightActiveLine(), highlightActiveLineGutter(), bracketMatching(), highlightSelectionMatches(), search({ top: true }), StreamLanguage.define(language(file.path, file.text)), colours, look,
        highlightSpecialChars({ addSpecialChars: /[\u{10fe00}-\u{10feff}]/gu, render: (code, _, plain) => { const s = document.createElement('span'); s.className = 'cm-specialChar'; s.textContent = code >= 0x10fe00 ? `\\x${(code - 0x10fe00).toString(16).padStart(2, '0')}` : code === 13 ? '␍' : plain; s.title = code >= 0x10fe00 ? 'Byte không phải UTF-8, sẽ được giữ nguyên' : ''; return s; } }),
        EditorView.clipboardInputFilter.of(t => (windows ? t : t.replace(/\r\n?/g, '\n'))),
        EditorView.contentAttributes.of({ 'aria-label': `Nội dung của ${written(file.path)}` }),
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { save.current(); return true; } }, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
        EditorView.updateListener.of(u => { if (u.docChanged) onDirty(u.state.doc.toString() !== file.text); }),
        EditorState.readOnly.of(!file.writable),
      ] }),
    });
    box.current = v;
    v.focus();
    return () => { v.destroy(); box.current = null; };
  }, [file]); // eslint-disable-line
  return <div className="field" ref={el} />;
}

/** Old and new, only where they differ. */
function Changes({ old, text }: { old: string; text: string }) {
  const all = useMemo(() => compare(old, text), [old, text]), list = useMemo(() => around(all), [all]), n = (how: string) => all.filter(l => l.how === how).length;
  return (
    <>
      <p className="read">Thêm {n('+')} dòng, bớt {n('-')} dòng.{old.endsWith('\n') !== text.endsWith('\n') && (text.endsWith('\n') ? ' Cuối file có thêm dấu xuống dòng.' : ' Cuối file không còn dấu xuống dòng.')}</p>
      <div className="lines compare" tabIndex={0} aria-label="Khác biệt">{list.slice(0, 3000).map((l, i) => (l ? <div key={i} className={l.how === '+' ? 'add' : l.how === '-' ? 'del' : ''}><i>{l.a ?? ''}</i><i>{l.b ?? ''}</i><code>{l.how} {l.text}</code></div> : <div key={i} className="skip"><i>...</i></div>))}</div>
    </>
  );
}

type Props = { path: string; ops: Ops; onInfo: (i: Info) => void; onSaved: () => void; onClose: () => void; say: (t: string) => void };
/** Edits one file: write, look at what would change, then send it, with a way back. */
export function Editor({ path, ops, onInfo, onSaved, onClose, say }: Props) {
  const { info, press } = ops, [file, setFile] = useState<OpenFile | null>(null), [draft, setDraft] = useState(''), [view, setView] = useState<'write' | 'check' | 'done'>('write');
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState(''), [got, setGot] = useState<Saved | null>(null), [copy, setCopy] = useState(false), [leave, setLeave] = useState(false), box = useRef<EditorView | null>(null);
  const read = useCallback(async (keep?: string) => {
    setBusy('Đang mở...'); setError('');
    try { const f = await call('file_open', { session: info.id, path }); setFile(f); setDraft(keep ?? f.text); setDirty(keep !== undefined && keep !== f.text); setGot(null); setView('write'); } catch (e) { setError(why(e)); }
    setBusy('');
  }, [info.id, path]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => { hold('edit', dirty ? `Chữ bạn vừa sửa trong ${written(path)} chưa được ghi vào server.` : null); return () => hold('edit', null); }, [dirty, path]);
  const text = () => box.current?.state.doc.toString() ?? draft;
  const review = () => { const t = text(); if (t === file!.text) return; setDraft(t); setGot(null); setView('check'); };
  const act = async (what: string, job: () => Promise<Saved>, then: (r: Saved) => void) => {
    setBusy(what); setError(''); setGot(null);
    try {
      const r = await job();
      if (r.ok) { setDirty(false); onSaved(); then(r); } else setGot(r);
    } catch (e) { setError(e instanceof Fail && e.code === 'read_only' ? 'Server đã tự về Chỉ xem vì để yên lâu. Bật Thao tác lại rồi lưu, chữ bạn sửa vẫn còn đây.' : why(e)); }
    setBusy('');
  };
  const save = (keep = false) => act('Đang ghi...', () => call('file_save', { session: info.id, path, sum: file!.sum, text: draft, keep, copy }), r => { setFile({ ...file!, text: draft, sum: r.sum }); setGot(r); setView('done'); });
  const undo = () => act('Đang trả lại...', () => call('file_undo', { session: info.id, path }), r => { say(r.text); void read(); });
  const raise = async () => { try { onInfo((await talk<{ session: Info }>('elevate', { session: info.id })).session); await read(dirty ? text() : undefined); } catch (e) { setError(why(e)); } };
  const bye = () => { if (busy) return; if (dirty) setLeave(true); else onClose(); };
  /** The unit that uses this file, once it has something new to read. */
  const next = async () => {
    const [id, verb] = got!.next!;
    try { const a = (await call('look', { session: info.id, id })).acts?.find(x => x.verb === verb) ?? null; if (!a) return setError(`Chưa thấy cách ${verb} ${split(id)[1]} trên server này.`); onClose(); press(id, a); } catch (e) { setError(why(e)); }
  };
  const lost = got && !got.ok, unsure = lost && !got.back && !got.conflict && got.sum !== '' && got.sum !== file?.sum;
  return (
    <Modal wide title={<>{last(path)}<small className="path">{[written(path), file?.owner, file?.mode, info.word].filter(Boolean).join(' · ')}</small></>} onClose={bye}>
      <div className="editor">
        {error && <p className="note crit" role="alert">{error}</p>}
        {file && !file.writable && <p className="note warn">Tài khoản này không ghi được file này, nên chỉ xem được. {rises(info) && <button className="mini" onClick={() => void raise()}>Dùng sudo</button>}</p>}
        {!file ? <p className="read" role="status">{busy}</p>
          : view === 'write' ? <Field file={file} text={draft} box={box} onDirty={setDirty} onSave={review} />
          : view === 'check' ? <>
            {got && <><p className="note crit" role="alert">{got.text}</p>{got.said && <pre className="said">{got.said}</pre>}</>}
            <Changes old={file.text} text={draft} />
            <label className="tick"><input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} /><span>Để lại một bản cũ ngay cạnh file, trên server<small>Bình thường app chỉ giữ bản cũ trong RAM để hoàn tác, server không có thêm file nào</small></span></label>
            {file.check && <p className="hint">Ghi xong sẽ chạy <code>{file.check === 'JSON' ? 'kiểm tra JSON' : file.check}</code>. Nếu báo sai thì tự trả lại nội dung cũ.</p>}
          </> : got && <>
            <p className="note ok" role="status">{got.text}{got.copy && <> Bản cũ ở <code>{got.copy}</code></>}</p>
            {got.said && <pre className="said">{got.said}</pre>}
            {!got.next && !file.check && <p className="hint">Chương trình đang chạy chỉ thấy nội dung mới khi nó đọc lại file, thường là sau khi nạp lại hoặc khởi động lại.</p>}
          </>}
      </div>
      <div className="btns">
        {file && view === 'write' && <><button className="main" disabled={!dirty || !!busy || !file.writable} onClick={review}>Xem lại rồi ghi</button><button onClick={bye}>Đóng</button><span className="hint">Đang hiện nội dung thật, gồm cả mật khẩu nếu file có. Ctrl+F tìm và thay.</span></>}
        {file && view === 'check' && <>
          {got?.denied && rises(info) && <button className="main" onClick={() => void raise()}>Dùng sudo</button>}
          {got?.conflict ? <button className="main" disabled={!!busy} onClick={() => void read(draft)}>Mở bản mới, giữ chữ của tôi</button> : unsure ? <button className="main" disabled={!!busy} onClick={() => void undo()}>Hoàn tác</button> : <button className="main" data-first disabled={!!busy} onClick={() => void save()}>{busy || (lost ? 'Thử lại' : 'Ghi vào server')}</button>}
          {got?.checked && !got.ok && <button className="danger" disabled={!!busy} onClick={() => void save(true)}>Vẫn ghi dù báo sai</button>}
          <button disabled={!!busy} onClick={() => setView('write')}>Sửa tiếp</button>
        </>}
        {file && view === 'done' && <>
          {got?.next && <button className="main" onClick={() => void next()}>{got.next[1] === 'daemon-reload' ? 'Nạp lại file unit' : `${got.next[1] === 'restart' ? 'Khởi động lại' : 'Nạp lại'} ${split(got.next[0])[1].replace(/\.service$/, '')}`}</button>}
          <button disabled={!!busy} onClick={() => void undo()}>{busy || 'Hoàn tác'}</button><button disabled={!!busy} onClick={() => { setGot(null); setView('write'); }}>Sửa tiếp</button><button data-first onClick={onClose}>Đóng</button>
        </>}
        {!file && !busy && <button onClick={onClose}>Đóng</button>}
      </div>
      {leave && <Confirm title="Bỏ những gì đã sửa?" yes="Bỏ" danger onYes={onClose} onClose={() => setLeave(false)}><p>Chữ bạn vừa sửa trong {last(path)} chưa được ghi vào server.</p></Confirm>}
    </Modal>
  );
}
