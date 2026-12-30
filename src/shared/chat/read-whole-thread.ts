import type { MessagePage, PageEdge } from './message-position'

/** Every message of a thread, oldest first, for a copy or an export. Fails rather than leaving some out. */
export async function readWholeThread<Message>(
  readPage: (range: { direction: 'newer'; oldest?: PageEdge }) => Promise<MessagePage<Message>>,
): Promise<Message[]> {
  const all: Message[] = []
  let oldest: PageEdge | undefined
  for (;;) {
    const page = await readPage({ direction: 'newer', ...(oldest ? { oldest } : {}) })
    all.push(...[...page.messages].reverse())
    if (page.complete) return all
    const newest = page.positions[0]
    if (!newest) throw new Error('A page of this chat is missing.')
    oldest = { ...newest, inclusive: false }
  }
}
