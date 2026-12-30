'use client'

import { useEffect, useMemo, useState } from 'react'
import { useConvex } from 'convex/react'
import type { ChatMessageMention } from '@overlay/chat-react'
import { mentionLink, readAssignmentText, ASSIGNMENT_OPENING } from '@overlay/chat-core/assignment-text'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { searchMentions } from '@/components/mentions/mention-search'
import { mentionCandidates, namedAt, namedIds, withNamedIds } from '@/shared/mentions/message-mentions'
import { WORK_STATUS_LABELS, type WorkStatus } from '@/shared/work/status'
import type { MentionItem } from '@/shared/knowledge/mention-types'
import { api } from '../../convex/_generated/api'

type Client = ReturnType<typeof useConvex>
const TTL_MS = 60_000
const answers = new Map<string, { at: number; answer: Promise<ChatMessageMention[]> }>()

/** The same lookup from many rows, or from a row that scrolls back into view, asks once a minute. */
function cached(key: string, ask: () => Promise<ChatMessageMention[]>): Promise<ChatMessageMention[]> {
  const known = answers.get(key)
  if (known && Date.now() - known.at < TTL_MS) return known.answer
  const answer = ask().catch(() => {
    answers.delete(key)
    return []
  })
  if (answers.size > 300) answers.clear()
  answers.set(key, { at: Date.now(), answer })
  return answer
}

const asMention = (item: MentionItem): ChatMessageMention => ({
  type: item.type, id: item.id, name: item.name, description: item.description, logoUrl: item.logoUrl,
})

async function searched(convex: Client, workspaceId: string, query: string) {
  return await cached(`${workspaceId}:@${query.toLowerCase()}`, async () =>
    (await searchMentions(convex, workspaceId, query)).flatMap(({ items }) => items).map(asMention))
}

/** The file, connector, skill or chat a message names at one @, as the @ menu would find it. The longest name wins. */
async function mentionAt(convex: Client, workspaceId: string, text: string): Promise<ChatMessageMention | undefined> {
  const words = text.split(/\s+/)
  const first = words[0]!.replace(/[.,;:!?)\]'"]+$/, '')
  const short = first ? namedAt(text, await searched(convex, workspaceId, first)) : undefined
  if (words.length === 1 || (short && short.name.includes(' '))) return short
  const long = namedAt(text, await searched(convex, workspaceId, words.slice(0, 4).join(' ')))
  return long && (!short || long.name.length > short.name.length) ? long : short
}

async function namesOf(convex: Client, workspaceId: string, ids: string[]): Promise<ChatMessageMention[]> {
  if (!ids.length) return []
  return await cached(`${workspaceId}:#${ids.join(',')}`, async () =>
    (await convex.query(api.search.browse.names, { workspaceId, ids }) ?? []).map(({ id, type, name, detail }) => ({
      id, type, name, description: type === 'task' ? WORK_STATUS_LABELS[detail as WorkStatus] ?? 'Task' : detail,
    })))
}

/**
 * A sent message as people should read it: every name it mentions with what its chip and hover card show, and a task
 * handed to an agent as the task instead of ids and tool instructions. `known` are the people and agents of the room.
 * Looked up when shown, so older messages have chips too and a reader only sees what they can open.
 */
export function useMessageMentions(text: string, known: readonly ChatMessageMention[] | undefined, enabled = true) {
  const convex = useConvex()
  const activeWorkspaceId = useOptionalWorkspace()?.activeWorkspaceId
  const assignment = useMemo(() => (enabled ? readAssignmentText(text) : null), [enabled, text])
  const [found, setFound] = useState<{ text: string; mentions: ChatMessageMention[] } | null>(null)
  useEffect(() => {
    if (!enabled || !activeWorkspaceId || !convex) return
    const source = assignment?.body ?? text
    const candidates = mentionCandidates(source, (known ?? []).filter(({ type }) => type === 'person' || type === 'agent'))
    const ids = assignment ? [...new Set([assignment.task.id, ...namedIds(source)])] : []
    if (!candidates.length && !ids.length) return
    let current = true
    void Promise.all([
      Promise.all(candidates.map((candidate) => mentionAt(convex, activeWorkspaceId, candidate))),
      namesOf(convex, activeWorkspaceId, ids),
    ]).then(([named, byId]) => {
      const mentions = [...named.filter((mention) => mention !== undefined), ...byId]
      if (current && mentions.length) setFound({ text, mentions })
    }, () => undefined)
    return () => { current = false }
  }, [activeWorkspaceId, assignment, convex, enabled, known, text])

  // A name keeps the last mention listed, so the room's own people and agents win over a file of the same name.
  return useMemo(() => {
    const looked = found?.text === text ? found.mentions : []
    if (!assignment) {
      return { text, mentions: looked.length ? [...looked, ...known ?? []] : known as ChatMessageMention[] | undefined }
    }
    const { task, context } = assignment
    const live = looked.find(({ id }) => id === task.id)
    const mentions = [...looked.filter(({ id }) => id !== task.id), ...context, ...known ?? [],
      { type: 'task', id: task.id, name: task.title, description: live?.description ?? 'Task' }]
    const body = withNamedIds(assignment.body, looked)
    return { text: `${ASSIGNMENT_OPENING}${mentionLink(task.title, task.id)}${body ? `\n\n${body}` : ''}`, mentions }
  }, [assignment, found, known, text])
}
