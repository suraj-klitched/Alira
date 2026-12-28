import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/',
  publicDir: false,
  build: {
    outDir: 'dist-v3',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022'
  }
});
