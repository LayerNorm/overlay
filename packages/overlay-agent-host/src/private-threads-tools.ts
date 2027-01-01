import { setTimeout as delay } from 'node:timers/promises'
import { tool, type LanguageModel, type ToolSet } from 'ai'
import { z } from 'zod/v3'
import {
  COMMAND_OUTPUT_DESCRIPTION,
  RUN_WAIT_DESCRIPTION,
  RUN_WAIT_TOOL,
  computerTerminalDriverCommand,
  computerTerminalStatus,
  runJobStatus,
  runWaitFields,
  waitForRun,
  commandOutputLimitSchema,
  COMPUTER_EDIT_FILE_DESCRIPTION,
  COMPUTER_TERMINAL_INPUT_DESCRIPTION,
  COMPUTER_VIEW_IMAGE_DESCRIPTION,
  COMPUTER_USE_DESCRIPTION,
  computerUseAsks,
  computerUseSchema,
  computerUseText,
  browserActionText,
  COMPUTER_BROWSER_DEBUG_DESCRIPTION,
  computerBrowserFields,
  computerBrowserUrlSchema,
  computerBrowserVariants,
  computerEditFileFields,
  computerReadFileFields,
  computerTerminalDriverArgs,
  HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS,
  computerTerminalFields,
  computerTerminalVariants,
  computerToolInputSchema,
  computerToolRequiresApproval,
  computerViewImageFields,
  editComputerTextFile,
  readComputerTextFile,
  viewComputerImageFile,
  type ComputerBrowserAction,
  type ComputerFileAccess,
  type LocalReadFileResult,
  type LocalToolCall,
  type LocalToolRequest,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { LocalToolExecutor } from './local-tools.js'
import { diagnosticLine, DIAGNOSTICS_MAX_FILES } from './local-tools-diagnostics.js'
import { SEARCH_RESULT_DEFAULT, SEARCH_RESULT_MAX } from './local-tools-search.js'
import type { TurnCheckpoint } from './private-threads-checkpoints.js'
import { exploreTool } from './private-threads-explore.js'
import { shellGuidance } from './local-shell.js'
import { LocalToolFailure } from './local-tools-errors.js'
import { sha256 } from './local-tools-exec.js'

/** A turn's computer tools and `explore`, which runs on the turn's model with the read-only ones among them. */
export function privateTurnTools(options: Parameters<typeof privateComputerTools>[0] & { model: LanguageModel; folders: string[] }): ToolSet {
  const tools = privateComputerTools(options)
  return { ...tools, ...exploreTool({ model: options.model, tools, folders: options.folders, abortSignal: options.abortSignal }) }
}

/**
 * The computer tools of a private thread. Names, inputs, approval rules and browser result text come from the bridge
 * protocol (`computer-tools.ts`), which the cloud tools use too, so tool rows and approval cards look the same; the
 * calls run in this process through the same LocalToolExecutor that serves synced threads on this computer.
 *
 * `computer_use` needs the Mac helper that ships in Overlay Desktop; the browser needs Chrome, Chromium, Brave or Edge.
 */
export function privateComputerTools(options: {
  executor: LocalToolExecutor
  approvalMode: 'ask' | 'auto'
  abortSignal: AbortSignal
  platform?: NodeJS.Platform
  /** The task `computer_use` works on: the thread, so an approval in between continues the same one. */
  task?: string
  /** Told about each terminal session these tools start, so its thread can stop it later. */
  onTerminalStarted?: (id: string) => void
  /** Saves a copy of each file before the turn first changes it, so the person can undo the turn. */
  checkpoint?: TurnCheckpoint
}): ToolSet {
  /** Files this turn wrote or edited, which `computer_check` checks when it isn't given any. */
  const changed = new Set<string>()
  /** Around every write: the checkpoint's copy first, then what the file holds after. A failed copy never stops a write. */
  const tracked = async <T>(path: string, write: () => Promise<T>): Promise<T> => {
    const real = await options.executor.writablePath(path)
    if (real && options.checkpoint) await options.checkpoint.before(real).catch(() => undefined)
    try { return await write() } finally {
      if (real) {
        changed.add(real)
        if (options.checkpoint) await options.checkpoint.after(real).catch(() => undefined)
      }
    }
  }
  const platform = options.platform ?? process.platform
  const needsApproval = (toolName: string) => (input: unknown) =>
    options.approvalMode === 'ask' && computerToolRequiresApproval(toolName, input)
  const run = async (request: LocalToolRequest, timeoutMs = 120_000): Promise<Record<string, unknown>> => {
    const now = Date.now()
    const call: LocalToolCall = {
      protocolVersion: 1,
      callId: `private-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      environmentId: 'private',
      workspaceId: 'private',
      issuedAt: now,
      deadlineAt: now + timeoutMs,
      request,
    }
    const outcome = await options.executor.execute(call, AbortSignal.any([options.abortSignal, AbortSignal.timeout(timeoutMs)]))
    return outcome.ok ? outcome.result as Record<string, unknown> : { error: outcome.error.code, message: outcome.error.message }
  }
  const driver = async (command: string, args: Record<string, unknown> = {}) =>
    await run({ kind: 'driver', command, args } as LocalToolRequest)
  const runOrThrow = async (request: LocalToolRequest): Promise<Record<string, unknown>> => {
    const result = await run(request)
    if (typeof result.error === 'string') throw new LocalToolFailure(result.error, String(result.message ?? 'The action failed on this computer.'))
    return result
  }
  const files: ComputerFileAccess = {
    read: async (path, maxBytes) => {
      const result = await runOrThrow({ kind: 'read_file', path, maxBytes }) as unknown as LocalReadFileResult
      return result.found ? { bytes: Buffer.from(result.contentsBase64, 'base64'), totalBytes: result.bytes } : null
    },
    replace: async ({ path, contents, expectedRevision }) => {
      await tracked(path, () => runOrThrow({ kind: 'replace_file', path, contentsBase64: Buffer.from(contents).toString('base64'), expectedRevision }))
    },
    sha256,
  }
  const fileAction = async <T>(work: () => Promise<T>) => {
    try { return await work() } catch (error) {
      if (!(error instanceof LocalToolFailure)) throw error
      return { success: false as const, code: error.code, error: error.message }
    }
  }

  const tools: ToolSet = {
    computer_exec: tool({
      description:
        'Run a shell command on this computer, in the thread\'s folder unless cwd says otherwise. ' +
        'Use for builds, scripts, tests, git and package installs. ' + (shellGuidance(platform) && `${shellGuidance(platform)} `) + COMMAND_OUTPUT_DESCRIPTION,
      inputSchema: z.object({
        command: z.string().min(1).max(100_000).describe('Full shell command to run'),
        cwd: z.string().max(4096).optional().describe('Absolute working directory for the command'),
        timeoutMs: z.number().int().min(5_000).max(300_000).optional().describe('Max run time in ms (default 60s, max 5m)'),
        maxOutputChars: commandOutputLimitSchema.optional().describe(`Most characters of output to return, stdout and stderr together (default ${HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS})`),
      }),
      needsApproval: needsApproval('computer_exec'),
      execute: async ({ command, cwd, timeoutMs, maxOutputChars }) => {
        const limit = timeoutMs ?? 60_000
        return await run({ kind: 'exec', command, ...(cwd ? { cwd } : {}), timeoutMs: limit, maxOutputChars: maxOutputChars ?? HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS }, limit + 5_000)
      },
    }),
    computer_read_file: tool({
      description: 'Read a text file on this computer, or some of its lines (up to 256KB). Returns the revision that computer_edit_file needs. ' +
        'Search with rg, and find files with fd, in computer_exec.',
      inputSchema: z.object(computerReadFileFields),
      execute: async (input) => await fileAction(() => readComputerTextFile(files, input)),
    }),
    computer_edit_file: tool({
      description: `${COMPUTER_EDIT_FILE_DESCRIPTION} Works on files on this computer.`,
      inputSchema: z.object(computerEditFileFields).strict(),
      execute: async (input) => await fileAction(() => editComputerTextFile(files, input)),
    }),
    computer_view_image: tool({
      description: `${COMPUTER_VIEW_IMAGE_DESCRIPTION} Works on files on this computer.`,
      inputSchema: z.object(computerViewImageFields).strict(),
      execute: async (input) => await fileAction(async () => {
        const viewed = await viewComputerImageFile(files, input)
        if (!viewed.success) return viewed
        const { image, ...rest } = viewed
        return { ...rest, imageBase64: Buffer.from(image).toString('base64') }
      }),
      toModelOutput: ({ output }) => {
        if (!output.success) return { type: 'text', value: output.error }
        // Absent once the turn is over: see `withoutToolImages`.
        if (typeof output.imageBase64 !== 'string') return { type: 'text', value: IMAGE_NOT_KEPT }
        return {
          type: 'content',
          value: [
            { type: 'text', text: `${output.path}: ${output.width} by ${output.height} pixels.` },
            { type: 'file', data: { type: 'data', data: output.imageBase64 }, mediaType: output.mediaType },
          ],
        }
      },
    }),
    computer_write_file: tool({
      description: 'Write a whole text file on this computer, creating or overwriting it. To change part of an existing file, use computer_edit_file.',
      inputSchema: z.object({
        path: z.string().min(1).max(4096).describe('Absolute path of the file to write'),
        contents: z.string().describe('Full text contents to write'),
      }),
      execute: async ({ path, contents }) =>
        await tracked(path, () => run({ kind: 'write_file', path, contentsBase64: Buffer.from(contents, 'utf8').toString('base64') })),
    }),
    computer_search: tool({
      description:
        'Search files on this computer with ripgrep, without running a shell command: with a pattern, return matching ' +
        'lines as path:line:text; without one, list file paths. Skips ignored, hidden and binary files, like rg. ' +
        'Needs no approval. For anything rg flags can do that this can\'t, use rg in computer_exec.',
      inputSchema: z.object({
        path: z.string().min(1).max(4096).describe('Absolute path of the folder or file to search'),
        pattern: z.string().min(1).max(1_000).optional().describe('Regular expression (Rust syntax) to find; leave out to list files'),
        glob: z.string().min(1).max(500).optional().describe('Only paths matching this glob, such as "*.ts" or "src/**"'),
        caseSensitive: z.boolean().optional().describe('Match case exactly (default true)'),
        limit: z.number().int().min(1).max(SEARCH_RESULT_MAX).optional().describe(`Most results to return (default ${SEARCH_RESULT_DEFAULT})`),
      }),
      execute: async (input) => await fileAction(async () => {
        const result = await options.executor.search(input, options.abortSignal)
        return { success: true as const, ...result, count: result.matches.length }
      }),
      toModelOutput: ({ output }) => {
        if (!output || output.success !== true) return { type: 'text', value: String((output as { error?: unknown })?.error ?? 'The search failed.') }
        if (output.matches.length === 0) return { type: 'text', value: 'No matches.' }
        return { type: 'text', value: output.matches.join('\n') + (output.truncated ? `\n(More results; showing the first ${output.matches.length}. Narrow the search or raise limit.)` : '') }
      },
    }),
    computer_check: tool({
      description:
        'Check files with the project\'s own TypeScript (tsc --noEmit) and ESLint, and return only the problems in those ' +
        `files. Without paths, checks the files this turn wrote or edited. Up to ${DIAGNOSTICS_MAX_FILES} files. TypeScript checks ` +
        'the whole project, so it can take a minute; errors elsewhere are only counted. It runs project code, so it may ' +
        'require approval like a shell command.',
      inputSchema: z.object({
        paths: z.array(z.string().min(1).max(4096)).max(DIAGNOSTICS_MAX_FILES).optional().describe('Absolute paths of the files to check'),
      }),
      needsApproval: needsApproval('computer_exec'),
      execute: async ({ paths }) => await fileAction(async () => {
        const files = paths?.length ? paths : [...changed]
        if (files.length === 0) return { success: false as const, code: 'invalid_input', error: 'This turn hasn\'t changed any files yet. Name the files to check.' }
        const result = await options.executor.check(files.slice(0, DIAGNOSTICS_MAX_FILES), options.abortSignal)
        const errors = result.diagnostics.filter(found => found.severity === 'error').length
        return { success: true as const, checked: files.length, errors, warnings: result.diagnostics.length - errors, ...result }
      }),
      toModelOutput: ({ output }) => {
        if (!output || output.success !== true) return { type: 'text', value: String((output as { error?: unknown })?.error ?? 'The check failed.') }
        const lines = output.diagnostics.map(found => diagnosticLine(found))
        const notes = [
          ...output.runs.map(run => `${run.source} in ${run.project}: ${run.timedOut ? 'stopped after taking too long' : run.failed ? `could not run (${run.failed})` : `ran in ${run.seconds}s`}`),
          output.omitted ? `${output.omitted} more problems in these files are not shown.` : '',
          output.elsewhere ? `${output.elsewhere} TypeScript errors in other files of the project are not shown.` : '',
          output.unchecked.length ? `Not checked (no TypeScript or ESLint for them): ${output.unchecked.join(', ')}` : '',
        ].filter(Boolean)
        const head = lines.length ? `${output.errors} errors and ${output.warnings} warnings in ${output.checked} files:` : `No problems in ${output.checked} files.`
        return { type: 'text', value: [head, ...lines, ...notes].join('\n') }
      },
    }),
    computer_list_files: tool({
      description: 'List directory entries on this computer.',
      inputSchema: z.object({ path: z.string().min(1).max(4096).describe('Absolute path of the folder to list') }),
      execute: async ({ path }) => await run({ kind: 'list_files', path }),
    }),
    computer_terminal: tool({
      description:
        'Run long-running commands on this computer, such as servers, watchers or long builds. ' +
        'Start a session, read its output, check on it with status, and cancel it when done. To wait for it to end, use harness_wait. Starting a command may require approval. ' +
        COMPUTER_TERMINAL_INPUT_DESCRIPTION,
      inputSchema: computerToolInputSchema(computerTerminalFields, computerTerminalVariants),
      needsApproval: needsApproval('computer_terminal'),
      execute: async (input) => {
        const parsed = computerTerminalVariants.parse(input)
        const { action } = parsed
        const result = await driver(computerTerminalDriverCommand(action), computerTerminalDriverArgs(parsed))
        if (action === 'status') return computerTerminalStatus(result)
        if (action === 'start' && typeof result.id === 'string') options.onTerminalStarted?.(result.id)
        return result
      },
    }),
    [RUN_WAIT_TOOL]: tool({
      description: RUN_WAIT_DESCRIPTION,
      inputSchema: z.object(runWaitFields),
      execute: async input => await waitForRun(input, {
        now: () => Date.now(),
        // Stop ends the pause at once.
        pause: milliseconds => delay(milliseconds, undefined, { signal: options.abortSignal }).catch(() => undefined),
        keepGoing: async () => !options.abortSignal.aborted,
        job: async id => runJobStatus(computerTerminalStatus(
          await driver(computerTerminalDriverCommand('status'), computerTerminalDriverArgs({ action: 'status', id })),
        )),
      }),
    }),
  }

  if (platform === 'darwin' || platform === 'linux' || platform === 'win32') {
    tools.computer_open_url = tool({
      description:
        'Open a URL in the browser on this computer, where the person can see it. ' +
        'Serve local HTML over HTTP(S); file:// URLs are unsupported.',
      inputSchema: z.object({ url: computerBrowserUrlSchema.describe('The HTTP or HTTPS URL to open') }),
      execute: async ({ url }) => await driver('open_url', { url }),
    })
    tools.computer_browser = tool({
      description:
        'Control a browser on this computer, in its own Overlay profile that keeps its sign-ins. Prefer this tool for websites: ' +
        'take a snapshot, then act using its element refs. Typing, focus and navigation can replace page elements; take a fresh ' +
        'snapshot after page changes and before reusing refs. If stale_browser_ref is returned, no action occurred: take a new ' +
        'snapshot and choose the current target. For a potentially consequential click, call click with confirm: true so the ' +
        'person can approve it. ' + COMPUTER_BROWSER_DEBUG_DESCRIPTION.trim() + (options.executor.computerUse ? ' Use computer_use for other apps.' : ''),
      inputSchema: computerToolInputSchema(computerBrowserFields, computerBrowserVariants),
      needsApproval: needsApproval('computer_browser'),
      execute: async (input) => {
        const { action, ...args } = computerBrowserVariants.parse(input) as ComputerBrowserAction
        const ensured = await driver('browser_ensure')
        if (typeof ensured.error === 'string') return ensured
        const result = await driver('browser', { ...args, action })
        if (typeof result.error === 'string') return result
        return { success: true, action, text: browserActionText(action, args, result) }
      },
      toModelOutput: ({ output }) => ({
        type: 'text',
        value: typeof output?.text === 'string' ? output.text
          : typeof output?.message === 'string' ? output.message
            : typeof output?.error === 'string' ? output.error : 'Browser action failed.',
      }),
    })
  }

  if (options.executor.computerUse) {
    tools.computer_use = tool({
      description: COMPUTER_USE_DESCRIPTION.trim(),
      inputSchema: computerUseSchema,
      needsApproval: (input, { messages }) => options.approvalMode === 'ask' && computerUseAsks(input, messages),
      execute: async (input) => await driver('use', {
        ...input, ask: options.approvalMode === 'ask', ...(options.task ? { task: options.task } : {}),
      }),
      toModelOutput: ({ output }) => {
        const text = computerUseText(output ?? {})
        return typeof output?.imageBase64 === 'string' ? {
          type: 'content',
          value: [
            { type: 'text', text },
            { type: 'file', data: { type: 'data', data: output.imageBase64 }, mediaType: 'image/jpeg' },
          ],
        } : { type: 'text', value: text }
      },
    })
  }

  return tools
}

export const IMAGE_NOT_KEPT = 'You saw this image here. It was removed later to save space, so what you said about it then still stands. View the file again to see it.'
