/** The mode (Workspace or Personal) things are created in, for services outside React. ModeProvider keeps it current. */
let currentMode: 'personal' | 'workspace' = 'workspace'

export function setCurrentMode(mode: 'personal' | 'workspace'): void {
  currentMode = mode
}

/** Workspace mode needs the Teams plan. Null until the open workspace's plan is known. */
let workspaceModeAvailable: boolean | null = null

export function setWorkspaceModeAvailable(available: boolean | null): void {
  workspaceModeAvailable = available
}

export function getWorkspaceModeAvailable(): boolean | null {
  return workspaceModeAvailable
}

export function getCurrentMode(): 'personal' | 'workspace' {
  return currentMode
}
