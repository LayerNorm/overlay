const STATUS: Record<string, string> = { ready: 'On', stopped: 'Off', provisioning: 'Getting ready', error: 'Needs attention' }

/** What an agent's Computer row says. Nothing until it has loaded, so it never claims there is no computer. */
export function computerStatusLabel(computer: { status: string } | null | undefined): string {
  if (computer === undefined) return ''
  return computer ? STATUS[computer.status] ?? 'Unavailable' : 'None'
}
