import { MarkdownMessage } from '@overlay/chat-react'

/** What a person or an agent wrote on a task: always Markdown, shown formatted like a chat reply. */
export function WorkMarkdown({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`overlay-chat-surface work-markdown min-w-0 text-sm leading-[21px] text-(--foreground) ${className}`}><MarkdownMessage text={text} isStreaming={false} /></div>
}
