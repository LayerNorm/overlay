/** Only the final visible answer is considered. No tool inputs, history, or extra model request. */
type Reply = {
  id: string
  role?: string
  authorKind?: string
  status?: string
  deletedAt?: number
  content?: string
  parts?: readonly unknown[]
}

export type FollowUp = { id: string; text: string }

export function completedReply(message: Reply | null | undefined): FollowUp | undefined {
  if (!message || message.deletedAt || (message.status && message.status !== 'completed')) return
  if (message.authorKind ? !['agent', 'model'].includes(message.authorKind) : message.role !== 'assistant') return
  const parts = message.parts ?? []
  const answer = parts.findLast(part => {
    const row = part as { type?: string; text?: string } | null
    return (row?.type === 'text' || row?.type === 'output-text') && typeof row.text === 'string' && row.text.trim()
  }) as { text: string } | undefined
  const text = (answer?.text ?? (parts.length ? '' : message.content))?.slice(-2400).trim()
  if (!text || text.startsWith('[Earlier progress') || text.endsWith('omitted for storage]')) return
  return { id: message.id, text }
}

/** Offer editable prompts from the answer. Never turn arbitrary quoted instructions into a command. */
export function replySuggestions(text: string): string[] {
  const plain = text.replace(/```[\s\S]*?```/g, '').replace(/[*_#]/g, '').trim()
  if (!plain || /^(?:thanks|thank you|you're welcome|you’re welcome|ok|okay|done)[.! ]*$/i.test(plain)) return []
  const suggestions: string[] = []
  // Keep an explicit offer in context, without copying links, quoted text or multi-line instructions.
  const offer = plain.match(/(?:^|[.!?]\s+|\n)(?:if you(?:'d like| want),? )?(?:i can|would you like me to|next step:\s*|i recommend you)\s+([a-z][a-z0-9 ,’-]{5,115})[.?!](?:\s|$)/i)?.[1]
  if (offer) suggestions.push(`Please ${offer[0]!.toLowerCase()}${offer.slice(1)}.`)
  if (/\b(build|bundle|compil\w*)\b/i.test(plain) && /\b(memory|[GM]i?B|RAM)\b/i.test(plain)) {
    const limit = plain.match(/\b(\d{1,3})\s*GB\s+(?:Linux |Vercel )?(?:machine|build|runner|container)/i)?.[1]
    suggestions.push(`Run a test build${limit ? ` on a ${limit} GB machine` : ''} and compare peak memory with the previous results.`)
    if (/bundle/i.test(plain)) suggestions.push('Which dependencies contribute most to the bundle size, and how could we reduce it?')
  }
  if (/\b(deadline|cutoff|cut-off)\b/i.test(plain)) suggestions.push('Check the deadline and confirm which time zone it uses.')
  if (!offer && /\b(?:recommend|suggest|next steps?|next,|i can|we could)\b/i.test(plain)) {
    suggestions.push('Continue with the next step you recommended and show me how you verified the result.')
  }
  if (/\b(?:blocked|blockers?|couldn’t|could not|unable to|unverified)\b/i.test(plain)) {
    suggestions.push('What is still blocking this, and what can we do to resolve it?')
  }
  if (/\b(?:draft|email|message)\b/i.test(plain)) suggestions.push('Draft a short follow-up for me to review before sending.')
  if (offer) suggestions.push('What would you need from me to get started?')
  else if (plain.endsWith('?')) suggestions.push('Which option do you recommend, and why?')
  if (!suggestions.length) suggestions.push('What would you recommend doing next?')
  suggestions.push('Turn this into a short checklist with the most important item first.', 'What assumptions should we double-check before moving forward?')
  return suggestions.slice(0, 3)
}
