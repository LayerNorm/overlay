import 'server-only'
import { z } from 'zod'

type Part = {
  mimeType?: string
  filename?: string
  body?: { data?: string }
  parts?: Part[]
}
const part: z.ZodType<Part> = z.lazy(() => z.object({
  mimeType: z.string().optional(), filename: z.string().optional(),
  body: z.object({ data: z.string().optional() }).optional(), parts: z.array(part).optional(),
}))
const thread = z.object({
  messages: z.array(z.object({
    id: z.string(), threadId: z.string(), labelIds: z.array(z.string()).default([]),
    internalDate: z.string(), payload: z.object({
      headers: z.array(z.object({ name: z.string(), value: z.string() })),
    }).passthrough(),
  })),
})

function content(part: Part, type: string): string {
  if (part.filename) return ''
  if (part.mimeType === type && part.body?.data) {
    const text = Buffer.from(part.body.data, 'base64url').toString('utf8')
    return type === 'text/plain' ? text : text.replace(/<[^>]{0,2048}>/g, ' ')
  }
  return part.mimeType?.startsWith('multipart/') ? (part.parts ?? []).map(p => content(p, type)).join(' ').trim() : ''
}

function address(value: string) {
  const match = /^(?:[^<>,;]*<([^<>]+)>|([^<>,;]+))$/.exec(value)
  const email = z.string().email().safeParse(match?.[1] ?? match?.[2])
  return email.success ? email.data : ''
}

function subjectHeader(subject: string) {
  if (/^[ -~]{0,900}$/.test(subject)) return subject
  return (subject.match(/.{1,10}/gu) ?? []).map(chunk =>
    '=?UTF-8?B?' + Buffer.from(chunk).toString('base64') + '?=').join('\r\n ')
}

export function gmailMessage(data: unknown, messageId: string, threadId: string, self: string) {
  const { messages } = thread.parse(data)
  const current = messages.find(m => m.id === messageId && m.threadId === threadId)
  if (!current || messages.some(m => m.threadId !== threadId)) throw new Error('Gmail message unavailable')
  let safe = true
  function header(name: string) {
    const values = current?.payload.headers.filter(h => h.name.toLowerCase() === name) ?? []
    const value = values[0]?.value ?? ''
    if (values.length > 1 || /[\r\n\0]/.test(value)) safe = false
    return value.trim()
  }
  const sender = address(header('from'))
  const reply = header('reply-to')
  const subject = header('subject')
  const ref = header('message-id')
  const auto = header('auto-submitted')
  const automated = header('list-id') || (auto && auto.toLowerCase() !== 'no') || /^(bulk|list|junk)$/i.test(header('precedence'))
  const payload = part.parse(current.payload)
  const text = content(payload, 'text/plain') || content(payload, 'text/html')
  const destination = safe && Boolean(sender && text.trim() && subject.length <= 1000) && !automated && /^<[^<>\s@]+@[^<>\s@]+>$/.test(ref)
    && ref.length < 950 && !/[^!-~]/.test(ref) && (!reply || address(reply).toLowerCase() === sender.toLowerCase())
  return {
    id: current.id, threadId, sender, subject, labels: current.labelIds, receivedAt: Number(current.internalDate),
    fromSelf: sender.toLowerCase() === self.toLowerCase(), safeReplyDestination: destination,
    latestMessageId: messages.at(-1)?.id ?? '', hasDraft: messages.some(m => m.labelIds.includes('DRAFT')),
    body: JSON.stringify({ subject: subject.slice(0, 1000), text: text.slice(0, 20_000) }),
    raw(body: string) {
      if (!destination) throw new Error('Unsafe draft')
      return Buffer.from([
        'To: ' + sender, 'Subject: ' + subjectHeader(subject), 'In-Reply-To: ' + ref, 'References: ' + ref,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
        Buffer.from(body).toString('base64').match(/.{1,76}/g)?.join('\r\n'),
      ].join('\r\n')).toString('base64url')
    },
  }
}
