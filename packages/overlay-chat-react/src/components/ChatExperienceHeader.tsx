'use client'

import { unstyledButton, unstyledInput } from '@overlay/ui/control-reset'

import { Suspense, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  Check,
  ChevronDown,
  FolderOpen,
  Pencil,
} from 'lucide-react'
import type {
  ChatModel,
  GenerationMode,
  ImageModel,
  ReasoningLevel,
  VideoModel,
  VideoSubMode,
} from '@overlay/chat-core'
import { VIDEO_SUB_MODES, VIDEO_SUB_MODE_LABELS } from '@overlay/chat-core'
import {
  GenerationModeToggle,
} from '@overlay/ui/chat'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger, Button, Input } from '@overlay/ui/primitives'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { AppScreenHeader } from '@overlay/modules-react/shell'
import type { ChatModelIndicatorModel } from './ModelIndicators'
import { ModelQualitiesPanel } from './ModelQualitiesPanel'
import { ModelProviderLogo, ModelSelector } from './ModelSelector'
import { modelReasoningLabel, type ModelReasoningProps } from './ModelReasoningControl'
import { useFavoriteModelIds } from './useFavoriteModelIds'

const TEMPORARY_CHAT_ICON_SRC = '/assets/icons/dashed-chat.png'

export type ModelQualitiesPosition = { x: number; y: number }

function TemporaryChatButton({
  active,
  disabled,
  onClick,
}: {
  active: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <DelayedTooltip
      label={active ? 'Temporary chat is on. Messages are erased when you leave this page.' : 'Start a temporary chat'}
      side="bottom"
    >
      <Button variant="ghost"
        size="icon"
        type="button"
        aria-pressed={active}
        aria-label={active ? 'Disable temporary chat' : 'Enable temporary chat'}
        disabled={disabled}
        onClick={onClick}
        className={active ? 'temporary-chat-inverse-surface border-dashed border-(--temporary-chat-border)' : undefined}
      >
        <span
          aria-hidden
          className="size-4 bg-current"
          style={{
            WebkitMask: `url(${TEMPORARY_CHAT_ICON_SRC}) center / contain no-repeat`,
            mask: `url(${TEMPORARY_CHAT_ICON_SRC}) center / contain no-repeat`,
          }}
        />
      </Button>
    </DelayedTooltip>
  )
}

function PremiumModelsLoadingRows({ divider = false }: { divider?: boolean }) {
  return (
    <div
      className={divider ? 'mt-1 border-t border-(--border)' : ''}
      role="status"
      aria-label="Loading premium models"
    >
      <div className="px-3 pb-1 pt-2 text-[9px] font-medium uppercase tracking-[0.08em] text-(--muted-light)">
        Premium
      </div>
      <div className="space-y-1 px-3 pb-2 pt-1" aria-hidden>
        {[72, 58, 66].map((width) => (
          <div key={width} className="flex h-7 items-center gap-2">
            <span className="ui-skeleton-line h-2.5 w-[10px] rounded-sm" />
            <span className="ui-skeleton-line h-3 rounded-sm" style={{ width: `${width}%` }} />
          </div>
        ))}
      </div>
    </div>
  )
}

export interface ChatExperienceHeaderProps {
  favoriteScope?: string | null
  modelRecommendations?: Partial<Record<GenerationMode, readonly string[]>>
  hideHeader?: boolean
  activeChatId: string | null
  editingChatId: string | null
  editingChatTitle: string
  onEditingChatTitleChange: (value: string) => void
  onCommitChatRename: (chatId: string) => void | Promise<void>
  onCancelChatRename: () => void
  headerTitleInputRef: RefObject<HTMLInputElement | null>
  titleLabel: string
  onBeginHeaderChatRename?: () => void
  showRenameButton: boolean
  projectName?: string | null
  appMode: 'chat' | 'automate'
  isTemporaryChat: boolean
  isActiveLoading: boolean
  onTemporaryChatToggle: () => void
  onGenerationModeChange: (mode: GenerationMode) => void
  generationMode: GenerationMode
  renderExportMenu: () => ReactNode
  modelPickerRef: RefObject<HTMLDivElement | null>
  videoSubModePickerRef: RefObject<HTMLDivElement | null>
  modelPickerListScrollRef: RefObject<HTMLDivElement | null>
  showModelPicker: boolean
  onToggleModelPicker: () => void
  onSetShowModelPicker: (value: boolean | ((prev: boolean) => boolean)) => void
  /** The composer renders the model controls, so the header leaves them out. */
  modelControlsInComposer?: boolean
  modelPickerLabel: string
  hoveredModelId: string | null
  modelQualitiesPos: ModelQualitiesPosition | null
  onHoveredModelChange: (modelId: string | null, position: ModelQualitiesPosition | null) => void
  resolveModel: (modelId: string) => ChatModel | undefined
  getChatModelDisplayName: (modelId: string) => string
  videoSubMode: VideoSubMode
  showVideoSubModePicker: boolean
  onToggleVideoSubModePicker: () => void
  onSetShowVideoSubModePicker: (value: boolean | ((prev: boolean) => boolean)) => void
  onVideoSubModeChange: (value: VideoSubMode) => void
  imageModels: ImageModel[]
  selectedImageModels: string[]
  onSelectImageModel: (modelId: string) => void
  videoModels: VideoModel[]
  selectedVideoModels: string[]
  onSelectVideoModel: (modelId: string) => void
  selectableTextModels: ChatModel[]
  pickerTextModels?: ChatModel[]
  textModelsLoading: boolean
  selectedActModel: string
  selectedModels: string[]
  onToggleTextModel: (modelId: string) => void
  isTextModelLocked?: (modelId: string) => boolean
  onLockedTextModelSelect?: (model: ChatModel) => void
  modelAccessPending?: boolean
  reasoningByModel?: ModelReasoningProps['reasoningByModel']
  onModelReasoningChange?: ModelReasoningProps['onModelReasoningChange']
  reasoning?: ReasoningLevel
  onReasoningChange?: (level: ReasoningLevel | undefined) => void
}

/** The chat's name. While renaming, the pill holds a field in its place. */
function ChatTitle(props: ChatExperienceHeaderProps) {
  const { activeChatId, headerTitleInputRef } = props
  if (!activeChatId || props.editingChatId !== activeChatId) return props.titleLabel
  return (
    <Input
      ref={headerTitleInputRef}
      aria-label="Conversation title"
      className={unstyledInput('h-8 w-56 max-w-full min-w-0 bg-transparent font-medium text-(--foreground) outline-hidden')}
      value={props.editingChatTitle}
      onChange={(e) => props.onEditingChatTitleChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void props.onCommitChatRename(activeChatId)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          props.onCancelChatRename()
        }
      }}
      onBlur={() => void props.onCommitChatRename(activeChatId)}
    />
  )
}

function ModelQualitiesHoverCard({
  modelId,
  position,
  modelPickerRef,
  onClosePicker,
  resolveModel,
  reasoning,
  onReasoningChange,
  onHoveredModelChange,
}: {
  modelId: string
  position: ModelQualitiesPosition
  modelPickerRef: RefObject<HTMLDivElement | null>
  onClosePicker: () => void
  resolveModel: (modelId: string) => ChatModelIndicatorModel | undefined
  reasoning?: ReasoningLevel
  onReasoningChange?: (level: ReasoningLevel | undefined) => void
  onHoveredModelChange: (modelId: string | null, position: ModelQualitiesPosition | null) => void
}) {
  const virtualRef = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => {
          const picker = modelPickerRef.current?.getBoundingClientRect()
          const row = modelPickerRef.current?.querySelector(`[data-model-row="${CSS.escape(modelId)}"]`)?.getBoundingClientRect()
          return picker && row ? new DOMRect(picker.x, row.y, picker.width, row.height) : new DOMRect()
        },
        get contextElement() {
          // Floating UI must observe the row's scroll ancestors, including the
          // model list inside the outer popover, rather than only the panel.
          return modelPickerRef.current?.querySelector<HTMLElement>(`[data-model-row="${CSS.escape(modelId)}"]`) ?? undefined
        },
      },
    }),
    [modelId, modelPickerRef],
  )
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onHoveredModelChange(null, null)
      }}
    >
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        side="right"
        align="start"
        updatePositionStrategy="always"
        aria-label="Model details"
        className="hidden w-64 overflow-visible rounded-lg px-4 py-3 shadow-md md:block"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          onClosePicker()
          onHoveredModelChange(null, null)
        }}
        onInteractOutside={(event) => {
          if (modelPickerRef.current?.contains(event.target as Node)) event.preventDefault()
        }}
        onMouseEnter={() => onHoveredModelChange(modelId, position)}
        onMouseLeave={(event) => {
          // Opening Radix Select suppresses outside pointer events, producing a
          // synthetic leave to Window. Keep the owning hover card mounted while
          // its reasoning control owns that interaction.
          if (event.currentTarget.querySelector('[data-slot="select-trigger"][data-state="open"]')) return
          onHoveredModelChange(null, null)
        }}
      >
        <Suspense fallback={null}>
          <ModelQualitiesPanel
            model={resolveModel(modelId)}
            reasoning={reasoning}
            onReasoningChange={onReasoningChange}
            reasoningPortal={false}
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  )
}

function VideoSubModePicker({
  videoSubModePickerRef,
  isActiveLoading,
  onToggleVideoSubModePicker,
  videoSubMode,
  showVideoSubModePicker,
  onVideoSubModeChange,
  onSetShowVideoSubModePicker,
}: Pick<ChatExperienceHeaderProps,
  | 'videoSubModePickerRef'
  | 'isActiveLoading'
  | 'onToggleVideoSubModePicker'
  | 'videoSubMode'
  | 'showVideoSubModePicker'
  | 'onVideoSubModeChange'
  | 'onSetShowVideoSubModePicker'
>) {
  return (
    <div ref={videoSubModePickerRef} className="relative min-w-0 md:w-auto">
      <Button variant="ghost"
        type="button"
        onClick={onToggleVideoSubModePicker}
        disabled={isActiveLoading}
        className={unstyledButton(`flex h-8 min-h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md bg-(--surface-subtle) px-2.5 py-0 text-left text-xs leading-none md:w-auto md:max-w-52 ${
          isActiveLoading ? 'cursor-not-allowed text-(--muted-light)' : 'text-(--muted) hover:bg-(--border)'
        }`)}
      >
        <span className="min-w-0 truncate">{VIDEO_SUB_MODE_LABELS[videoSubMode]}</span>
        <ChevronDown size={11} className="shrink-0" />
      </Button>
      {showVideoSubModePicker ? (
        <div className="overlay-pop-in absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-(--border) bg-(--surface-elevated) py-1 shadow-lg md:left-auto md:right-0 md:w-52">
          {VIDEO_SUB_MODES.map(({ value, label }) => (
            <Button variant="ghost"
              key={value}
              type="button"
              onClick={() => {
                onVideoSubModeChange(value)
                onSetShowVideoSubModePicker(false)
              }}
              className={unstyledButton(`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-(--surface-muted) ${videoSubMode === value ? 'font-medium text-(--foreground)' : 'text-(--muted)'}`)}
            >
              {videoSubMode === value ? <Check size={10} /> : <span className="inline-block w-[10px]" />}
              {label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function ChatModelPickerDropdown({
  generationMode,
  lockedGenerationMode,
  onGenerationModeChange,
  isActiveLoading,
  modelPickerListScrollRef,
  textModelsLoading,
  imageModels,
  selectedImageModels,
  onSelectImageModel,
  videoModels,
  selectedVideoModels,
  onSelectVideoModel,
  selectableTextModels,
  pickerTextModels,
  selectedActModel,
  onToggleTextModel,
  isTextModelLocked,
  onLockedTextModelSelect,
  favoriteScope,
  modelRecommendations,
  onHoveredModelChange,
  modelSearchInputRef,
  reasoning,
  reasoningByModel,
  onModelReasoningChange,
}: Pick<
  ChatExperienceHeaderProps,
  | 'generationMode'
  | 'onGenerationModeChange'
  | 'isActiveLoading'
  | 'modelPickerListScrollRef'
  | 'textModelsLoading'
  | 'imageModels'
  | 'selectedImageModels'
  | 'onSelectImageModel'
  | 'videoModels'
  | 'selectedVideoModels'
  | 'onSelectVideoModel'
  | 'selectableTextModels'
  | 'pickerTextModels'
  | 'selectedActModel'
  | 'onToggleTextModel'
  | 'isTextModelLocked'
  | 'onLockedTextModelSelect'
  | 'favoriteScope'
  | 'modelRecommendations'
  | 'onHoveredModelChange'
  | 'reasoning'
  | 'onReasoningChange'
  | 'reasoningByModel'
  | 'onModelReasoningChange'
> & { lockedGenerationMode?: GenerationMode; modelSearchInputRef: RefObject<HTMLInputElement | null> }) {
  const { favoriteIds, toggleFavorite } = useFavoriteModelIds(favoriteScope)
  const mediaModels = generationMode === 'image' ? imageModels : videoModels
  const selectedMediaIds = generationMode === 'image' ? selectedImageModels : selectedVideoModels
  const onSelectMediaModel = generationMode === 'image' ? onSelectImageModel : onSelectVideoModel
  const modeToggle = (
    <DelayedTooltip label="Cycle text / image / video (⇧⌘.)" side="left" className="block w-full">
      <span data-tour="generation-mode-toggle" className="block w-full">
        <GenerationModeToggle
          mode={generationMode}
          onChange={onGenerationModeChange}
          disabled={isActiveLoading || Boolean(lockedGenerationMode)}
          layout="stretch"
        />
      </span>
    </DelayedTooltip>
  )
  return (
    <div data-tour="model-picker" className="min-w-0">
      <div className="px-1.5 pt-1.5">{modeToggle}</div>
      {generationMode === 'text' ? (
        <ModelSelector
          models={pickerTextModels ?? selectableTextModels}
          recommendedIds={modelRecommendations?.text}
          favoriteIds={favoriteIds}
          onToggleFavorite={toggleFavorite}
          onListChange={() => onHoveredModelChange(null, null)}
          listRef={modelPickerListScrollRef}
          searchInputRef={modelSearchInputRef}
          isSelected={(m) => m.id === selectedActModel}
          isLocked={isTextModelLocked ? (m) => isTextModelLocked(m.id) : undefined}
          onSelect={(m) => {
            if (m.id !== selectedActModel && isTextModelLocked?.(m.id)) {
              onLockedTextModelSelect?.(m)
              return
            }
            onToggleTextModel(m.id)
          }}
          onRowHover={(m, row) => {
            const r = row.getBoundingClientRect()
            onHoveredModelChange(m.id, { x: r.left - 8, y: r.top + r.height / 2 })
          }}
          beforeList={textModelsLoading ? <PremiumModelsLoadingRows /> : null}
          showReasoning
          reasoningByModel={reasoningByModel ?? { [selectedActModel]: reasoning }}
          onModelReasoningChange={onModelReasoningChange}
        />
      ) : (
        <ModelSelector
          key={generationMode}
          models={mediaModels}
          isDisabled={model => Boolean(model.unavailableReason)}
          recommendedIds={modelRecommendations?.[generationMode]}
          favoriteIds={favoriteIds}
          onToggleFavorite={toggleFavorite}
          onListChange={() => onHoveredModelChange(null, null)}
          listRef={modelPickerListScrollRef}
          searchInputRef={modelSearchInputRef}
          isSelected={(m) => m.id === selectedMediaIds[0]}
          onSelect={(m) => onSelectMediaModel(m.id)}
          onRowHover={(m, row) => {
            const r = row.getBoundingClientRect()
            onHoveredModelChange(m.id, { x: r.right + 8, y: r.top })
          }}
        />
      )}
    </div>
  )
}

export type ChatModelPickerProps = ModelReasoningProps & {
  modelAccessPending?: boolean
  placement?: 'header' | 'composer' | 'field' | 'row'
  modelPickerRef?: RefObject<HTMLDivElement | null>
  modelPickerLabel: string
  showModelPicker?: boolean
  onSetShowModelPicker?: (value: boolean) => void
  generationMode?: GenerationMode
  lockedGenerationMode?: GenerationMode
  hoveredModelId?: string | null
  modelQualitiesPos?: ModelQualitiesPosition | null
  onHoveredModelChange?: (modelId: string | null, position: ModelQualitiesPosition | null) => void
  resolveModel?: (modelId: string) => ChatModel | undefined
  reasoning?: ReasoningLevel
  onReasoningChange?: (level: ReasoningLevel | undefined) => void
  onGenerationModeChange?: (mode: GenerationMode) => void
  isActiveLoading?: boolean
  modelPickerListScrollRef?: RefObject<HTMLDivElement | null>
  textModelsLoading?: boolean
  imageModels?: ImageModel[]
  selectedImageModels?: string[]
  onSelectImageModel?: (modelId: string) => void
  videoModels?: VideoModel[]
  selectedVideoModels?: string[]
  onSelectVideoModel?: (modelId: string) => void
  selectableTextModels: ChatModel[]
  pickerTextModels?: ChatModel[]
  selectedActModel: string
  onToggleTextModel: (modelId: string) => void
  isTextModelLocked?: (modelId: string) => boolean
  onLockedTextModelSelect?: (model: ChatModel) => void
  favoriteScope?: string | null
  modelRecommendations?: Partial<Record<GenerationMode, readonly string[]>>
}

function modelPickerPlacement(placement: ChatModelPickerProps['placement'] = 'header') {
  if (placement === 'row') {
    return {
      rootClass: 'relative min-w-0 shrink',
      tooltipLabel: 'Choose agent model',
      tooltipSide: 'bottom' as const,
      triggerVariant: 'ghost' as const,
      triggerClass: unstyledButton('flex h-7 min-w-0 max-w-48 items-center gap-1.5 rounded-md px-2 text-left text-xs leading-none text-(--muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--foreground)'),
      popoverAlign: 'end' as const,
    }
  }
  if (placement === 'field') {
    return {
      rootClass: 'relative w-full min-w-0',
      tooltipClass: 'flex w-full min-w-0',
      tooltipLabel: 'Choose agent model',
      tooltipSide: 'bottom' as const,
      triggerVariant: 'outline' as const,
      triggerClass: 'flex h-9 w-full min-w-0 items-center justify-between gap-2 px-3 py-2 text-left text-sm',
      popoverAlign: 'start' as const,
    }
  }
  if (placement === 'composer') {
    return {
      rootClass: 'relative min-w-0 shrink',
      tooltipLabel: 'Choose model (⇧⌘/)',
      tooltipSide: 'top' as const,
      triggerVariant: 'ghost' as const,
      triggerClass: unstyledButton('flex h-9 min-w-0 max-w-44 sm:max-w-72 items-center gap-1.5 rounded-lg px-2.5 text-left text-xs leading-none text-(--muted) transition-colors hover:bg-(--surface-muted) hover:text-(--foreground)'),
      popoverAlign: 'end' as const,
    }
  }
  return {
    rootClass: 'relative min-w-0 flex-1 md:w-auto md:flex-none',
    tooltipLabel: 'Choose model (⇧⌘/)',
    tooltipSide: 'bottom' as const,
    triggerVariant: 'ghost' as const,
    triggerClass: unstyledButton('flex h-8 min-h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md bg-(--surface-subtle) px-2.5 py-0 text-left text-xs leading-none text-(--muted) hover:bg-(--border) md:w-auto md:max-w-52'),
    popoverAlign: 'end' as const,
  }
}

function resolvePickerModel(
  modelId: string,
  resolveModel: ChatModelPickerProps['resolveModel'],
  textModels: ChatModel[],
  imageModels: ImageModel[],
  videoModels: VideoModel[],
) {
  return imageModels.find((model) => model.id === modelId)
    ?? videoModels.find((model) => model.id === modelId)
    ?? resolveModel?.(modelId)
    ?? textModels.find((model) => model.id === modelId)
}

const EMPTY_IMAGE_MODELS: ImageModel[] = []
const EMPTY_VIDEO_MODELS: VideoModel[] = []
const EMPTY_SELECTED_MODELS: string[] = []
const IGNORE_MODEL_CHANGE = () => {}

function SelectedModelTriggerLogo({
  model,
  generationMode,
}: {
  model: ChatModel | undefined
  generationMode: GenerationMode
}) {
  if (generationMode !== 'text' || !model?.subscription) return null
  return <ModelProviderLogo model={model} />
}

function SelectedModelReasoningBadge({
  model,
  generationMode,
  selectedActModel,
  reasoning,
  reasoningByModel,
}: {
  model: ChatModel | undefined
  generationMode: GenerationMode
  selectedActModel: string
  reasoning?: ReasoningLevel
  reasoningByModel?: ModelReasoningProps['reasoningByModel']
}) {
  if (generationMode !== 'text' || !model) return null
  const selectedReasoning = reasoningByModel !== undefined
    ? reasoningByModel[selectedActModel]
    : reasoning
  return <span data-slot="selected-model-reasoning" className="shrink-0 text-[11px] font-normal text-(--muted-light)">
    {modelReasoningLabel(model, selectedReasoning)}
  </span>
}

export function ChatModelPicker({
  modelPickerRef,
  modelPickerLabel,
  showModelPicker,
  onSetShowModelPicker,
  generationMode,
  hoveredModelId,
  modelQualitiesPos,
  onHoveredModelChange,
  resolveModel,
  reasoning,
  onReasoningChange,
  reasoningByModel,
  onModelReasoningChange,
  onGenerationModeChange,
  isActiveLoading,
  modelPickerListScrollRef,
  textModelsLoading,
  imageModels,
  selectedImageModels,
  onSelectImageModel,
  videoModels,
  selectedVideoModels,
  onSelectVideoModel,
  selectableTextModels,
  pickerTextModels,
  selectedActModel,
  onToggleTextModel,
  isTextModelLocked,
  onLockedTextModelSelect,
  favoriteScope,
  modelRecommendations,
  placement = 'header',
  lockedGenerationMode,
  modelAccessPending = false,
}: ChatModelPickerProps) {
  const internalPickerRef = useRef<HTMLDivElement>(null)
  const internalListRef = useRef<HTMLDivElement>(null)
  const modelSearchInputRef = useRef<HTMLInputElement>(null)
  const [internalOpen, setInternalOpen] = useState(false)
  const [internalHoveredModelId, setInternalHoveredModelId] = useState<string | null>(null)
  const [internalQualitiesPos, setInternalQualitiesPos] = useState<ModelQualitiesPosition | null>(null)
  const pickerRef = modelPickerRef ?? internalPickerRef
  const listRef = modelPickerListScrollRef ?? internalListRef
  const open = !modelAccessPending && (showModelPicker ?? internalOpen)
  const activeGenerationMode = lockedGenerationMode ?? generationMode ?? 'text'
  const activeImageModels = imageModels ?? EMPTY_IMAGE_MODELS
  const activeVideoModels = videoModels ?? EMPTY_VIDEO_MODELS
  const activeSelectedImageModels = selectedImageModels ?? EMPTY_SELECTED_MODELS
  const activeSelectedVideoModels = selectedVideoModels ?? EMPTY_SELECTED_MODELS
  const activeHoveredModelId = hoveredModelId === undefined ? internalHoveredModelId : hoveredModelId
  const activeQualitiesPos = modelQualitiesPos === undefined ? internalQualitiesPos : modelQualitiesPos
  const placementConfig = modelPickerPlacement(placement)
  const selectedTextModel = (pickerTextModels ?? selectableTextModels).find((model) => model.id === selectedActModel)
  const handleOpenChange = (value: boolean) => {
    if (value && modelAccessPending) return
    if (showModelPicker === undefined) setInternalOpen(value)
    onSetShowModelPicker?.(value)
  }
  const handleHoveredModelChange = (modelId: string | null, position: ModelQualitiesPosition | null) => {
    if (hoveredModelId === undefined) {
      setInternalHoveredModelId(modelId)
      setInternalQualitiesPos(position)
    }
    onHoveredModelChange?.(modelId, position)
  }
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <div
        data-tour="model-picker"
        className={placementConfig.rootClass}
      >
        <DelayedTooltip
          label={placementConfig.tooltipLabel}
          side={placementConfig.tooltipSide}
          className={'tooltipClass' in placementConfig ? placementConfig.tooltipClass : undefined}
        >
          <PopoverTrigger asChild>
            <Button variant={placementConfig.triggerVariant}
              type="button"
              disabled={modelAccessPending}
              className={placementConfig.triggerClass}
            >
              <SelectedModelTriggerLogo
                model={selectedTextModel}
                generationMode={activeGenerationMode}
              />
              <span className="min-w-0 truncate">{modelPickerLabel}</span>
              <SelectedModelReasoningBadge
                model={selectedTextModel}
                generationMode={activeGenerationMode}
                selectedActModel={selectedActModel}
                reasoning={reasoning}
                reasoningByModel={reasoningByModel}
              />
              <ChevronDown size={11} className="shrink-0" />
            </Button>
          </PopoverTrigger>
        </DelayedTooltip>
        <PopoverContent
          ref={pickerRef}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            modelSearchInputRef.current?.focus()
          }}
          align={placementConfig.popoverAlign}
          aria-label="Choose model"
          data-tour="model-picker"
          className="w-[min(24rem,calc(100vw-1rem))] rounded-lg p-0"
        >
          {activeHoveredModelId && activeQualitiesPos ? (
            <ModelQualitiesHoverCard
              onClosePicker={() => handleOpenChange(false)}
              modelPickerRef={pickerRef}
              modelId={activeHoveredModelId}
              position={activeQualitiesPos}
              resolveModel={(id) => resolvePickerModel(id, resolveModel, pickerTextModels ?? selectableTextModels, activeImageModels, activeVideoModels)}
              reasoning={reasoning}
              onHoveredModelChange={handleHoveredModelChange}
            />
          ) : null}
          <ChatModelPickerDropdown
            reasoning={reasoning}
            onReasoningChange={onReasoningChange}
            reasoningByModel={reasoningByModel}
            onModelReasoningChange={onModelReasoningChange}
            favoriteScope={favoriteScope}
            modelRecommendations={modelRecommendations}
            generationMode={activeGenerationMode}
            lockedGenerationMode={lockedGenerationMode}
            onGenerationModeChange={lockedGenerationMode ? IGNORE_MODEL_CHANGE : onGenerationModeChange ?? IGNORE_MODEL_CHANGE}
            isActiveLoading={isActiveLoading ?? false}
            modelPickerListScrollRef={listRef}
            textModelsLoading={textModelsLoading ?? false}
            imageModels={activeImageModels}
            selectedImageModels={activeSelectedImageModels}
            onSelectImageModel={onSelectImageModel ?? IGNORE_MODEL_CHANGE}
            videoModels={activeVideoModels}
            selectedVideoModels={activeSelectedVideoModels}
            onSelectVideoModel={onSelectVideoModel ?? IGNORE_MODEL_CHANGE}
            selectableTextModels={selectableTextModels}
            pickerTextModels={pickerTextModels}
            selectedActModel={selectedActModel}
            onToggleTextModel={onToggleTextModel}
            isTextModelLocked={isTextModelLocked}
            onLockedTextModelSelect={(model) => {
              handleOpenChange(false)
              onLockedTextModelSelect?.(model)
            }}
            onHoveredModelChange={handleHoveredModelChange}
            modelSearchInputRef={modelSearchInputRef}
          />
        </PopoverContent>
      </div>
    </Popover>
  )
}

/** Video sub-mode and model picker, placed in the header or in the composer footer. */
export function ChatModelControls({
  placement = 'header',
  ...props
}: ChatExperienceHeaderProps & { placement?: 'header' | 'composer' }) {
  return (
    <>
      {props.generationMode === 'video' ? <VideoSubModePicker {...props} /> : null}
      <ChatModelPicker {...props} placement={placement} />
    </>
  )
}

export function ChatExperienceHeader(props: ChatExperienceHeaderProps) {
  const { hideHeader = false, activeChatId } = props
  const renaming = Boolean(activeChatId && props.editingChatId === activeChatId)
  return (
    <AppScreenHeader
      className={hideHeader ? 'hidden' : undefined}
      title={<ChatTitle {...props} />}
      metadata={props.projectName ? <span className="flex items-center gap-1 text-xs"><FolderOpen size={11} aria-hidden />{props.projectName}</span> : undefined}
      actions={(
        <>
          {props.modelControlsInComposer ? null : <ChatModelControls {...props} />}
          {props.showRenameButton && !renaming ? (
            <Button variant="ghost" size="icon" type="button" onClick={props.onBeginHeaderChatRename} aria-label="Rename chat" title="Rename chat" className="max-md:hidden"><Pencil size={15} /></Button>
          ) : null}
          {props.appMode === 'chat' ? (
            <TemporaryChatButton active={props.isTemporaryChat} disabled={props.isActiveLoading} onClick={props.onTemporaryChatToggle} />
          ) : null}
          {props.renderExportMenu()}
        </>
      )}
    />
  )
}
