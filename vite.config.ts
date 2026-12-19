import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/app/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/legal': `http://127.0.0.1:${process.env.API_PORT || 8787}`, '/api': `http://127.0.0.1:${process.env.API_PORT || 8787}` },
  },
});
