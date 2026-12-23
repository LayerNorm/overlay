import React from 'react'
import { Button, Menu, Picker, Section, Text, Toggle } from '@expo/ui/swift-ui'
import { menuActionDismissBehavior, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers'
import type { ImageModel, VideoModel } from '@overlay/app-core'

const keepOpen = [menuActionDismissBehavior('disabled')]

/** What a personal chat adds to the + menu: pictures and video, tools for the next message, memory and automations. */
export function ComposerOptions({
  tools,
  selectedToolIds,
  onToggleTool,
  memoryAvailable,
  memoryEnabled,
  onToggleMemory,
  requestMode,
  onChangeRequestMode,
  imageModels,
  videoModels,
  generationKind,
  activeGenerationModelId,
  onSelectGeneration,
}: {
  tools: { id: string; label: string }[]
  selectedToolIds: readonly string[]
  onToggleTool: (id: string) => void
  memoryAvailable: boolean
  memoryEnabled: boolean
  onToggleMemory: () => void
  requestMode: 'chat' | 'automate'
  onChangeRequestMode: (mode: 'chat' | 'automate') => void
  imageModels: ImageModel[]
  videoModels: VideoModel[]
  generationKind: 'image' | 'video' | null
  activeGenerationModelId: string | null | undefined
  onSelectGeneration: (kind: 'image' | 'video', id: string | null) => void
}) {
  const generation = (kind: 'image' | 'video', models: { id: string; name: string }[]) =>
    models.length ? (
      <Menu label={kind === 'image' ? 'Make an image' : 'Make a video'} systemImage={kind === 'image' ? 'paintbrush' : 'film'}>
        {generationKind === kind ? <Button label="Off" systemImage="xmark" onPress={() => onSelectGeneration(kind, null)} /> : null}
        {models.map((model) => (
          <Button
            key={model.id}
            label={model.name}
            systemImage={generationKind === kind && model.id === activeGenerationModelId ? 'checkmark' : undefined}
            onPress={() => onSelectGeneration(kind, model.id)}
          />
        ))}
      </Menu>
    ) : null
  return (
    <Section>
      {generation('image', imageModels)}
      {generation('video', videoModels)}
      {tools.length ? (
        <Menu label="Tools" systemImage="wrench.and.screwdriver">
          {tools.map((tool) => (
            <Toggle key={tool.id} label={tool.label} isOn={selectedToolIds.includes(tool.id)} onIsOnChange={() => onToggleTool(tool.id)} modifiers={keepOpen} />
          ))}
        </Menu>
      ) : null}
      <Picker label="Mode" systemImage="bolt" selection={requestMode} onSelectionChange={(mode: 'chat' | 'automate') => onChangeRequestMode(mode)} modifiers={[pickerStyle('menu')]}>
        <Text modifiers={[tag('chat')]}>Chat</Text>
        <Text modifiers={[tag('automate')]}>Automate</Text>
      </Picker>
      {memoryAvailable ? <Toggle label="Use memory" systemImage="brain" isOn={memoryEnabled} onIsOnChange={onToggleMemory} modifiers={keepOpen} /> : null}
    </Section>
  )
}
