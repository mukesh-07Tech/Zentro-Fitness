import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

// Two entry points: the marketing website (index.html, unchanged design) and the portal SPA (app/index.html).
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'spa-fallback-middleware',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url || '';
          if (url === '/login' || url.startsWith('/login?')) {
            const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
            res.writeHead(302, { Location: '/app/#/login' + query });
            return res.end();
          }
          if (url === '/gym/signup' || url.startsWith('/gym/signup?') || url === '/register/gym' || url.startsWith('/register/gym?')) {
            const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
            res.writeHead(302, { Location: '/app/#/register/gym' + query });
            return res.end();
          }
          if (url === '/pricing' || url.startsWith('/pricing?')) {
            res.writeHead(302, { Location: '/app/#/pricing' });
            return res.end();
          }
          next();
        });
      }
    }
  ],
  build: { rollupOptions: { input: { main: r('./index.html'), app: r('./app/index.html') } } },
});
