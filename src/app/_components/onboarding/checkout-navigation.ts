import { isChromeExtensionFrame, navigateToExternalFlow } from '@/components/chrome/chrome-extension'

export function navigateToOnboardingCheckout(url: string) {
  // The side panel stays on this page (checkout opens in a tab), so its unload warning must keep working.
  if (isChromeExtensionFrame()) {
    navigateToExternalFlow(url)
    return
  }
  const suppressWarning = (event: BeforeUnloadEvent) => event.stopImmediatePropagation()
  window.addEventListener('beforeunload', suppressWarning, { capture: true, once: true })
  try {
    navigateToExternalFlow(url)
  } catch (error) {
    window.removeEventListener('beforeunload', suppressWarning, true)
    throw error
  }
}
