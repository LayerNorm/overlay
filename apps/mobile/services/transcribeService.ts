import { appRequest } from './appApi'

/** Writes down a recording. `needs-plan` when the workspace's plan doesn't include it. */
export async function transcribeAudio(uri: string, workspaceId?: string): Promise<{ kind: 'text'; text: string } | { kind: 'needs-plan' }> {
  const form = new FormData()
  form.append('audio', { uri, name: 'message.m4a', type: 'audio/m4a' } as unknown as Blob)
  const response = await appRequest('/api/v1/transcribe', { method: 'POST', formData: form, workspaceId, timeoutMs: 60_000 })
  const body = (await response.json().catch(() => ({}))) as { text?: string; error?: string }
  if (body.error === 'hosted_transcription_requires_paid_plan') return { kind: 'needs-plan' }
  if (!response.ok) throw new Error('Could not write down this recording.')
  return { kind: 'text', text: (body.text ?? '').trim() }
}
