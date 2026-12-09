import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { CHROME_HOME_PATH, isChromeExtensionFrame } from '@/components/chrome/chrome-extension'
import { DESKTOP_HOME_PATH } from '@/shared/auth/desktop-home'

/** Where a page goes after signing out: the desktop app and the Chrome side panel have their own signed-out homes instead of the website. */
export function signedOutHomePath(): string {
  return isDesktopShell() ? DESKTOP_HOME_PATH : isChromeExtensionFrame() ? CHROME_HOME_PATH : '/'
}
