'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { CHROME_HOME_PATH, isChromeExtensionFrame } from './chrome-extension'

/**
 * Sends the website's sign-in pages to the side panel's own home. The server redirects a signed-out `/app/w/...` load
 * to sign-in before the app (and `ChromeExtensionSignedOut`) mounts, and sign-in providers refuse to be framed.
 */
export function ChromeExtensionSignInRedirect() {
  const router = useRouter()
  useEffect(() => {
    if (isChromeExtensionFrame()) router.replace(CHROME_HOME_PATH)
  }, [router])
  return null
}
