import { mergeConfig } from 'vitest/config'
import config from '../../../vitest.unit.config.mjs'

export default mergeConfig(config, {
  test: { include: ['apps/cli/tests/routes.test.ts'], testTimeout: 60000 },
})
