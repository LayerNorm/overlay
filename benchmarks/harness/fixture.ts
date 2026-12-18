import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { jsonSchema, tool } from 'ai'
import { z } from 'zod/v3'
import { buildAgentSystemPrompt } from '@/server/agents/workspace-agent-invocation'
import { buildActAgentInstructions } from '@/server/app-api/v1/conversations/act/instructions'
import { SHARED_AGENT_BEHAVIOR_CONSTANTS } from '@/server/agent/shared-agent-instruction-constants'
import { ACT_PAID_PLAN_ACT_TOOLS_REALITY } from '@/server/agent/knowledge-agent-instructions'
import { instructionsFor } from '../../packages/overlay-agent-host/src/private-threads-instructions'
import { runIsolated } from './isolated'

// The fixture host supplies simulated tools. It never receives a workspace grant.
const schema = z
  .object({
    route: z.enum(['local', 'agent', 'chat', 'scheduled']),
    request: z.string().min(1),
    tools: z.record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
      z.object({ description: z.string(), schema: z.record(z.unknown()) }),
    ),
    history: z.array(z.object({ role: z.enum(['assistant', 'user']), content: z.string() })).optional(),
    memory: z.boolean().optional(),
    context: z.string().optional(),
    project: z.string().optional(),
  })
  .strict()

function instructions(f: z.infer<typeof schema>) {
  const ids = Object.keys(f.tools)
  if (f.route === 'local') {
    // Match the original local diagnostic's fixed home and calendar date.
    return instructionsFor(
      { agent: { name: 'Overlay', instructions: 'Help with this project.' }, roots: ['/workspace'] },
      null,
      null,
      f.project ?? '',
    )
      .replaceAll(homedir(), '/home/user')
      .replace(new Date().toDateString(), 'Fri Dec 18 2026')
  }
  if (f.route === 'agent')
    return buildAgentSystemPrompt({
      agentName: 'Overlay',
      agentRole: 'workspace_chief',
      contextBlock: f.context || 'Room: Project team',
      exposedToolIds: ids,
      hasTools: ids.length > 0,
      instructions: 'You are the workspace chief of staff. Help coordinate work across this workspace.',
      isDefaultMaster: true,
    })
  return buildActAgentInstructions({
    availableToolIds: ids,
    autoRetrieval: '',
    constants: { ...SHARED_AGENT_BEHAVIOR_CONSTANTS, ACT_PAID_PLAN_ACT_TOOLS_REALITY },
    exposedMediaTools: [],
    indexedNote: '',
    memoryEnabled: f.memory !== false,
    memoryContext: f.context || '',
    mentionsContext: '',
    skillsContext: '',
    userSystemPromptExtension: '',
    automationExecution: f.route === 'scheduled',
  })
}

export async function fixture() {
  if (!process.env.OPENAI_API_KEY) throw new Error('Missing provider configuration.')
  const lines = createInterface({ input: process.stdin })
  const input = lines[Symbol.asyncIterator]()
  const receive = async (): Promise<unknown> => {
    const line = await input.next()
    if (line.done) throw new Error('Fixture transport closed.')
    return JSON.parse(line.value)
  }
  const send = (event: Record<string, unknown>) => {
    process.stdout.write(JSON.stringify(event) + '\n')
  }
  try {
    const f = schema.parse(await receive())
    const system = instructions(f)
    send({ type: 'prompt', hash: createHash('sha256').update(system).digest('hex'), chars: system.length })
    let queue: Promise<unknown> = Promise.resolve()
    const tools = Object.fromEntries(
      Object.entries(f.tools).map(([id, t]) => [
        id,
        tool({
          description: t.description,
          inputSchema: jsonSchema(t.schema),
          execute: (args) =>
            (queue = queue.then(async () => {
              send({ type: 'invoke', id, args })
              return receive()
            })),
        }),
      ]),
    )
    const result = await runIsolated(
      { instruction: f.request, timeoutSeconds: 240, modelId: 'gpt-6.2-sol', effort: 'medium' },
      async () => {
        throw new Error('No sandbox in fixture mode.')
      },
      send,
      system,
      { tools, history: f.history ?? [] },
    )
    send({
      type: 'answer',
      status: result.snapshot.status,
      answer: result.snapshot.resultSummary ?? '',
      blocker: result.snapshot.blocker,
    })
  } finally {
    lines.close()
  }
}
