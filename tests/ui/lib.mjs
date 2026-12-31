// Drives the page the way a person does, and fails on anything the browser complains about.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
export const SHOTS = process.env.SHOTS ?? '/tmp/ui-shots';
mkdirSync(SHOTS, { recursive: true });

export async function browser(args = []) {
  // Without a language of UTF-8 the browser does not find files whose names have marks.
  return chromium.launch({ executablePath: process.env.CHROMIUM, env: { ...process.env, LC_ALL: 'C.UTF-8' }, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...args] });
}
/** A page that remembers every complaint. */
export async function page(b, options = {}) {
  const c = await b.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1, reducedMotion: 'reduce', ...options }), p = await c.newPage();
  p.trouble = [];
  // A refused call shows up as a failed request; the page itself says what went wrong. THREE.Clock is a note from three.js to react-three-fiber.
  p.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource|GPU stall|WebGL|swiftshader|THREE.Clock/i.test(m.text())) p.trouble.push(m.text()); });
  p.on('pageerror', e => p.trouble.push(String(e)));
  p.shot = name => p.screenshot({ path: `${SHOTS}/${name}.png` });
  return p;
}
/** The first of these a person can see: servers that are open but not on screen keep their page behind it. */
export const visible = l => l.filter({ visible: true }).first();
/** Opens a menu and takes something from it. */
export async function pick(p, menu, item) {
  const at = visible(p.getByRole('button', { name: menu, exact: true }));
  if (await at.getAttribute('aria-expanded') !== 'true') await at.click();
  await visible(p.locator('.pop').getByRole('button', { name: item, exact: typeof item === 'string' })).click();
}
/** The names and readings on the scene. */
export const pins = p => p.locator('.labels .call:not(.off), .labels span').evaluateAll(l => l.filter(e => e.style.display !== 'none' && e.offsetParent).map(e => [...e.children].map(x => x.textContent).filter(Boolean).join(': ') || e.textContent));
/** What a person would call broken: a page wider than the screen, buttons cut off or too small to hit. */
export const layout = p => p.evaluate(() => {
  const out = [], w = innerWidth, seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  if (document.documentElement.scrollWidth > w + 1) out.push(`trang rộng ${document.documentElement.scrollWidth} trên màn ${w}`);
  const scrolls = e => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(x).overflowX)) return true; return false; };
  for (const e of document.querySelectorAll('button,input,a,h1,h2,h3,p,label')) {
    if (!seen(e)) continue;
    const r = e.getBoundingClientRect(), name = `${e.tagName} "${(e.textContent || e.placeholder || '').trim().slice(0, 40)}"`;
    if ((r.right > w + 1 || r.left < -1) && !scrolls(e)) out.push(`${name} tràn khỏi màn hình`);
    if (e.tagName === 'BUTTON' && r.height < 20 && !e.closest('.lines,td,dd,.path,.hint')) out.push(`${name} quá thấp để bấm: ${Math.round(r.height)}`);
  }
  return out;
});
