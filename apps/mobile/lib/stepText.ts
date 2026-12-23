import type { StreamChunk } from '../services/aiService'

/**
 * Turns a reply's raw text into chunks to show. The server streams a step, then confirms it by sending it whole again
 * after `reset-step`: words already on screen stay where they are, and only a step that changed is replaced.
 */
export function createStepText() {
  let sent = ''
  let shown = { text: 0, reasoning: 0 }
  let wroteEarlier = false
  let thinking = false
  let replaying = false

  function replace(): StreamChunk {
    const removed = shown
    sent = ''
    shown = { text: 0, reasoning: 0 }
    thinking = false
    return { type: 'reset', content: '', removed }
  }

  function* show(type: 'text' | 'reasoning', content: string, id?: string): Generator<StreamChunk> {
    if (!content) return
    // Two steps' words are separate paragraphs.
    if (type === 'text' && !shown.text && wroteEarlier) content = `\n\n${content}`
    shown[type] += content.length
    yield { type, content, id }
  }

  return {
    startStep() {
      if (replaying) return
      wroteEarlier ||= shown.text > 0
      sent = ''
      shown = { text: 0, reasoning: 0 }
      thinking = false
    },
    resetStep() {
      replaying = true
    },
    *finishStep(): Generator<StreamChunk> {
      if (replaying && sent) yield replace()
      replaying = false
    },
    *text(delta: string, id?: string): Generator<StreamChunk> {
      if (replaying) {
        replaying = false
        if (delta.startsWith(sent)) delta = delta.slice(sent.length)
        else yield replace()
      }
      sent += delta
      while (delta) {
        const tag = thinking ? '</think>' : '<think>'
        const at = delta.indexOf(tag)
        yield* show(thinking ? 'reasoning' : 'text', at < 0 ? delta : delta.slice(0, at), id)
        if (at < 0) return
        thinking = !thinking
        delta = delta.slice(at + tag.length)
      }
    },
  }
}
