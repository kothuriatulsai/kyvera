/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // shared-types compiles to CommonJS for the API's plain-Node runtime.
      // The browser can't run CommonJS and Vite's dev server serves linked
      // workspace packages as-is, so point the web app at the TS source
      // instead (Vite compiles it like any other app file). This also means
      // edits to shared-types show up in the web app without a rebuild.
      '@kyvera/shared-types': fileURLToPath(
        new URL('../../packages/shared-types/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Same fix as apps/api/vitest.config.ts, for an analogous reason: running
    // 15 files' worth of jsdom environments in parallel worker threads puts
    // real, variable CPU contention on this machine, which showed up as a
    // genuine intermittent failure in auth.test.tsx's token-refresh flow
    // (reproducible only under full-suite load, never in isolation, and only
    // about 1 in 9 full runs) - not a logic bug in that test, but timing
    // sensitivity in AuthProvider's async refresh/retry chain that only
    // surfaces when the event loop is slowed down by unrelated parallel work.
    // Running files sequentially removes the contention instead of chasing
    // the exact interleaving that triggers it.
    fileParallelism: false,
  },
})
