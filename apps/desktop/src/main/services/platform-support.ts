import type { Capability, Method } from '@overlay/desktop-bridge'

// The first Windows and Linux builds use the cloud workspace. Do not expose
// a Mac-only operation via IPC just because the UI normally hides it.
const cloudCapabilities = new Set<Capability>(['auth', 'authSignUp', 'window', 'notifications', 'diagnostics'])
export function supportsCapability(platform: NodeJS.Platform, capability: Capability): boolean {
  return platform === 'darwin' || cloudCapabilities.has(capability)
}

export function supportsMethod(platform: NodeJS.Platform, method: Method): boolean {
  return platform === 'darwin' || method === 'handshake' ||
    cloudCapabilities.has(method.split('.')[0] as Capability)
}
