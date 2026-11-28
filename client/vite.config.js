import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The dev proxy forwards /api to the Express server, so the browser sees one origin
// and the frontend needs no environment variables (and never sees JWT_SECRET).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:5050' },
  },
});
