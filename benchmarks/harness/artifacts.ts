import type { LanguageModelV4Prompt } from '@ai-sdk/provider'
import type { HarnessExecutionPorts } from '@/server/harness/ports'
import {
  externalizeOlderHarnessToolResults,
  harnessArtifactDigest,
  harnessArtifactId,
  HARNESS_ARTIFACT_MAX_READ_CHARS,
  HARNESS_ARTIFACT_RUN_MAX_BYTES,
  HARNESS_ARTIFACT_MAX_BYTES,
  parseHarnessArtifactOutput,
  readHarnessArtifactMedia,
  readHarnessArtifactText,
  serializeHarnessArtifactOutput,
  shouldExternalizeHarnessToolOutput,
  type HarnessArtifactMetadata,
} from '@/server/harness/artifact-context'
import { findResourceIdentity } from '@/server/harness/tool-evidence'

export function runArtifacts(runId: string, deadline: number, authorize: HarnessExecutionPorts['authorizeTool']) {
  const stored = new Map<string, { metadata: HarnessArtifactMetadata; bytes: Uint8Array }>()
  let size = 0
  const readArtifact: NonNullable<HarnessExecutionPorts['readArtifact']> = async ({
    artifactId,
    start = 0,
    end = start + HARNESS_ARTIFACT_MAX_READ_CHARS,
    mediaPart,
  }) => {
    const item = stored.get(artifactId)
    if (!item || Date.now() >= deadline) throw new Error('Artifact unavailable.')
    const { metadata, bytes } = item
    await authorize(metadata.toolName)
    const ref = {
      artifactId,
      toolName: metadata.toolName,
      toolCallId: metadata.toolCallId,
      mediaPartCount: metadata.mediaPartCount,
      resource: metadata.resource,
    }
    if (mediaPart !== undefined)
      return { kind: 'media', metadata: { ...ref, mediaPart }, ...readHarnessArtifactMedia(bytes, mediaPart) }
    return { kind: 'text', text: readHarnessArtifactText(bytes, start, end), metadata: ref }
  }
  async function prepare(messages: LanguageModelV4Prompt) {
    const byCall = new Map<string, HarnessArtifactMetadata>()
    for (const msg of messages) {
      if (msg.role === 'assistant')
        for (const part of msg.content) {
          if (part.type === 'tool-call' && part.toolName === 'harness_read_artifact') {
            const id = (part.input as { artifactId?: string } | null)?.artifactId
            const item = id && stored.get(id)
            if (item) byCall.set(part.toolCallId, item.metadata)
          }
        }
      if (msg.role !== 'tool') continue
      for (const part of msg.content) {
        if (
          part.type !== 'tool-result' ||
          part.toolName === 'harness_read_artifact' ||
          !shouldExternalizeHarnessToolOutput(part.output)
        )
          continue
        const bytes = serializeHarnessArtifactOutput(part.output)
        const digest = await harnessArtifactDigest(bytes)
        const artifactId = await harnessArtifactId(runId, part.toolCallId, digest)
        if (!stored.has(artifactId)) {
          if (bytes.length > HARNESS_ARTIFACT_MAX_BYTES || size + bytes.length > HARNESS_ARTIFACT_RUN_MAX_BYTES)
            throw new Error('Run artifact storage limit reached.')
          const metadata = {
            artifactId,
            digest,
            runId,
            workflowRunId: runId,
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            storageId: artifactId,
            createdAt: Date.now(),
            expiresAt: deadline,
            byteSize: bytes.length,
            mediaPartCount: parseHarnessArtifactOutput(bytes).binaryParts.length,
            resource: findResourceIdentity(part.output),
          }
          stored.set(artifactId, { metadata, bytes })
          size += bytes.length
        }
        byCall.set(part.toolCallId, stored.get(artifactId)!.metadata)
      }
    }
    return externalizeOlderHarnessToolResults(messages, byCall)
  }
  return {
    prepare,
    readArtifact,
    save: () =>
      Array.from(stored.values(), ({ metadata, bytes }) => ({
        metadata,
        data: Buffer.from(bytes).toString('base64'),
      })),
    restore: (rows: { metadata: HarnessArtifactMetadata; data: string }[]) => {
      for (const { metadata, data } of rows) {
        if (metadata.runId !== runId) throw new Error('Artifact owner mismatch.')
        const bytes = Buffer.from(data, 'base64')
        size += bytes.length
        if (bytes.length > HARNESS_ARTIFACT_MAX_BYTES || size > HARNESS_ARTIFACT_RUN_MAX_BYTES)
          throw new Error('Artifact limit exceeded.')
        stored.set(metadata.artifactId, { metadata, bytes })
      }
    },
  }
}
