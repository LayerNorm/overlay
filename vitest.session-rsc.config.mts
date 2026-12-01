import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: fileURLToPath(new URL('./src/', import.meta.url)) },
      {
        find: /^@layernorm\/overlay-agent-bridge-protocol$/,
        replacement: fileURLToPath(new URL('./packages/overlay-agent-bridge-protocol/src/index.ts', import.meta.url)),
      },
      { find: /^@layernorm\/overlay-agent-bridge-protocol\/(.+)$/, replacement: `${fileURLToPath(new URL('./packages/overlay-agent-bridge-protocol/src/', import.meta.url))}$1.ts` },
    ],
  },
  test: {
    environment: 'node',
    include: ['src/server/auth/session.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    passWithNoTests: false,
  },
})
