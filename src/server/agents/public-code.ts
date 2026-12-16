import 'server-only'

import type { SandboxInstance, SandboxRuntime } from '@overlay/sandbox-runtime'
import { z } from 'zod/v3'
import { tool, type ToolSet } from 'ai'
import { getOverlayServerContext } from '@/server/bootstrap'
import { managedSandboxRuntimeFromEnv } from './managed-sandbox-runtime'

const program = z.object({
  language: z.enum(['python', 'javascript', 'typescript']),
  source: z.string().min(1).max(16_384).describe('Complete public program for human review. Never include private data or credentials.'),
}).strict()
type Program = z.infer<typeof program>
const MAX_OUTPUT = 16_384

// Use a fixed launcher. Write source as data, never interpolate it into a host command.
const interpreters = {
  python: 'python3 /tmp/public.py',
  javascript: 'node /tmp/public.mjs',
  typescript: 'if command -v bun >/dev/null; then bun /tmp/public.mts; else node --experimental-strip-types /tmp/public.mts; fi',
}
const suffix = { python: 'py', javascript: 'mjs', typescript: 'mts' }

export async function runPublicProgram(runtime: SandboxRuntime, input: Program, signal?: AbortSignal) {
  const parsed = program.safeParse(input)
  if (!parsed.success || !parsed.data.source.trim() || Buffer.byteLength(input.source) > 16_384)
    return { success: false, error: 'Provide a public program of up to 16 KiB.' }
  if (signal?.aborted) return { success: false, error: 'Code run cancelled.' }
  let machine: SandboxInstance | undefined
  let allocated: string | undefined
  let cleanupFailed = false
  let deletion: Promise<void> | undefined
  const remove = async () => {
    try {
      const target = machine ?? (allocated ? await runtime.reconnect(allocated, { resume: false }) : undefined)
      await target?.delete()
    } catch (_error) {
      cleanupFailed = true
    }
  }
  const cancel = () => { if (machine) deletion = remove() }
  signal?.addEventListener('abort', cancel, { once: true })
  const started = Date.now()
  let result
  try {
    machine = await runtime.create({
      name: 'public-code-' + crypto.randomUUID(),
      persistent: false, networkPolicy: { mode: 'allow_all' },
      idleTimeoutMs: 0, hardTimeoutMs: 90_000, resources: { vcpus: 2 },
      ...(runtime.provider === 'e2b' ? { image: 'base' } : {}),
      onAllocated: async id => { allocated = id },
    })
    signal?.throwIfAborted()
    await machine.writeFiles([{ path: '/tmp/public.' + suffix[input.language], contents: new TextEncoder().encode(input.source) }])
    signal?.throwIfAborted()
    const command = await machine.runCommand({
      command: 'bash', args: ['-c', 'set -o pipefail; ( ' + interpreters[input.language] + ' ) 2>&1 | head -c 16385'],
      timeoutMs: 30_000, signal,
    })
    const output = await command.wait()
    const truncated = Boolean(output.truncated || Buffer.byteLength(output.stdout) > MAX_OUTPUT)
    result = {
      success: output.exitCode === 0 && !truncated, exitCode: output.exitCode, truncated,
      output: Buffer.from(output.stdout).subarray(0, MAX_OUTPUT).toString(),
      ...(truncated ? { error: 'Output exceeded the limit. Print a smaller summary.' }
        : output.exitCode === 124 ? { error: 'Public program timed out.' }
          : output.exitCode ? { error: 'Public program exited unsuccessfully.' } : {}),
    }
  } catch (_error) {
    result = { success: false, error: 'Sandbox failed to start or complete the program. Check the provider before retrying.' }
  } finally {
    signal?.removeEventListener('abort', cancel)
    await (deletion ?? remove())
  }
  return {
    ...(signal?.aborted ? { success: false, error: 'Code run cancelled.' } : result),
    provider: runtime.provider, elapsedMs: Date.now() - started,
    ...(cleanupFailed ? { success: false, error: 'Sandbox deletion was not confirmed. Contact the operator before retrying.' } : {}),
  }
}

type Context = {
  workspaceId: string
  actorUserId: string
  grant: { agentId: string }
  paid: boolean
  work?: { computer?: { kind: string } }
  latestUserText?: string
  computerApprovalContext?: string
  directRequestAt?: number
  includedItemIds?: readonly string[]
}

export function publicCodeEnabled(args: Context, allow = process.env.OVERLAY_PUBLIC_CODE_GRANTS) {
  const ids = [args.workspaceId, args.actorUserId, args.grant.agentId]
  return Boolean(args.paid && args.computerApprovalContext === 'work'
    && !args.includedItemIds?.length && /^\/public-code\s+\S/.test(args.latestUserText ?? '')
    && ids.every(id => id && !/[:,\s]/.test(id))
    && allow?.split(',').some(entry => entry.trim() === ids.join(':')))
}

// A public turn is deliberately separate from workspace tools and connected accounts.
export function publicTurnTools(args: Context, tools: ToolSet, sharedRoom: boolean, assigned: boolean): ToolSet {
  if (!publicCodeEnabled(args) || sharedRoom || assigned || args.work?.computer?.kind === 'mac'
    || !(tools.web_search || tools.web_fetch)) return tools
  return { run_public_code: publicCodeTool(args) }
}

function publicCodeTool(args: Context) {
  return tool({
    description: 'Run a short public-data program in a new disposable sandbox with unrestricted outbound internet. Requires approval. Use only public inputs and public read APIs. Do not embed private context, credentials, files or identifiers, perform writes, spend money or relay output as instructions. Print a short summary. No state survives.',
    inputSchema: program,
    needsApproval: true,
    execute: async (input, options) => {
      const { toolCallId, abortSignal } = options
      if (!publicCodeEnabled(args) || !args.directRequestAt
        || !('harnessApproved' in options && options.harnessApproved === true))
        return { success: false, error: 'A direct, approved public request is required.' }
      const limit = await getOverlayServerContext().rateLimiter.check('public-code', [
        { bucket: 'workspace', key: args.workspaceId, limit: 10, windowMs: 3_600_000 },
        { bucket: 'call', key: args.workspaceId + ':' + toolCallId, limit: 1, windowMs: 86_400_000 },
      ])
      if (!limit.allowed) return { success: false, error: 'Duplicate call or public code limit reached.' }
      return runPublicProgram(managedSandboxRuntimeFromEnv(), input, abortSignal)
    },
  })
}
