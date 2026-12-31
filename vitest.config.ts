import { defineConfig } from 'vitest/config'

/** The core is plain TypeScript, so it is tested without any window. */
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } })
