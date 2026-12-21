import type { Capability, Method } from '@overlay/desktop-bridge'

/**
 * What only the Mac app has: the floating window, screenshots, and the Chrome extension's link to threads on this
 * computer. The page hides them elsewhere, and their IPC methods are refused too.
 */
const macOnly = new Set<Capability>(['attention', 'capture', 'chromeLocal'])

export function supportsCapability(platform: NodeJS.Platform, capability: Capability): boolean {
  return platform === 'darwin' || !macOnly.has(capability)
}

export function supportsMethod(platform: NodeJS.Platform, method: Method): boolean {
  if (platform === 'darwin') return true
  // Screen Recording and Accessibility are macOS permissions.
  return method !== 'localComputer.requestPermission' && !macOnly.has(method.split('.')[0] as Capability)
}
