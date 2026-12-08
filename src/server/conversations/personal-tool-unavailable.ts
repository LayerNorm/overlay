/** A tool this run was given isn't offered right now, for example because the person's Mac is offline. */
export class PersonalToolUnavailableError extends Error {
  constructor(toolName: string) {
    super(`Tool ${toolName} is no longer available for this durable run.`)
    this.name = 'PersonalToolUnavailableError'
  }
}
