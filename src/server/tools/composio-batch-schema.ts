import { asSchema, jsonSchema, type ToolSet } from 'ai'

function decodeToolsArray(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input
  const args = input as Record<string, unknown>
  if (typeof args.tools !== 'string') return input

  try {
    const tools: unknown = JSON.parse(args.tools)
    return Array.isArray(tools) ? { ...args, tools } : input
  } catch {
    return input
  }
}

export async function composioBatchInputSchema(inputSchema: ToolSet[string]['inputSchema']) {
  const schema = asSchema(inputSchema)
  const validate = schema.validate?.bind(schema)
  if (!validate) return schema

  return jsonSchema(await schema.jsonSchema, {
    validate: input => validate(decodeToolsArray(input)),
  })
}
