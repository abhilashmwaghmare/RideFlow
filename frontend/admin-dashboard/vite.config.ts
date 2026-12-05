import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      '/api': 'http://localhost:8000',
      '/socket.io/location': {
        target: 'http://localhost:8006',
        ws: true,
        rewrite: (p) => p.replace(/^\/socket\.io\/location/, '/socket.io'),
      },
      '/socket.io/notifications': {
        target: 'http://localhost:8008',
        ws: true,
        rewrite: (p) => p.replace(/^\/socket\.io\/notifications/, '/socket.io'),
      },
    },
  },
});
