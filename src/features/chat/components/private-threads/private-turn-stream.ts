import type { UIMessageChunk } from 'ai'
import type { DesktopBridge } from '@overlay/desktop-bridge'

/**
 * One turn's chunks from the desktop app. The Agent Host saves a long reply as several messages and starts each with
 * its own `start` chunk; each becomes its own stream, because `useChat` reads one message from one stream.
 */
export class PrivateTurnStream {
  private readonly parts: ReadableStream<UIMessageChunk>[] = []
  private current: ReadableStreamDefaultController<UIMessageChunk>
  private started = false
  private ended = false
  private readonly off: Array<() => void>

  constructor(bridge: Pick<DesktopBridge, 'on'>, threadId: string, readonly turnId: string) {
    this.current = this.open()
    const mine = (event: { threadId: string; turnId: string }) => event.threadId === threadId && event.turnId === turnId
    this.off = [
      bridge.on('localThreads.chunk', (event) => { if (mine(event)) this.add(event.chunk as UIMessageChunk) }),
      bridge.on('localThreads.turn', (event) => {
        if (!mine(event) || event.state === 'running') return
        this.end(event.state === 'error' ? event.error?.trim() || 'The local agent stopped without reporting a reason.' : undefined)
      }),
    ]
  }

  /** The next message of the reply, or null when there isn't one waiting to be read. */
  next(): ReadableStream<UIMessageChunk> | null {
    return this.parts.shift() ?? null
  }

  get hasNext(): boolean {
    return this.parts.length > 0
  }

  /** Stops reading; the reply is still saved on the computer. */
  close(): void {
    this.parts.length = 0
    this.end()
  }

  private open(): ReadableStreamDefaultController<UIMessageChunk> {
    let controller!: ReadableStreamDefaultController<UIMessageChunk>
    this.parts.push(new ReadableStream<UIMessageChunk>({ start: (opened) => { controller = opened }, cancel: () => this.close() }))
    return controller
  }

  private add(chunk: UIMessageChunk): void {
    if (this.ended) return
    if (chunk.type === 'start') {
      if (this.started) {
        this.finish()
        this.current = this.open()
      }
      this.started = true
    }
    try { this.current.enqueue(chunk) } catch { /* The page stopped reading. */ }
  }

  private end(error?: string): void {
    if (this.ended) return
    this.ended = true
    for (const off of this.off) off()
    this.finish(error)
  }

  private finish(error?: string): void {
    try {
      if (error) this.current.error(new Error(error))
      else this.current.close()
    } catch { /* Already closed. */ }
  }
}
