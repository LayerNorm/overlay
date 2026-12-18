import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
export default defineConfig({
  root,
  resolve: { alias: {
    '@': root + 'src',
    '@overlay/agent-runtime': root + 'packages/overlay-agent-runtime/src',
    '@layernorm/overlay-agent-bridge-protocol': root + 'packages/overlay-agent-bridge-protocol/src',
  } },
  test: { include: ['scripts/harbor/trial.spec.ts'], testTimeout: 3600000 },
})
