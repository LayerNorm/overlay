/** Words and rules of Settings › Slack, shared by the web and the phone (internal/develop/slack-integration.md). */

/** What `?slack=` means when Slack sends the person back. */
export const SLACK_RESULTS: Record<string, string> = {
  installed: 'Overlay was added to Slack.',
  linked: 'Your Slack account is linked.',
}

/** What `?slackError=` means. */
export const SLACK_ERRORS: Record<string, string> = {
  not_configured: 'Slack isn’t set up on this deployment.',
  not_installed: 'Add Overlay to Slack before linking your account.',
  forbidden: 'Only workspace owners and admins can add Overlay to Slack.',
  other_workspace: 'That Slack workspace is already connected to another Overlay workspace.',
  other_team: 'This Overlay workspace is connected to a different Slack workspace.',
  enterprise_install: 'Overlay can’t be installed org-wide on Enterprise Grid yet; install it in a single workspace.',
  cancelled: 'Slack was cancelled.',
  expired: 'That link expired. Try again.',
  signed_in_as_someone_else: 'You were signed in to Overlay as someone else. Try again.',
}

export const SLACK_WHO_CAN_ASK = [
  { value: 'linked', label: 'All linked members' },
  { value: 'everyone', label: 'Everyone except blocked' },
  { value: 'specific', label: 'Only allowed people' },
] as const

/** The browser address that adds Overlay to Slack (`install`) or links the person's Slack account (`link`), then comes back to `returnTo`. */
export function slackFlowPath(path: 'install' | 'link', workspaceId: string, returnTo: string): string {
  return '/api/v1/integrations/slack/' + path + '?' + new URLSearchParams({ workspaceId, returnTo }).toString()
}

/** Whether a linked person may ask Overlay under the rule, and what switching them saves. */
export function slackPersonAccess(rule: 'everyone' | 'specific', access: 'allowed' | 'blocked' | null): { canAsk: boolean; next: 'allowed' | 'blocked' | null } {
  if (rule === 'specific') return access === 'allowed' ? { canAsk: true, next: null } : { canAsk: false, next: 'allowed' }
  return access === 'blocked' ? { canAsk: false, next: null } : { canAsk: true, next: 'blocked' }
}
