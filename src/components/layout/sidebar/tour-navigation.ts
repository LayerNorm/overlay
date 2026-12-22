export const NAVIGATION_EVENT = 'overlay:navigation'

/** Opens or closes the narrow layout's navigation drawer from anywhere in the app. */
export function setNavigationOpen(open: boolean) {
  window.dispatchEvent(new CustomEvent(NAVIGATION_EVENT, { detail: { open } }))
}

export function getMobileTourHost() {
  return window.matchMedia('(max-width: 767px)').matches
    ? document.querySelector<HTMLElement>('[data-mobile-tour-host]')
    : null
}

export function subscribeToMobileTourHost(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { childList: true, subtree: true })
  window.addEventListener('resize', onChange)
  return () => { observer.disconnect(); window.removeEventListener('resize', onChange) }
}
