import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app is served by the FastAPI server at the site's root (see server/app.py). In development, `npm run dev` proxies /api to a
// server started with `uvicorn server.app:app --port 8000`.
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8000', '/data': 'http://localhost:8000' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
