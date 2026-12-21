import { expect, it } from 'vitest'
import { capabilities, methodSchemas } from '@overlay/desktop-bridge'
import { supportsCapability, supportsMethod } from './platform-support'

it.each(['win32', 'linux'] as const)('gives %s everything but the Mac-only features and their IPC methods', (platform) => {
  expect(capabilities.filter((capability) => !supportsCapability(platform, capability)).sort()).toEqual(['attention', 'capture', 'chromeLocal'])
  for (const method of Object.keys(methodSchemas) as (keyof typeof methodSchemas)[]) {
    expect(supportsMethod(platform, method)).toBe(!/^(attention\.|capture\.|localComputer\.requestPermission$)/.test(method))
    expect(supportsMethod('darwin', method)).toBe(true)
  }
})
