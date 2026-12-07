import { associationKey, canonicalGitHubPullRequestUrl, isFailure, isRecord, MAX_ARRAY_ITEMS, MAX_TEXT_LENGTH } from './thread-pull-request-json'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'

const MAX_DEPTH = 6

type GhCall = { toolInput: Record<string, unknown>; toolOutput: unknown }

type CreatedPullRequest = {
  observation: { owner: string; repo: string; number: number; url: string; title: string; state: WorkspaceThreadPullRequest['state'] }
  operation: 'create'
}

const GH_PR_CREATE = /\bgh\s+pr\s+create\b/
const PULL_REQUEST_URL = /https:\/\/github\.com\/[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}\/pull\/[1-9]\d{0,9}(?![\w/])/g
const MAX_SCANNED_STRINGS = 64

/** The strings in a tool's input or output, bounded, for reading commands and what they printed. */
function stringsIn(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length >= MAX_SCANNED_STRINGS || depth > MAX_DEPTH) return out
  if (typeof value === 'string') {
    if (value.length <= MAX_TEXT_LENGTH) out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value.slice(0, MAX_ARRAY_ITEMS)) stringsIn(item, out, depth + 1)
  } else if (isRecord(value)) {
    for (const item of Object.values(value).slice(0, MAX_ARRAY_ITEMS)) stringsIn(item, out, depth + 1)
  }
  return out
}

type GhCreate = { title?: string; draft: boolean }

/** A `gh pr create` command in the call's input, with the title and draft flag it was given. */
function ghPullRequestCreate(call: GhCall): GhCreate | null {
  const command = stringsIn(call.toolInput).find(text => GH_PR_CREATE.test(text))
  if (!command) return null
  const args = command.slice(command.search(GH_PR_CREATE))
  const quoted = /(?:--title|-t)(?:=|\s+)(?:"((?:[^"\\]|\\.){1,512})"|'([^']{1,512})')/.exec(args)
  const title = (quoted?.[1]?.replace(/\\(.)/g, '$1') ?? quoted?.[2])?.trim()
  return { ...(title ? { title } : {}), draft: /(?:^|\s)(?:--draft|-d)(?=\s|$)/.test(args) }
}

/** The pull request links a call printed, such as the one `gh pr create` prints when it succeeds. */
function printedPullRequests(call: GhCall): Array<{ owner: string; repo: string; number: number; url: string }> {
  if (isRecord(call.toolOutput) && isFailure(call.toolOutput)) return []
  const found = new Map<string, { owner: string; repo: string; number: number; url: string }>()
  for (const text of stringsIn(call.toolOutput)) {
    for (const [url] of text.matchAll(PULL_REQUEST_URL)) {
      const identity = canonicalGitHubPullRequestUrl(url)
      if (identity) found.set(associationKey(identity), identity)
    }
  }
  return [...found.values()]
}

/**
 * Pull requests opened with `gh pr create` on a computer. The command and the link it prints can be in one call, or in
 * a terminal session's later output, so a link counts once a create command has run in the same reply.
 */
export function ghCreateChanges<Call extends GhCall>(
  after: Map<string, Call>,
  isNew: (toolCallId: string, call: Call) => boolean,
): CreatedPullRequest[] {
  const changes: CreatedPullRequest[] = []
  let pending: GhCreate | null = null
  for (const [toolCallId, call] of after) {
    pending = ghPullRequestCreate(call) ?? pending
    if (!pending) continue
    const printed = printedPullRequests(call)
    if (printed.length !== 1) continue
    if (isNew(toolCallId, call)) {
      changes.push({
        observation: { ...printed[0], title: pending.title ?? `Pull request #${printed[0].number}`, state: pending.draft ? 'draft' : 'open' },
        operation: 'create',
      })
    }
    pending = null
  }
  return changes
}
