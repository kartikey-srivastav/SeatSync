import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/ws': { target: 'ws://localhost:8083', ws: true }, '/api': 'http://localhost:8083', '/v3/api-docs': 'http://localhost:8083', '/swagger-ui': 'http://localhost:8083', '/swagger-ui.html': 'http://localhost:8083' } },
})
