import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// One self-contained HTML file, the recorded sample included: opens offline, loads nothing from the internet.
// The sign for a letter that cannot be read is written as an escape, since some places that take the page see it as damage to the file.
const escapes = { name: 'escapes', generateBundle: (_: unknown, all: Record<string, { type: string; code?: string }>) => { for (const f of Object.values(all)) if (f.code) f.code = f.code.replaceAll('\ufffd', '\\ufffd'); } };
export default defineConfig({ plugins: [react(), escapes, viteSingleFile()], assetsInclude: ['**/*.gz'] });
