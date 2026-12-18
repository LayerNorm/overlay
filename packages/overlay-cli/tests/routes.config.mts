import { mergeConfig } from 'vitest/config'
import config from '../../../vitest.unit.config.mjs'

export default mergeConfig(config, {
  test: { include: ['packages/overlay-cli/tests/routes.test.ts'], testTimeout: 60000 },
})
