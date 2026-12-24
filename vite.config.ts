import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // Vite's own default starts at Safari 16.4. Before 15.4 there is no <dialog>, which the microphone setup needs.
  build: { target: ['chrome111', 'edge111', 'firefox114', 'safari15.4'] },
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': 'http://127.0.0.1:5174' } },
  test: { include: ['tests/**/*.test.ts'] },
})
