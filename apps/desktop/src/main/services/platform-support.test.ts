import { expect, it } from 'vitest'
import { capabilities, methodSchemas } from '@overlay/desktop-bridge'
import { supportsCapability, supportsMethod } from './platform-support'

it.each(['win32', 'linux'] as const)('restricts %s to cloud features and their IPC methods', (platform) => {
  expect(capabilities.filter(c => supportsCapability(platform, c)).sort()).toEqual([
    'auth', 'authSignUp', 'diagnostics', 'notifications', 'window'
  ])
  expect(supportsMethod(platform, 'handshake')).toBe(true)
  expect(supportsMethod(platform, 'auth.signIn')).toBe(true)
  for (const method of Object.keys(methodSchemas) as (keyof typeof methodSchemas)[]) {
    if (!/^(handshake$|auth\.|window\.|notifications\.|diagnostics\.)/.test(method))
      expect(supportsMethod(platform, method)).toBe(false)
    expect(supportsMethod('darwin', method)).toBe(true)
  }
})
