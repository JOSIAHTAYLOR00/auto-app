import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  root: 'src/ui/client',
  base: '/',
  build: {
    outDir: resolve(__dirname, 'dist/ui-dist'),
    emptyOutDir: true,
  },
  server: {
    port: 3847,
    proxy: {
      '/api': 'http://localhost:3847',
      '/ws': {
        target: 'ws://localhost:3847',
        ws: true,
      },
    },
  },
});
