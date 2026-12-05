import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Serves packages/viewer/public/kb-bundle.json at /kb-bundle.json (written by `pnpm validate`).
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, open: false },
});
