import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Makes "your files are never uploaded" something the browser enforces: the built
 * page may only connect to its own address. Left out in development, where Vite
 * needs inline scripts.
 */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' blob: data:",
        "font-src 'self' data: blob:",
        "connect-src 'self' blob: data:",
        "worker-src 'self' blob:",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; '),
    },
  }],
}

/** Lists the app's code files, so the service worker can store them all for offline use. */
const offlineList: Plugin = {
  name: 'offline-list',
  apply: 'build',
  generateBundle(_, bundle) {
    this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify(Object.keys(bundle).filter((file) => file.startsWith('assets/'))) })
  },
}

export default defineConfig({
  // Relative paths let the same build work at a domain root or on GitHub Pages.
  base: './',
  plugins: [react(), contentSecurityPolicy, offlineList],
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/unit/**/*.test.ts'] },
})
