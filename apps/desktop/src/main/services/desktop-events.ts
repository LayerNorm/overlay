import { chromeLocal } from './chrome-local'
import { BRIDGE_EVENT, type Events } from '@overlay/desktop-bridge'
import { remoteWindows, sameOrigin } from './web-shell'
export function emitDesktopEvent<E extends keyof Events>(name: E, value: Events[E]): void {
  if (name.startsWith('localThreads.')) chromeLocal?.event(name, value)
  for (const contents of remoteWindows)
    if (!contents.isDestroyed() && sameOrigin(contents.getURL()))
      contents.send(BRIDGE_EVENT, name, value)
}
