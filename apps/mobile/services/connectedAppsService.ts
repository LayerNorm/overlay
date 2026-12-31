import * as WebBrowser from 'expo-web-browser'
import { GITHUB_RESULTS } from '../../../src/shared/integrations/github-connect'
import { SLACK_ERRORS, slackFlowPath } from '../../../src/shared/integrations/slack-connect'
import { AUTH_BASE_URL } from './appConfig'
import { mobileOverlayAppClient } from './overlayClient'

/** The server page that hands a finished sign-in back to the app, and the address it opens. */
const RETURN_TO = '/auth/native/connected'
const RETURN_URL = 'overlay://connected'

/** What went wrong, in words for the person. */
export class ConnectError extends Error {
  constructor(message: string, readonly code: string) { super(message) }
}

/** Opens a sign-in in the browser. True when it finished, false when the person closed it. */
async function signIn(path: string, errorKey: string, messages: Record<string, string>, fallback: string): Promise<boolean> {
  const result = await WebBrowser.openAuthSessionAsync(AUTH_BASE_URL + path, RETURN_URL)
  if (result.type !== 'success') return false
  const code = new URL(result.url).searchParams.get(errorKey)
  if (code === 'cancelled') return false
  if (code) throw new ConnectError(messages[code] ?? fallback, code)
  return true
}

export const connectGitHub = (workspaceId: string) =>
  signIn(mobileOverlayAppClient.github.connectUrl(workspaceId, RETURN_TO), 'githubError', GITHUB_RESULTS, GITHUB_RESULTS.connect_failed)

/** GitHub's own page, where people choose which repositories Overlay may open. It ends when they close it. */
export const chooseGitHubRepositories = () =>
  WebBrowser.openAuthSessionAsync(AUTH_BASE_URL + mobileOverlayAppClient.github.installUrl(), RETURN_URL)

/** Adds Overlay to a Slack workspace, or links the person's own Slack account. */
export const connectSlack = (step: 'install' | 'link', workspaceId: string) =>
  signIn(slackFlowPath(step, workspaceId, RETURN_TO), 'slackError', SLACK_ERRORS, 'Slack couldn’t finish. Try again.')
