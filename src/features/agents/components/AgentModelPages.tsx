'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronDown, Layers, Lock, Plus, Search } from 'lucide-react'
import { getEffectiveReasoningForModel } from '@overlay/chat-core'
import { filterModels, groupModelsByProvider, ModelProviderLogo } from '@overlay/chat-react'
import { canManageWorkspace } from '@overlay/workspace-contracts'
import { unstyledButton, unstyledInput } from '@overlay/ui/control-reset'
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'
import { SettingsGroup, SettingsRow } from '@/components/layout/SettingsList'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { useWorkspacePlanTier } from '@/hooks/use-workspace-scope'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { EFFORT_HINTS, modelGroups, modelWord, workKindOf, type ModelGroup } from '@/shared/ai/gateway/model-suggestions'
import type { ChatModel, ModelReasoningLevel } from '@/shared/ai/gateway/model-types'
import type { AgentSettingsPageKind } from '../lib/thread-panel-pages'
import type { useAgentEditorController } from './AgentEditorPage'

type Editor = ReturnType<typeof useAgentEditorController>
type Choice = { modelId: string; reasoning?: ModelReasoningLevel; onModel(id: string): void; onReasoning(level: ModelReasoningLevel | undefined): void }

const effortLevels = (model: Pick<ChatModel, 'reasoningLevels'>) => {
  const levels = model.reasoningLevels?.filter((level) => level.value !== 'provider-default') ?? []
  return levels.length ? [{ value: 'provider-default' as const, label: 'Default' }, ...levels] : []
}

/** The chosen effort's name, or null where the model decides or offers none. */
export function chosenEffort(model: ChatModel | undefined, reasoning: ModelReasoningLevel | undefined): string | null {
  if (!model) return null
  const value = getEffectiveReasoningForModel(model, reasoning) ?? 'provider-default'
  return value === 'provider-default' ? null : effortLevels(model).find((level) => level.value === value)?.label ?? null
}

/** The chosen model's own effort levels, in a short menu on its row. */
function EffortMenu({ model, reasoning, onChange }: { model: ChatModel; reasoning?: ModelReasoningLevel; onChange(level: ModelReasoningLevel | undefined): void }) {
  const [open, setOpen] = useState(false)
  const levels = effortLevels(model)
  if (!levels.length) return null
  const now = getEffectiveReasoningForModel(model, reasoning) ?? 'provider-default'
  const label = levels.find((level) => level.value === now)?.label ?? 'Default'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="xs" type="button" aria-label={`Effort for ${model.name}: ${label}`} className="shrink-0 rounded-full font-normal">
          {label} effort<ChevronDown size={13} aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" role="menu" aria-label={`Effort for ${model.name}`} className="w-60 p-1">
        {levels.map((level) => (
          <Button key={level.value} variant="ghost" type="button" role="menuitemradio" aria-checked={level.value === now}
            onClick={() => { onChange(level.value === 'provider-default' ? undefined : level.value); setOpen(false) }}
            className={unstyledButton('flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left hover:bg-(--settings-press) focus-visible:bg-(--settings-press)')}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-(--foreground)">{level.label}</span>
              <span className="block text-xs font-normal text-(--muted)">{EFFORT_HINTS[level.value]}</span>
            </span>
            {level.value === now ? <Check size={15} aria-hidden className="shrink-0" /> : null}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

function ModelRow({ model, word, locked, pick }: { model: ChatModel; word: string; locked: boolean; pick: Choice }) {
  const selected = model.id === pick.modelId
  return (
    <SettingsRow role="radio" aria-checked={selected} leading={<ModelProviderLogo model={model} size={16} />}
      label={<span className={selected ? 'font-medium' : undefined}>{model.name}</span>}
      disabled={!selected && (locked || model.subscription?.unavailable)}
      value={selected ? undefined : locked ? <Lock size={13} aria-label="Needs a paid plan" /> : word || undefined}
      onClick={() => { if (!selected) pick.onModel(model.id) }}
      trailing={selected ? (
        <span className="flex shrink-0 items-center gap-2">
          <EffortMenu model={model} reasoning={pick.reasoning} onChange={pick.onReasoning} />
          <Check size={16} strokeWidth={2.25} aria-hidden />
        </span>
      ) : undefined} />
  )
}

/** Overlay's models are paid with workspace credit, so a workspace without a plan can look but not choose. */
function useOverlayModels() {
  const workspace = useOptionalWorkspace()?.activeWorkspace
  const tier = useWorkspacePlanTier()
  return { locked: tier === 'free', billed: tier !== 'unlimited', canUpgrade: Boolean(workspace && canManageWorkspace(workspace.role)) }
}

function GroupMeta({ source, overlay }: { source: ModelGroup<ChatModel>['source']; overlay: ReturnType<typeof useOverlayModels> }) {
  if (source !== 'overlay') return <span className="shrink-0 text-xs">{source === 'plan' ? 'Included' : 'Your key'}</span>
  if (!overlay.locked) return overlay.billed ? <span className="shrink-0 text-xs">Uses credit</span> : null
  return overlay.canUpgrade
    ? <Button variant="link" size="xs" type="button" className="h-auto p-0" onClick={() => openSettings(UPGRADE_SETTINGS)}>Upgrade</Button>
    : <span className="shrink-0 text-xs">Needs a paid plan</span>
}

function reconnectNote(models: readonly ChatModel[]) {
  const lost = models.find((model) => model.subscription?.unavailable)
  if (!lost) return null
  return (
    <>
      {lost.connectionName} needs to be reconnected. No alternate model will be used.{' '}
      {lost.subscription!.recoveryHref ? <a href={lost.subscription!.recoveryHref} className="text-(--foreground) underline underline-offset-2">Reconnect</a> : null}
    </>
  )
}

const pickOf = ({ form }: Editor): Choice => ({
  modelId: form.modelId, reasoning: form.reasoning,
  onModel: (id) => { form.setModelId(id); form.markDirty() },
  onReasoning: (level) => form.setReasoning(level),
})

/** What the agent can run on: the AI connected here first, then a few of Overlay's models, each group led by a suggestion. */
export function ModelPage({ editor, onOpen }: { editor: Editor; onOpen(kind: AgentSettingsPageKind): void }) {
  const { form, modelField, agent } = editor
  const models = modelField.selectableTextModels
  const overlay = useOverlayModels()
  const pick = pickOf(editor)
  const kind = workKindOf(`${form.name} ${agent?.description ?? ''} ${form.instructions}`)
  const groups = useMemo(() => modelGroups(models, kind), [kind, models])
  const current = models.find((model) => model.id === form.modelId)
  const listed = groups.some((group) => group.short.some((model) => model.id === form.modelId))
  const connected = groups.some((group) => group.source !== 'overlay')
  const connect = (
    <SettingsRow icon={Plus} label={connected ? 'Connect another AI' : 'Use an AI you already pay for'} hint={connected ? undefined : 'ChatGPT, Claude, Grok, Kimi or an API key'}
      chevron onClick={() => openSettings('/app/settings?section=providers')} />
  )
  return (
    <>
      {connected ? null : <SettingsGroup>{connect}</SettingsGroup>}
      {current && !listed && !groups.some((group) => group.models.includes(current)) ? (
        <SettingsGroup title="In use"><ModelRow model={current} word="" locked={false} pick={pick} /></SettingsGroup>
      ) : null}
      {groups.map((group) => {
        // The model in use always shows, even when it is not one of the few listed.
        const shown = current && !listed && group.models.includes(current) ? [current, ...group.short] : group.short
        return (
          <SettingsGroup key={group.id} role="radiogroup" title={<span className="font-medium text-(--foreground)">{group.name}</span>}
            meta={<GroupMeta source={group.source} overlay={overlay} />} note={reconnectNote(group.models)}>
            {shown.map((model) => <ModelRow key={model.id} model={model} word={modelWord(model, group)} locked={group.source === 'overlay' && overlay.locked} pick={pick} />)}
          </SettingsGroup>
        )
      })}
      {modelField.textModelsLoading ? <p role="status" className="px-4 text-[13px] text-(--muted)">Loading models…</p> : null}
      <SettingsGroup>
        <SettingsRow icon={Layers} label="All models" value={String(models.length)} chevron onClick={() => onOpen('all-models')} />
        {connected ? connect : null}
      </SettingsGroup>
    </>
  )
}

/** Every model, by the plan or the maker it comes from. */
export function AllModelsPage({ editor }: { editor: Editor }) {
  const [query, setQuery] = useState('')
  const overlay = useOverlayModels()
  const pick = pickOf(editor)
  const models = editor.modelField.selectableTextModels
  const sections = useMemo(() => {
    const found = filterModels(models, query)
    const connected = modelGroups(found, 'general').filter((group) => group.source !== 'overlay')
    const own = new Set(connected.flatMap((group) => group.models))
    const hosted = groupModelsByProvider(found.filter((model) => !own.has(model))).filter((section) => section.provider)
    return [
      ...connected.map(({ id, name, source, models: list }) => ({ id, name, source, models: list })),
      ...hosted.map((section) => ({ id: section.id, name: section.label, source: 'overlay' as const, models: section.models })),
    ]
  }, [models, query])
  return (
    <>
      <label className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-(--settings-group) px-3.5 text-(--muted)">
        <Search size={15} aria-hidden />
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search models" aria-label="Search models" autoComplete="off"
          className={unstyledInput('min-w-0 flex-1 bg-transparent text-sm text-(--foreground) outline-none placeholder:text-(--muted)')} />
      </label>
      {sections.map((section) => (
        <SettingsGroup key={section.id} role="radiogroup" title={<span className="font-medium text-(--foreground)">{section.name}</span>}
          meta={<GroupMeta source={section.source} overlay={overlay} />} note={reconnectNote(section.models)}>
          {section.models.map((model) => <ModelRow key={model.id} model={model} word="" locked={section.source === 'overlay' && overlay.locked} pick={pick} />)}
        </SettingsGroup>
      ))}
      {sections.length ? null : <p role="status" className="px-4 py-6 text-center text-[13px] text-(--muted)">No models match that.</p>}
    </>
  )
}
