import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { noteChanges, undoNoteChange, type NoteChange } from '../../lib/noteChanges'
import { getRequestWorkspaceId } from '../../services/appApi'
import { askForNoteChanges } from '../../services/noteAssistant'
import type { TextDraft } from '../files/useTextDraft'

/** A changed note arrives by itself, sometimes a moment after the agent says it is done. */
const ARRIVES_MS = 4_000

type Work = { step: 'saving' | 'working' | 'arriving' | 'review'; words: string; base: string; said: string }

/** Asks an agent to change the open note, then lets the person keep or take back what it did. */
export function useNoteChanges(noteId: string, saved: string, draft: TextDraft) {
  const [work, setWork] = useState<Work | null>(null)
  const control = useRef<AbortController | null>(null)
  useEffect(() => () => control.current?.abort(), [])
  const step = work?.step
  const typed = Boolean(draft.body.toText)

  const start = async (words: string, base: string) => {
    const mine = new AbortController()
    control.current = mine
    setWork({ step: 'working', words, base, said: '' })
    try {
      const workspaceId = getRequestWorkspaceId()
      if (!workspaceId) throw new Error('Open this note again.')
      const said = await askForNoteChanges({ workspaceId, noteId, title: draft.title, message: words, signal: mine.signal })
      if (control.current === mine) setWork({ step: 'arriving', words, base, said })
    } catch (cause) {
      if (control.current !== mine || mine.signal.aborted) return
      // Whatever it did before it failed can still be taken back.
      setWork({ step: 'arriving', words, base, said: errorText(cause, 'Try again in a moment.') })
    }
  }
  const begin = useRef(start)
  useEffect(() => { begin.current = start })

  // What is on the page has to be saved first: the agent reads and writes the saved note.
  const { busy, error } = draft
  const text = draft.body.toText ? null : draft.body.text
  const words = step === 'saving' ? work!.words : null
  useEffect(() => {
    if (words === null || busy) return
    // The last words typed take a moment to come out of the editor.
    const timer = setTimeout(() => {
      if (error) {
        setWork(null)
        Alert.alert('Save this note first', error)
      } else void begin.current(words, draft.body.toText ? draft.body.toText() : draft.body.text)
    }, 350)
    return () => clearTimeout(timer)
  }, [words, busy, error, draft.body])

  const base = step === 'arriving' || step === 'review' ? work!.base : null
  const changes = useMemo<NoteChange[]>(() => (base === null ? [] : noteChanges(base, text ?? saved)), [base, text, saved])
  if (step === 'arriving' && changes.length) setWork({ ...work!, step: 'review' })
  // Writing on is keeping: taking the changes back now would take the new words with them.
  else if (step === 'review' && (!changes.length || typed)) setWork(null)
  useEffect(() => {
    if (step === 'review') hapticNotify()
    if (step !== 'arriving') return
    const timer = setTimeout(() => {
      setWork(null)
      Alert.alert('The note wasn’t changed', work?.said.trim().slice(0, 600) || undefined)
    }, ARRIVES_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  return {
    step: step ?? null,
    changes,
    ask: (request: string) => setWork({ step: 'saving', words: request, base: '', said: '' }),
    stop: () => {
      control.current?.abort()
      // What it already changed is still there to look at.
      setWork((now) => (now?.step === 'working' ? { ...now, step: 'arriving', said: 'You stopped it before it changed anything.' } : null))
    },
    keep: () => setWork(null),
    undo: (change?: NoteChange) => {
      if (base === null) return
      draft.setBody({ text: change ? undoNoteChange(base, text ?? saved, change) : base })
      if (!change) setWork(null)
    },
  }
}

export type NoteChanges = ReturnType<typeof useNoteChanges>
