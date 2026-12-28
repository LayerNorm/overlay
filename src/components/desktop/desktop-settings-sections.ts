import type { OverlayIconName } from '@overlay/app-core'
import type { Capability } from '@overlay/desktop-bridge'

/** Browser, only in the Chrome side panel: it controls the Chrome that panel is in. */
export function chromeSettingsSections(inSidePanel: boolean): Array<{ id: string; label: string; icon: OverlayIconName; order: number }> {
  return inSidePanel ? [{ id: 'browser', label: 'Browser', icon: 'chrome', order: 100 }] : []
}

/** Desktop, only in the desktop app, and Import everywhere: export files on any surface, this computer's chats in the app. */
export function desktopSettingsSections(capabilities: readonly Capability[] | undefined): Array<{ id: string; label: string; icon: OverlayIconName; order: number }> {
  return [
    ...(capabilities ? [{ id: 'desktop', label: 'Desktop', icon: 'laptop' as const, order: 100 }] : []),
    { id: 'import', label: 'Import', icon: 'import', order: 101 },
  ]
}
