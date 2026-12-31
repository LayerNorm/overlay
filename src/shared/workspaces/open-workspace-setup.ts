/** Opens the conversation that creates and sets up a workspace, over whatever page is open. */
const EVENT = 'overlay:create-workspace'

export function openWorkspaceSetup(): void {
  window.dispatchEvent(new Event(EVENT))
}
export function onOpenWorkspaceSetup(listener: () => void): () => void {
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}
