import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'

const MEDIA_NAMES = new Set(['generate_image', 'generate_video', 'animate_image', 'generate_video_with_reference'])

export function withMediaInstructions(options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
  if (options.toolChoice?.type === 'none') return options
  const names = options.tools?.flatMap(tool => tool.type === 'function' && MEDIA_NAMES.has(tool.name)
    && (options.toolChoice?.type !== 'tool' || options.toolChoice.toolName === tool.name) ? [tool.name] : [])
  if (!names?.length) return options
  const content = 'For requested media creation or edits, including follow-ups, use only these Overlay functions as applicable: '
    + names.join(', ') + '. Never use native image_generation or video_generation. Include a complete prompt with the requested changes and details to preserve. Only claim success after receiving a usable result.'
  return { ...options, prompt: [{ role: 'system', content }, ...options.prompt] }
}

/** Repair only function names already granted for this call. Normal schema checks and approvals still apply. */
export function mediaToolResolver(options: LanguageModelV4CallOptions) {
  const names = new Set(options.tools?.flatMap(tool => tool.type === 'function' ? [tool.name] : []))
  const choice = options.toolChoice
  return <T extends { type: string; toolName?: string; providerExecuted?: boolean }>(part: T): T => {
    // A native call has no function arguments. Never turn it into another paid job.
    if (part.providerExecuted && (part.type === 'tool-call' || part.type === 'tool-input-start')
      && (part.toolName === 'image_generation' || part.toolName === 'video_generation')
      && !options.tools?.some(tool => tool.name === part.toolName)) {
      throw new Error('The model used an unsupported media tool. Ask it to retry using Overlay’s media tools.')
    }
    if (choice?.type === 'none' || part.providerExecuted || !part.toolName || names.has(part.toolName)
      || (part.type !== 'tool-call' && part.type !== 'tool-input-start')) return part
    const target = part.toolName === 'image_generation' ? 'generate_image'
      : part.toolName === 'video_generation' ? 'generate_video' : undefined
    if (!target || !names.has(target) || (choice?.type === 'tool' && choice.toolName !== target)) return part
    return { ...part, toolName: target }
  }
}
