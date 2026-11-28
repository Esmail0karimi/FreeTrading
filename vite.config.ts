import { defineConfig } from 'vite';

// GitHub Pages serves the site from https://<user>.github.io/FreeTrading/
export default defineConfig({
  base: process.env.BASE_PATH ?? '/FreeTrading/',
  build: { target: 'es2020', sourcemap: true },
});
