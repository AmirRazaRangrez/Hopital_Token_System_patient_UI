import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative base ensures Electron loading dist/index.html over file:// works seamlessly
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
});
