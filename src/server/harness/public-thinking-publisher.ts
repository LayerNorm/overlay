import 'server-only'

import { MAX_LIVE_THINKING_CHARS } from '@/shared/chat/live-thinking'

const FLUSH_INTERVAL_MS = 300
const KEPT_WHEN_TRIMMED = Math.floor(MAX_LIVE_THINKING_CHARS / 2)

/** The newest part of long thinking, cut at a line or word so it never starts mid-word. */
export function trimLiveThinking(text: string): string {
  if (text.length <= MAX_LIVE_THINKING_CHARS) return text
  const tail = text.slice(-KEPT_WHEN_TRIMMED)
  const line = tail.indexOf('\n')
  const cut = line >= 0 && line < KEPT_WHEN_TRIMMED / 2 ? line : tail.search(/\s/)
  return `…${cut >= 0 ? tail.slice(cut + 1) : tail.slice(1)}`
}

/**
 * Shows a model's thinking while it has written nothing else yet. Each write replaces the last one, and none of them
 * holds up or fails the reply: after two failures in a row it stops, and the reply carries on without it.
 */
export class PublicThinkingPublisher {
  private text = ''
  private written = ''
  private failures = 0
  private closed = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private writing: Promise<void> | undefined

  constructor(private readonly write: (thinking: string) => Promise<unknown>) {}

  push(delta: string): void {
    if (this.closed || !delta) return
    this.text = trimLiveThinking(this.text + delta)
    if (!this.written && !this.writing) void this.flush()
    else this.timer ??= setTimeout(() => { this.timer = undefined; void this.flush() }, FLUSH_INTERVAL_MS)
  }

  /** The model moved on to its answer or a tool: what is left is written, and later thinking is not shown. */
  finish(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      this.clearTimer()
    }
    return this.flush()
  }

  stop(): void {
    this.closed = true
    this.text = this.written
    this.clearTimer()
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  private flush(): Promise<void> {
    this.writing ??= this.drain().finally(() => { this.writing = undefined })
    return this.writing
  }

  private async drain(): Promise<void> {
    // Text that came in during a write waits for the timer, unless this is the last write.
    do {
      const next = this.text
      if (!next.trim() || next === this.written || this.failures >= 2) return
      try {
        await this.write(next)
        this.written = next
        this.failures = 0
      } catch (_error) {
        this.failures += 1
        if (this.failures >= 2) this.stop()
      }
    } while (this.closed)
  }
}
