import type { StepResult, ToolSet } from 'ai'

export {
  applyHarnessPromptCache, harnessNote, harnessStateMessage, isHarnessStateMessage, usesExplicitPromptCache, withoutHarnessStateMessages,
} from '@layernorm/overlay-agent-bridge-protocol'

/**
 * The Gateway may serve open-weight models from several upstreams, and caches
 * do not cross upstreams. Prefer the upstream that served most of this run's
 * steps (ties go to the earliest), so a one-off failover does not move the run
 * to a cold cache. `order` keeps failover, unlike `only`.
 */
export function stickyGatewayUpstream(modelId: string, steps: readonly StepResult<ToolSet>[]): string | undefined {
  if (modelId.startsWith('byok/')) return undefined
  const counts = new Map<string, number>()
  for (const step of steps) {
    if (step.model?.modelId !== undefined && step.model.modelId !== modelId) continue
    const routing = (step.providerMetadata?.gateway as { routing?: { finalProvider?: unknown } } | undefined)?.routing
    if (typeof routing?.finalProvider !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(routing.finalProvider)) continue
    counts.set(routing.finalProvider, (counts.get(routing.finalProvider) ?? 0) + 1)
  }
  let best: string | undefined
  for (const [upstream, count] of counts) if (best === undefined || count > counts.get(best)!) best = upstream
  return best
}
