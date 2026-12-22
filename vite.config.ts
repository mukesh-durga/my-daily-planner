import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { renameSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// One build output: dist/Planner.html — a single self-contained file (JS, CSS, fonts inlined).
export default defineConfig({
  plugins: [
    react(),
    viteSingleFile({ removeViteModuleLoader: true }),
    {
      name: 'rename-to-planner-html',
      closeBundle() {
        const from = resolve(import.meta.dirname, 'dist/index.html');
        if (existsSync(from)) renameSync(from, resolve(import.meta.dirname, 'dist/Planner.html'));
      },
    },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  server: { host: '127.0.0.1', port: 5178, proxy: { '/api': 'http://127.0.0.1:4178' } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
