import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// One self-contained HTML file, the recorded sample included: opens offline, loads nothing from the internet.
export default defineConfig({ plugins: [react(), viteSingleFile()], assetsInclude: ['**/*.gz'] });
