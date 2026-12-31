import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, View, type TextInput } from 'react-native'
import { Feather } from '@expo/vector-icons'
import { Image } from 'expo-image'
import type { CapabilityCheck, ImageModel, VideoModel } from '@overlay/app-core'
import type { Theme } from '../../constants/theme'
import { useDictation } from '../../hooks/useDictation'
import type { ChatToolRequestId } from '../../../../src/shared/chat/tool-requests'
import type { ChatMentionItem, ChatMentionType } from '../../services/chatTypes'
import { searchMentions } from '../../services/conversationActionsService'
import { chatToolOptionsForCapabilities, isMemoryToggleAvailable } from '../../lib/chatTools'
import { groupMentions, mentionIcon, mentionToRequestBody } from '../../lib/chatMentions'
import { T } from '../shell/primitives'
import { ComposerOptions } from './ComposerMenus'
import { MAX_ATTACHMENTS } from '../../lib/photoFit'
import { useMode } from '../../contexts/ModeContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { api } from '../../services/convexApi'
import { namesOf, peopleIn, type PendingPhoto } from './chatDraft'
import { MentionList } from './MentionList'
import { MessageCapsule } from './MessageCapsule'

const MENTION_KIND: Partial<Record<ChatMentionType, string>> = {
  file: 'File', chat: 'Chat', automation: 'Automation', skill: 'Skill', mcp: 'App', connector: 'App', agent: 'Agent', person: 'Person',
}

export interface PendingDocument {
  clientId: string
  name: string
  fileIds: string[]
  status: 'uploading' | 'ready' | 'error'
  error?: string
}

export interface ComposerReplyContext {
  snippet: string
  bodyForModel: string
  replyToTurnId?: string
}

export type ComposerGenerationKind = 'image' | 'video' | null
export type ComposerRequestMode = 'chat' | 'automate'

interface ComposerProps {
  theme: Theme
  workspaceId: string | null
  /** Opens the plans, when speaking a message needs one. */
  onPlans: () => void
  inputValue: string
  onChangeInput: (value: string) => void
  onSend: () => void
  onStop: () => void
  /** While a reply runs, sends the typed message now: the reply stops and a new one starts. */
  onSteer?: () => void
  /** While a reply runs, holds the message until it ends. */
  onQueue?: () => void
  isSending: boolean
  sendDisabled?: boolean
  isTemporary?: boolean

  // Attachments
  photos: readonly PendingPhoto[]
  onRemovePhoto: (id: string) => void
  pendingDocuments: PendingDocument[]
  onRemoveDocument: (clientId: string) => void
  attachmentError: string | null
  /** A button beside the error, such as See plans. */
  attachmentErrorAction?: { label: string; onPress: () => void } | null
  onPickImage: () => void
  onPickCamera: () => void
  onPickFile: () => void

  // Mentions
  mentions: ChatMentionItem[]
  onAddMention: (item: ChatMentionItem) => void
  onRemoveMention: (item: ChatMentionItem) => void

  // Per-request tools + memory + mode
  capabilities: CapabilityCheck | null
  selectedToolIds: ChatToolRequestId[]
  onToggleTool: (id: ChatToolRequestId) => void
  memoryEnabled: boolean
  onToggleMemory: () => void
  requestMode: ComposerRequestMode
  onChangeRequestMode: (mode: ComposerRequestMode) => void

  // Media generation
  imageModels: ImageModel[]
  videoModels: VideoModel[]
  generationKind: ComposerGenerationKind
  selectedImageModelId: string | null
  selectedVideoModelId: string | null
  onSelectGeneration: (kind: ComposerGenerationKind, modelId: string | null) => void

  // Reply context
  replyContext: ComposerReplyContext | null
  onClearReply: () => void

  /** Lets the chat focus or blur the field. */
  inputRef?: React.RefObject<TextInput | null>
}

/** Trailing `@token` the user is actively typing — drives the mention list. */
function trailingMentionQuery(text: string): string | null {
  const match = /(?:^|\s)@([\p{L}\p{N}_-]{0,40})$/u.exec(text)
  return match ? match[1] : null
}

/** Something this message carries besides its text, with a way to drop it. */
function Chip({ icon, label, onRemove, removeLabel, theme }: { icon: string; label: string; onRemove: () => void; removeLabel: string; theme: Theme }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 34, maxWidth: 240, borderRadius: 17, paddingLeft: 12, paddingRight: 4, backgroundColor: theme.surfaceSubtle }}>
      <Image alt="" source={`sf:${icon}`} style={{ width: 15, height: 15 }} contentFit="contain" tintColor={theme.foreground as string} />
      <T numberOfLines={1} style={{ flexShrink: 1, color: theme.foreground, fontSize: 14 }}>{label}</T>
      <Pressable accessibilityRole="button" accessibilityLabel={removeLabel} hitSlop={8} onPress={onRemove} style={{ width: 26, height: 26, alignItems: 'center', justifyContent: 'center' }}>
        <Image alt="" source="sf:xmark" style={{ width: 10, height: 10 }} contentFit="contain" tintColor={theme.muted as string} />
      </Pressable>
    </View>
  )
}

/** The message bar of a personal chat: the shared capsule, with this chat's extra choices in its + menu. */
export function Composer({
  theme,
  workspaceId,
  onPlans,
  inputValue,
  onChangeInput,
  onSend,
  onStop,
  onSteer,
  onQueue,
  isSending,
  sendDisabled,
  isTemporary,
  photos,
  onRemovePhoto,
  pendingDocuments,
  onRemoveDocument,
  attachmentError,
  attachmentErrorAction,
  onPickImage,
  onPickCamera,
  onPickFile,
  mentions,
  onAddMention,
  onRemoveMention,
  capabilities,
  selectedToolIds,
  onToggleTool,
  memoryEnabled,
  onToggleMemory,
  requestMode,
  onChangeRequestMode,
  imageModels,
  videoModels,
  generationKind,
  selectedImageModelId,
  selectedVideoModelId,
  onSelectGeneration,
  replyContext,
  onClearReply,
  inputRef,
}: ComposerProps): React.ReactElement {
  const latestInput = useRef(inputValue)
  useEffect(() => { latestInput.current = inputValue }, [inputValue])
  const dictation = useDictation({
    workspaceId,
    onText: useCallback((text: string) => {
      const current = latestInput.current
      onChangeInput(current.trim() ? `${current.trimEnd()} ${text}` : text)
      setTimeout(() => inputRef?.current?.focus(), 60)
    }, [inputRef, onChangeInput]),
    onPlans,
  })

  const mentionQuery = useMemo(() => trailingMentionQuery(inputValue), [inputValue])
  const [mentionResults, setMentionResults] = useState<ChatMentionItem[]>([])
  const mentionSeq = useRef(0)
  useEffect(() => {
    const seq = ++mentionSeq.current
    const handle = setTimeout(() => {
      if (mentionQuery === null) { setMentionResults([]); return }
      void searchMentions(mentionQuery || ' ')
        .then((items) => {
          if (seq === mentionSeq.current) setMentionResults(items.filter((item) => !mentions.some((m) => m.id === item.id && m.type === item.type)))
        })
        .catch(() => { if (seq === mentionSeq.current) setMentionResults([]) })
    }, mentionQuery === null ? 0 : 220)
    return () => { clearTimeout(handle); mentionSeq.current++ }
  }, [mentionQuery, mentions])
  // Teammates can only be reached from a workspace's own chats.
  const { mode } = useMode()
  const members = useLiveResource(api.collaboration.management.view, workspaceId && mode === 'workspace' && mentionQuery !== null ? { workspaceId, view: 'people' } : null)
  const teammates = useMemo<ChatMentionItem[]>(() => (members.data?.items ?? []).flatMap((row) =>
    row.kind === 'member' && row.principalId && row.principalId !== members.data?.currentPrincipalId &&
    row.name.toLowerCase().includes((mentionQuery ?? '').toLowerCase()) && !mentions.some((item) => item.id === row.principalId)
      ? [{ type: 'person' as const, id: row.principalId, name: row.name }] : []), [members.data, mentionQuery, mentions])
  const people = peopleIn(mentions)
  const mentionRows = useMemo(
    () => (mentionQuery === null ? [] : [...teammates.slice(0, 3).map((item) => ({ item, kind: 'Person' })), ...groupMentions(mentionResults).flatMap((group) => group.items.slice(0, 3).map((item) => ({ item, kind: MENTION_KIND[item.type] ?? group.label })))].slice(0, 6)),
    [mentionQuery, mentionResults, teammates],
  )

  // The capsule shows this chat's photo and files the way every other conversation shows its own.
  const attachments = {
    items: [
      ...photos.map((photo) => ({ id: photo.id, kind: 'photo' as const, name: 'Photo', uri: photo.dataUrl, mimeType: 'image/jpeg', status: 'ready' as const })),
      ...pendingDocuments.map((doc) => ({
        id: doc.clientId, kind: 'file' as const, name: doc.name, uri: '', mimeType: '',
        status: doc.status === 'error' ? 'failed' as const : doc.status,
      })),
    ],
    full: photos.length + pendingDocuments.length >= MAX_ATTACHMENTS,
    pickPhotos: async () => onPickImage(),
    takePhoto: async () => onPickCamera(),
    pickFiles: async () => onPickFile(),
    remove: (id: string) => (photos.some((photo) => photo.id === id) ? onRemovePhoto(id) : onRemoveDocument(id)),
  }

  const tools = useMemo(() => chatToolOptionsForCapabilities(capabilities), [capabilities])
  const generationModelId = generationKind === 'image' ? selectedImageModelId : selectedVideoModelId
  const generationModel = (generationKind === 'image' ? imageModels : videoModels).find((model) => model.id === generationModelId)
  const chosenTools = tools.filter((tool) => selectedToolIds.includes(tool.id))

  return (
    <View>
      <MentionList
        theme={theme}
        rows={mentionRows.map(({ item, kind }) => ({
          id: `${item.type}-${item.id}`,
          name: item.name,
          detail: kind,
          avatar: <Feather name={mentionIcon(item.type)} size={18} color={theme.muted} />,
          onPick: () => {
            // The `@token` leaves the text; the mention rides along as a chip.
            onChangeInput(inputValue.replace(/(?:^|\s)@[\p{L}\p{N}_-]{0,40}$/u, ''))
            onAddMention(item)
            setMentionResults([])
          },
        }))}
      />
      {attachmentError ? (
        <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 14, marginBottom: 4, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
          <T style={{ flex: 1, color: theme.foreground, fontSize: 15, lineHeight: 20 }}>{attachmentError}</T>
          {attachmentErrorAction ? (
            <Pressable accessibilityRole="button" hitSlop={12} onPress={attachmentErrorAction.onPress}>
              <T style={{ fontFamily: 'GeistSemibold', fontSize: 15, color: theme.foreground }}>{attachmentErrorAction.label}</T>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {mentions.length || generationKind || chosenTools.length || requestMode === 'automate' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, paddingBottom: 2 }}>
          {generationKind ? (
            <Chip theme={theme} icon={generationKind === 'image' ? 'paintbrush' : 'film'} label={generationModel?.name ?? (generationKind === 'image' ? 'Image' : 'Video')}
              removeLabel={generationKind === 'image' ? 'Stop making images' : 'Stop making videos'} onRemove={() => onSelectGeneration(null, null)} />
          ) : null}
          {requestMode === 'automate' ? <Chip theme={theme} icon="bolt" label="Automate" removeLabel="Back to chat" onRemove={() => onChangeRequestMode('chat')} /> : null}
          {chosenTools.map((tool) => (
            <Chip key={tool.id} theme={theme} icon="wrench.and.screwdriver" label={tool.label} removeLabel={`Stop using ${tool.label}`} onRemove={() => onToggleTool(tool.id as ChatToolRequestId)} />
          ))}
          {mentions.map((item) => (
            <Chip key={`${item.type}-${item.id}`} theme={theme} icon="at" label={item.name} removeLabel={`Remove mention ${item.name}`} onRemove={() => onRemoveMention(item)} />
          ))}
        </View>
      ) : null}
      {people.length ? (
        <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 14, marginBottom: 4, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
          <T style={{ color: theme.foreground, fontSize: 15, lineHeight: 20 }}>{`This starts a chat with ${namesOf(people)}. They get this message only; what you said here stays private.`}</T>
        </View>
      ) : null}
      <MessageCapsule
        value={inputValue}
        onChangeText={onChangeInput}
        placeholder={isTemporary ? 'Nothing here is saved' : 'Ask anything'}
        accessibilityLabel="Message"
        // While a reply runs, Send stops it and sends this message now.
        onSend={() => (isSending ? onSteer?.() : onSend())}
        onStop={onStop}
        onQueue={onQueue}
        generating={isSending}
        disabled={sendDisabled}
        attachments={attachments}
        dictation={dictation}
        reply={replyContext ? { label: 'Replying', text: replyContext.snippet } : null}
        onClearReply={onClearReply}
        inputRef={inputRef}
        maxLength={10000}
        options={
          <ComposerOptions
            tools={tools}
            selectedToolIds={selectedToolIds}
            onToggleTool={(id) => onToggleTool(id as ChatToolRequestId)}
            memoryAvailable={isMemoryToggleAvailable(capabilities)}
            memoryEnabled={memoryEnabled}
            onToggleMemory={onToggleMemory}
            requestMode={requestMode}
            onChangeRequestMode={onChangeRequestMode}
            imageModels={imageModels}
            videoModels={videoModels}
            generationKind={generationKind}
            activeGenerationModelId={generationModelId}
            onSelectGeneration={onSelectGeneration}
          />
        }
      />
    </View>
  )
}

export { mentionToRequestBody }
