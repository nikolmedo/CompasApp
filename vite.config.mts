import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// index.html allows the dev server's hot reload socket so one file serves `npm run dev`. The built page never
// connects to it, so the production CSP drops that source.
const DEV_SOCKET = / ws:\/\/localhost:5183/g
const stripDevSocket = (): Plugin => ({
  name: 'strip-dev-socket',
  apply: 'build',
  transformIndexHtml: (html) => html.replace(DEV_SOCKET, ''),
})

// Relative base so the built files load from file:// inside Electron.
export default defineConfig({
  base: './',
  plugins: [react(), stripDevSocket()],
  server: { port: 5183, strictPort: true },
})
