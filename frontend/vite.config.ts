import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { contentPolicy } from './csp.ts'

export default defineConfig({
  plugins: [react(), tailwindcss(), contentPolicy()],
  base: './',
  // Every font and drawing stays a file. As data: addresses the page's policy would refuse them.
  build: { assetsInlineLimit: 0 },
  server: {
    port: 5173,
    // The backend and Electron only accept 5173, so stop instead of moving to another port.
    strictPort: true,
  },
})
