import { useCallback, useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { ReasoningLevel } from '@overlay/chat-core'

type Levels = Record<string, ReasoningLevel>

const NONE: Levels = {}
const storageKey = (chatId: string) => `overlay:chat-thinking:v1:${chatId}`

function parseLevels(value: string | null): Levels {
  try {
    const parsed: unknown = JSON.parse(value ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Levels : {}
  } catch { return {} }
}

const isDraft = (chatId: string) => chatId.startsWith('chat-')
const store = (chatId: string, levels: Levels) => { void AsyncStorage.setItem(storageKey(chatId), JSON.stringify(levels)).catch(() => {}) }

/** How hard each model thinks in one chat, remembered on this phone as the web remembers it in the browser. */
export function useChatThinking(chatId: string | null) {
  const [byChat, setByChat] = useState<Record<string, Levels>>({})
  const latest = useRef<{ chatId: string | null; levels: Levels }>({ chatId: null, levels: {} })
  useEffect(() => {
    const before = latest.current
    latest.current = { chatId, levels: {} }
    if (!chatId || isDraft(chatId)) return
    // A new chat gets its real id with its first message, and keeps what was chosen.
    const chosen = before.chatId && isDraft(before.chatId) && Object.keys(before.levels).length ? before.levels : null
    if (chosen) store(chatId, chosen)
    void (chosen ? Promise.resolve(chosen) : AsyncStorage.getItem(storageKey(chatId)).then(parseLevels)).then((saved) => {
      if (latest.current.chatId !== chatId) return
      const levels = { ...saved, ...latest.current.levels }
      latest.current = { chatId, levels }
      setByChat({ [chatId]: levels })
    }).catch(() => {})
  }, [chatId])
  const setLevel = useCallback((modelId: string, level: ReasoningLevel) => {
    const { chatId: id, levels } = latest.current
    if (!id) return
    const next = { ...levels, [modelId]: level }
    latest.current = { chatId: id, levels: next }
    setByChat({ [id]: next })
    if (!isDraft(id)) store(id, next)
  }, [])
  return { levels: (chatId && byChat[chatId]) || NONE, setLevel }
}
