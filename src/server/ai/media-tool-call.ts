import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'

/** Repair only function names already granted for this call. Normal schema checks and approvals still apply. */
export function mediaToolResolver(options: LanguageModelV4CallOptions) {
  const names = new Set(options.tools?.flatMap(tool => tool.type === 'function' ? [tool.name] : []))
  const choice = options.toolChoice
  return <T extends { type: string; toolName?: string; providerExecuted?: boolean }>(part: T): T => {
    if (choice?.type === 'none' || part.providerExecuted || !part.toolName || names.has(part.toolName)
      || (part.type !== 'tool-call' && part.type !== 'tool-input-start')) return part
    const target = part.toolName === 'image_generation' ? 'generate_image'
      : part.toolName === 'video_generation' ? 'generate_video' : undefined
    if (!target || !names.has(target) || (choice?.type === 'tool' && choice.toolName !== target)) return part
    return { ...part, toolName: target }
  }
}
