/** Why an action was not done, in words for the agent. */
export class ActionError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
