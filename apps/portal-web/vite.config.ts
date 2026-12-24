import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Monaco (components/monacoSetup.ts) loads its language modes with dynamic imports: pre-bundle it when the dev server starts,
  // otherwise the first editor page makes Vite re-bundle mid-session and the language mode fails ("504 Outdated Optimize Dep").
  optimizeDeps: { include: ['monaco-editor', '@monaco-editor/react'] },
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.VITE_API_TARGET ?? 'http://localhost:4000', changeOrigin: true } },
  },
});
