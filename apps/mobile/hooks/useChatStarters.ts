import { useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { getRequestWorkspaceId } from '../services/appApi'
import { fetchChatSuggestions } from '../services/conversationActionsService'

const MOST = 3
/** A longer one would fill the screen as a first message to tap. */
const LONGEST = 90
const known = new Map<string, string[]>()

/** First messages picked for this person from what they have been doing, or null until there are any. */
export function useChatStarters(): string[] | null {
  const { activeWorkspaceId } = useWorkspace()
  const { user } = useAuth()
  const key = activeWorkspaceId && user ? `${user.id}:${activeWorkspaceId}` : null
  const [, setLoaded] = useState(0)
  useEffect(() => {
    if (!key) return
    let active = true
    void fetchChatSuggestions().catch(() => []).then((prompts) => {
      const short = prompts.map((prompt) => prompt.trim()).filter((prompt) => prompt.length <= LONGEST).slice(0, MOST)
      if (!active || !short.length || getRequestWorkspaceId() !== activeWorkspaceId) return
      known.set(key, short)
      setLoaded((value) => value + 1)
    })
    return () => { active = false }
  }, [activeWorkspaceId, key])
  return (key && known.get(key)) || null
}
