/* eslint-disable @typescript-eslint/no-require-imports */
import React, { useMemo, useState } from 'react'
import { Image as RNImage, Pressable, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import {
  Button,
  ContentUnavailableView,
  ContextMenu,
  Form,
  HStack,
  Host,
  Image as Symbol,
  RNHostView,
  Section,
  Spacer,
  Text,
} from '@expo/ui/swift-ui'
import {
  font,
  foregroundStyle,
  frame,
  scrollContentBackground,
  scrollDismissesKeyboard,
  tint,
} from '@expo/ui/swift-ui/modifiers'
import type { ChatModel, ImageModel, VideoModel } from '@overlay/app-core'
import type { Theme } from '../../constants/theme'
import { modelSections, type ModelItem } from '../../lib/chatModels'
import { NativeSegmented } from '../navigation/NativeSegmented'

export type ModelMode = 'text' | 'image' | 'video'
const logos = {
  openai: require('../../assets/model-logos/openai.png'), anthropic: require('../../assets/model-logos/anthropic.png'), google: require('../../assets/model-logos/google.png'), xai: require('../../assets/model-logos/xai.png'), deepseek: require('../../assets/model-logos/deepseek.png'), groq: require('../../assets/model-logos/groq.png'), nvidia: require('../../assets/model-logos/nvidia.png'), meta: require('../../assets/model-logos/meta.png'), mistral: require('../../assets/model-logos/mistral.png'), minimax: require('../../assets/model-logos/minimax-color.png'), moonshotai: require('../../assets/model-logos/moonshot.png'), zai: require('../../assets/model-logos/zai-actual.png'), alibaba: require('../../assets/model-logos/qwen.png'),
}
const MONOCHROME = ['openai', 'anthropic', 'xai', 'moonshotai']
const secondary = foregroundStyle({ type: 'hierarchical', style: 'secondary' })
const MODES = (['text', 'image', 'video'] as const).map((value) => ({ label: value[0].toUpperCase() + value.slice(1), value }))

function ProviderLogo({ provider, theme, size }: { provider: string; theme: Theme; size: number }) {
  const logo = logos[provider.replace('z-ai', 'zai') as keyof typeof logos]
  return logo
    ? <RNImage source={logo} alt="" resizeMode="contain" style={{ width: size, height: size, tintColor: MONOCHROME.includes(provider) ? theme.foreground : undefined }} />
    : <View style={{ width: size, height: size }} />
}

/**
 * The model menu as a native iOS list: Text / Image / Video on the system
 * segmented control, a search field, Auto, then Favorites and one section per
 * provider (providers by their best model, models by quality, as on web).
 * Rows are the model name with a checkmark on the selected one; touch and hold
 * a row to add it to or remove it from Favorites.
 */
export function ModelPicker({ theme, models, imageModels = [], videoModels = [], selectedId, favoriteIds, onFavorite, onSelect, onAuto, autoSelected = false, mode: initialMode = 'text', isLocked = () => false, fill = false }: { /** Fill the parent's height (inside a sheet) instead of a fixed-height list. */ fill?: boolean; theme: Theme; models: readonly ChatModel[]; imageModels?: readonly ImageModel[]; videoModels?: readonly VideoModel[]; selectedId?: string; favoriteIds: readonly string[]; onFavorite: (id: string) => void; onSelect: (mode: ModelMode, id: string) => void; onAuto: () => void; autoSelected?: boolean; mode?: ModelMode; isLocked?: (model: ModelItem) => boolean }) {
  const [mode, setMode] = useState(initialMode)
  const [query, setQuery] = useState('')
  const dark = theme.preference === 'dark'
  const catalog: readonly ModelItem[] = mode === 'text' ? models : mode === 'image' ? imageModels : videoModels
  const sections = useMemo(() => modelSections(catalog, favoriteIds, query), [catalog, favoriteIds, query])
  const needle = query.trim().toLowerCase()
  const showAuto = mode === 'text' && models.length > 0 && (!needle || 'auto'.includes(needle))

  return <View style={{ gap: 10, ...(fill ? { flex: 1 } : null) }}>
    <NativeSegmented value={mode} onChange={setMode} options={MODES} />
    <View style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, borderRadius: 10, backgroundColor: dark ? 'rgba(118,118,128,0.24)' : 'rgba(118,118,128,0.12)' }}>
      <Image alt="" source="sf:magnifyingglass" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.muted as string} />
      <TextInput accessibilityLabel="Search models" placeholder="Search" placeholderTextColor={theme.muted} value={query} onChangeText={setQuery} autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={{ flex: 1, height: 36, color: theme.foreground, fontSize: 17 }} />
      {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQuery('')}><Image alt="" source="sf:xmark.circle.fill" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.muted as string} /></Pressable> : null}
    </View>
    {/* The list runs edge to edge so its own inset-grouped margins line up with the controls above. */}
    <Host style={fill ? { flex: 1, marginHorizontal: -16 } : { height: 560, marginHorizontal: -16 }} colorScheme={dark ? 'dark' : 'light'}>
      {!sections.length && !showAuto ? (
        <ContentUnavailableView
          title={needle ? 'No Results' : 'No Models'}
          systemImage={needle ? 'magnifyingglass' : 'cpu'}
          description={needle ? 'No models found. Try a different search.' : 'No models available in this mode.'}
        />
      ) : (
        <Form key={mode} modifiers={[tint(theme.foreground as string), scrollContentBackground('hidden'), scrollDismissesKeyboard('immediately')]}>
          {showAuto ? (
            <Section>
              <Button onPress={onAuto}>
                <HStack spacing={12}>
                  <Symbol systemName="sparkles" size={16} modifiers={[frame({ width: 22 }), secondary]} />
                  <Text>Auto</Text>
                  <Spacer />
                  {autoSelected ? <Symbol systemName="checkmark" size={15} modifiers={[font({ weight: 'semibold' })]} /> : null}
                </HStack>
              </Button>
            </Section>
          ) : null}
          {sections.map((section, index) => (
            <Section
              key={section.id}
              header={
                <HStack spacing={6}>
                  {section.provider ? <RNHostView matchContents><ProviderLogo provider={section.provider} theme={theme} size={13} /></RNHostView> : <Symbol systemName="star.fill" size={11} />}
                  <Text>{section.label}</Text>
                </HStack>
              }
              footer={index === sections.length - 1 && !favoriteIds.length && !needle ? <Text>Touch and hold a model to add it to Favorites.</Text> : undefined}
            >
              {section.models.map((model) => {
                const selected = selectedId === model.id && (mode !== 'text' || !autoSelected)
                const favorite = favoriteIds.includes(model.id)
                return (
                  <ContextMenu key={model.id}>
                    <ContextMenu.Items>
                      <Button label={favorite ? 'Remove from Favorites' : 'Add to Favorites'} systemImage={favorite ? 'star.slash' : 'star'} onPress={() => onFavorite(model.id)} />
                    </ContextMenu.Items>
                    <ContextMenu.Trigger>
                      <Button onPress={() => onSelect(mode, model.id)}>
                        <HStack spacing={12}>
                          {section.provider ? null : <RNHostView matchContents><ProviderLogo provider={model.provider} theme={theme} size={18} /></RNHostView>}
                          <Text>{model.name}</Text>
                          <Spacer />
                          {isLocked(model) ? <Symbol systemName="lock.fill" size={13} modifiers={[secondary]} /> : null}
                          {selected ? <Symbol systemName="checkmark" size={15} modifiers={[font({ weight: 'semibold' })]} /> : null}
                        </HStack>
                      </Button>
                    </ContextMenu.Trigger>
                  </ContextMenu>
                )
              })}
            </Section>
          ))}
        </Form>
      )}
    </Host>
  </View>
}
