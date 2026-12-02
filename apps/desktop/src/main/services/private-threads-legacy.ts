import type { Input, Results } from '@overlay/desktop-bridge'

/**
 * The bridge calls from before `localThreadPages`, kept working on an Agent Host that only returns pages: a server that
 * is older than this app (self-hosted, or a page opened before an update) still makes them. Delete this file, and the
 * branches that use it, once every supported server's page uses `localThreadPages`. The branches for an older host
 * (`!supportsPages()`) can go as soon as the bundled host is 0.10.0.
 */
type Send = Input<'localThreads.send'>
type LegacySend = Extract<Send, { messages: unknown }>

/** `list` returned at most this many threads. */
const WHOLE_LIST = 500

export function hasPages(input: Send): input is Exclude<Send, LegacySend> {
  return 'input' in input
}

export async function wholeList(
  read: (after?: string) => Promise<Results['localThreads.list']>
): Promise<Results['localThreads.list']> {
  const { threads, running, next: first } = await read()
  let next = first
  while (next && threads.length < WHOLE_LIST) {
    const page = await read(next)
    threads.push(...page.threads)
    next = page.next
  }
  return { threads: threads.slice(0, WHOLE_LIST), running }
}

export async function wholeThread(
  read: (page?: { before: string }) => Promise<Results['localThreads.get']>
): Promise<Results['localThreads.get']> {
  const latest = await read()
  const pages = [latest.messages]
  let older = latest.older
  while (older) {
    const page = await read({ before: older })
    pages.push(page.messages)
    older = page.older
  }
  return { thread: latest.thread, running: latest.running, messages: pages.reverse().flat() }
}

/**
 * What an old page's transcript adds: its last message, or the answers in its last reply. Only these are used. The host
 * has the rest and checks the answers against it.
 */
export function legacyInput(messages: LegacySend['messages']): Exclude<Send, LegacySend>['input'] {
  const last = messages.at(-1) as Results['localThreads.get']['messages'][number]
  if (last.role === 'user') {
    const text = last.parts.map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('\n')
    return { message: { id: last.id, text } }
  }
  return {
    approvals: last.parts.flatMap((part) => {
      const approval = part.approval as { id: string; approved: boolean; reason?: string } | undefined
      return part.state === 'approval-responded' && approval
        ? [{ id: approval.id, approved: approval.approved, ...(approval.reason ? { reason: approval.reason } : {}) }]
        : []
    })
  }
}
