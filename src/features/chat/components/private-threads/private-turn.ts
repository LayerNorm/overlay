import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { agentToolCapabilities } from '@/shared/agents/tool-groups'
import type { useChatAttachments } from '../useChatAttachments'
import type { PrivateTurnSettings } from './desktop-chat-transport'
import { filesNote } from './private-message-files'
import type { WorkspaceAgentLike } from './private-thread-types'

/** What the desktop app needs to run a turn of a thread on this computer, or null until a model is chosen. */
export function privateTurnSettings(args: {
  model: PrivateTurnSettings['model'] | null | undefined
  agent: Pick<WorkspaceAgentLike, 'name' | 'instructions' | 'allowedToolIds'>
  approvalMode: PrivateTurnSettings['approvalMode']
  /** Only a desktop app that runs local MCP servers accepts the flag. */
  localMcp: boolean
  /** Only a desktop app that can ask questions accepts the flag. */
  questions: boolean
  /** The composer's memory switch is off (only on desktop apps with the full composer). */
  memoryOff: boolean
}): PrivateTurnSettings | null {
  if (!args.model) return null
  return {
    model: args.model,
    agent: {
      name: args.agent.name,
      ...(args.agent.instructions ? { instructions: args.agent.instructions } : {}),
      ...(args.localMcp && agentToolCapabilities(args.agent.allowedToolIds ?? []).has('mcp') ? { localMcp: true } : {}),
    },
    approvalMode: args.approvalMode,
    ...(args.questions ? { questions: true } : {}),
    ...(args.memoryOff ? { memory: false } : {}),
  }
}

type Image = { mimeType: string; name: string; dataUrl: string }
type Document = Parameters<typeof filesNote>[0][number] & { status: string }

/**
 * The message to send from the box: its text, a note naming documents uploaded to Overlay Files (the agent reads them
 * with its Files tools, as in a cloud thread) and its images. Null when there is nothing to send.
 */
export function privateTurnMessage(input: string, images: readonly Image[], documents: readonly Document[]) {
  if (documents.some((document) => document.status === 'uploading')) return 'uploading' as const
  const text = input.trim()
  const ready = documents.filter((document) => document.status === 'ready')
  if (!text && images.length === 0 && ready.length === 0) return null
  return {
    text: [text, filesNote(ready)].filter(Boolean).join('\n\n'),
    files: images.map((image) => ({ type: 'file' as const, mediaType: image.mimeType, filename: image.name, url: image.dataUrl })),
  }
}

/** What the desktop app this page runs in can do for a thread on this computer. */
export function usePrivateThreadFeatures(paged: boolean) {
  const capabilities = useDesktopBridge()?.info.capabilities ?? []
  return {
    localMcp: capabilities.includes('localMcp'),
    questions: paged && capabilities.includes('threadQuestions'),
    canUndo: paged && capabilities.includes('threadUndo'),
    // The whole message box: images, documents in Overlay Files, and the Memory switch.
    fullComposer: paged && capabilities.includes('threadComposer'),
  }
}

const NOOP = () => {}
const NO_ATTACHMENTS = {
  attachedImages: [], setAttachedImages: NOOP, pendingChatDocuments: [], removePendingDocument: NOOP,
  attachmentError: null, fileInputRef: { current: null }, docInputRef: { current: null },
  onAddImages: NOOP, onAddDocumentsFromPicker: NOOP, onOpenAttachmentPreview: NOOP, onOpenFilePreview: NOOP,
}

/** The message box's attachments, paste and memory, or the text-only box of an older desktop app. */
export function privateComposer<Capabilities extends { memory: boolean; vectorSearch: boolean }>(args: {
  full: boolean
  attachments: ReturnType<typeof useChatAttachments>
  input: string
  memoryEnabled: boolean
  capabilities: Capabilities
}) {
  const { full, attachments, input } = args
  const hasFiles = attachments.attachedImages.length > 0 || attachments.pendingChatDocuments.length > 0
  return {
    attachments: full ? {
      attachedImages: attachments.attachedImages, setAttachedImages: attachments.setAttachedImages,
      pendingChatDocuments: attachments.pendingChatDocuments, removePendingDocument: attachments.removePendingDocument,
      attachmentError: attachments.attachmentError, fileInputRef: attachments.fileInputRef, docInputRef: attachments.docInputRef,
      onAddImages: attachments.addImages, onAddDocumentsFromPicker: attachments.addDocumentsFromPicker,
      onOpenAttachmentPreview: NOOP, onOpenFilePreview: NOOP,
    } : NO_ATTACHMENTS,
    onPaste: full ? attachments.handlePaste : NOOP,
    hasText: Boolean(input.trim()) || (full && hasFiles),
    memoryEnabled: full && args.memoryEnabled,
    capabilities: full ? args.capabilities : { ...args.capabilities, memory: false, vectorSearch: false },
  }
}
