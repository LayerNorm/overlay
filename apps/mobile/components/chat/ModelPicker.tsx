import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { Image } from 'expo-image'
import type { ChatModel, ImageModel, VideoModel } from '@overlay/app-core'
import { DEFAULT_CURATED_CHAT_MODEL_IDS } from '../../../../packages/overlay-llm-gateway/src/model-sorting'
import { canonicalLogoProvider, PROVIDER_MARKS } from '../../../../packages/overlay-ui/src/components/ui/provider-marks'
import type { Theme } from '../../constants/theme'
import { providerLabel, sortChatModels, type ModelItem } from '../../lib/chatModels'
import { modelFacts, modelLine } from '../../lib/modelDetails'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { T } from '../shell/primitives'

export type ModelMode = 'text' | 'image' | 'video'
const MODES = (['text', 'image', 'video'] as const).map((value) => ({ label: value[0].toUpperCase() + value.slice(1), value }))

/** The same one-color provider marks as web's `ProviderLogo`, in the text color; an initial when there is no mark. */
export function ProviderLogo({ provider, theme, size }: { provider: string; theme: Theme; size: number }) {
  const mark = PROVIDER_MARKS[canonicalLogoProvider(provider)]
  if (!mark) {
    return <View style={{ width: size, height: size, borderRadius: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceMuted }}>
      <T style={{ fontSize: Math.round(size * 0.62), fontWeight: '600', color: theme.foreground }}>{providerLabel(provider).charAt(0).toUpperCase()}</T>
    </View>
  }
  return <Svg width={size} height={size} viewBox={mark.viewBox ?? '0 0 24 24'}>
    {mark.paths.map((path, index) => <Path key={index} d={path.d} opacity={path.opacity} fill={theme.foreground as string} fillRule={mark.fillRule ?? 'evenodd'} />)}
  </Svg>
}

function Symbol({ name, size, color }: { name: string; size: number; color: string }) {
  return <Image alt="" source={`sf:${name}`} style={{ width: size, height: size }} contentFit="contain" tintColor={color} />
}

type Section = { id: string; label: string; provider?: string; scopeLabel?: string; subscription?: boolean; models: ModelItem[] }

/**
 * The same groups as web's `groupModelsByProvider`: Recommended, Favorites, one per connected subscription, then one per
 * provider by its best model. A subscription's models stay out of the provider's group, so it is clear which plan pays.
 */
export function pickerSections(models: readonly ModelItem[], favoriteIds: readonly string[], recommendedIds: readonly string[]): Section[] {
  const ordered = sortChatModels(models)
  const recommended = new Set(recommendedIds)
  const favorites = new Set(favoriteIds)
  const sections: Section[] = [
    { id: 'recommended', label: 'Recommended', models: ordered.filter(model => recommended.has(model.id)) },
    { id: 'favorites', label: 'Favorites', models: ordered.filter(model => favorites.has(model.id)) },
  ]
  for (const model of models) {
    if (!model.subscription) continue
    const id = `subscription:${model.subscription.connectionId}`
    const existing = sections.find(section => section.id === id)
    if (existing) existing.models.push(model)
    else sections.push({ id, label: `${model.connectionName ?? providerLabel(model.provider)} subscription`, provider: model.provider, scopeLabel: model.subscription.scopeLabel, subscription: true, models: [model] })
  }
  for (const model of ordered) {
    if (model.subscription) continue
    const id = `provider:${model.provider}`
    const existing = sections.find(section => section.id === id)
    if (existing) existing.models.push(model)
    else sections.push({ id, label: providerLabel(model.provider), provider: model.provider, models: [model] })
  }
  return sections
}

/**
 * The model menu, laid out like web's `ModelSelector`: Text / Image / Video,
 * a search field, then a rail (Recommended, Favorites, one logo per provider)
 * beside the chosen group's models. Plain React Native rows, so it opens at once.
 */
export function ModelPicker({ theme, models, imageModels = [], videoModels = [], selectedId, favoriteIds, onFavorite, onSelect, onAuto, autoSelected = false, mode: initialMode = 'text', isLocked = () => false, fill = false, textOnly = false }: { /** Only models that write, with no Text / Image / Video switch. */ textOnly?: boolean; /** Fill the parent's height (inside a sheet) instead of a fixed-height list. */ fill?: boolean; theme: Theme; models: readonly ChatModel[]; imageModels?: readonly ImageModel[]; videoModels?: readonly VideoModel[]; selectedId?: string; favoriteIds: readonly string[]; onFavorite: (id: string) => void; onSelect: (mode: ModelMode, id: string) => void; onAuto: () => void; autoSelected?: boolean; mode?: ModelMode; isLocked?: (model: ModelItem) => boolean }) {
  const [mode, setMode] = useState(initialMode)
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [about, setAbout] = useState<ModelItem | null>(null)
  const catalog: readonly ModelItem[] = mode === 'text' ? models : mode === 'image' ? imageModels : videoModels
  const recommendedIds = useMemo(() => mode === 'text' ? DEFAULT_CURATED_CHAT_MODEL_IDS as readonly string[] : catalog.map(model => model.id), [catalog, mode])
  const sections = useMemo(() => pickerSections(catalog, favoriteIds, recommendedIds), [catalog, favoriteIds, recommendedIds])
  const selectedGroup = sections.find(section => section.provider && section.models.some(model => model.id === selectedId))
  const current = sections.find(section => section.id === chosen)
    ?? (sections[0].models.length ? sections[0] : selectedGroup ?? sections.find(section => section.models.length) ?? sections[0])
  const needle = query.trim().toLowerCase()
  const searching = needle.length > 0
  const rows = searching
    ? sortChatModels(catalog).filter(model => [model.name, model.id, providerLabel(model.provider), model.sourceLabel ?? '', model.connectionName ?? ''].some(value => value.toLowerCase().includes(needle)))
    : current.models
  const showAuto = mode === 'text' && models.length > 0 && (searching ? 'auto'.includes(needle) : current.id === 'recommended' || current.id === sections[0].id && !sections[0].models.length)
  const rail = sections.filter(section => section.models.length || section.id === 'favorites')
  const chooseMode = (next: ModelMode) => { setMode(next); setChosen(null); setQuery('') }

  const row = (key: string, label: string, leading: React.ReactNode, selected: boolean, onPress: () => void, trailing?: React.ReactNode, detail?: string) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 12, paddingRight: 4, borderRadius: 12, borderCurve: 'continuous', backgroundColor: pressed ? theme.surfaceMuted : selected ? theme.surfaceSubtle : 'transparent' })}
    >
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T numberOfLines={1} style={{ fontSize: 16, color: theme.foreground, fontWeight: selected ? '600' : '400' }}>{label}</T>
        {detail ? <T numberOfLines={1} style={{ fontSize: 12, color: theme.muted }}>{detail}</T> : null}
      </View>
      {trailing}
    </Pressable>
  )

  return <View style={{ gap: 10, ...(fill ? { flex: 1 } : { height: 600 }) }}>
    {textOnly ? null : <NativeSegmented value={mode} onChange={chooseMode} options={MODES} />}
    <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 12, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      <Symbol name="magnifyingglass" size={15} color={theme.muted as string} />
      {/* overlay:raw-control — the search field sits inside a filled pill, like web's model search. */}
      <TextInput accessibilityLabel="Search models" placeholder="Search models" placeholderTextColor={theme.muted} value={query} onChangeText={setQuery} autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={{ flex: 1, height: 40, color: theme.foreground, fontSize: 16, fontFamily: 'Geist' }} />
      {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQuery('')}><Symbol name="xmark.circle.fill" size={16} color={theme.muted as string} /></Pressable> : null}
    </View>
    <View style={{ flex: 1, flexDirection: 'row', gap: 6, minHeight: 0 }}>
      <ScrollView style={{ width: 44, flexGrow: 0 }} contentContainerStyle={{ gap: 4, paddingVertical: 2 }} showsVerticalScrollIndicator={false} accessibilityLabel="Model groups">
        {rail.map(section => {
          const active = !searching && section.id === current.id
          return (
            <Pressable
              key={section.id}
              accessibilityRole="button"
              accessibilityLabel={section.scopeLabel ? `${section.label}, ${section.scopeLabel}` : section.label}
              accessibilityState={{ selected: active }}
              onPress={() => { setQuery(''); setChosen(section.id) }}
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: active ? theme.surfaceMuted : pressed ? theme.surfaceSubtle : 'transparent' })}
            >
              {section.provider
                ? <View>
                  <ProviderLogo provider={section.provider} theme={theme} size={20} />
                  {section.subscription ? <View style={{ position: 'absolute', right: -7, bottom: -5, width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background }}><Symbol name="powerplug.fill" size={10} color={theme.foreground as string} /></View> : null}
                </View>
                : <Symbol name={section.id === 'recommended' ? 'square.grid.2x2' : 'star.fill'} size={section.id === 'recommended' ? 18 : 16} color={(active ? theme.foreground : theme.muted) as string} />}
            </Pressable>
          )
        })}
      </ScrollView>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <T style={{ fontSize: 13, color: theme.muted, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 6 }}>{searching ? 'Results' : current.scopeLabel ? `${current.label} · ${current.scopeLabel}` : current.label}</T>
        {showAuto ? row('auto', 'Auto', <Symbol name="sparkles" size={18} color={theme.foreground as string} />, autoSelected, onAuto, autoSelected ? <View style={{ width: 24, alignItems: 'center' }}><Symbol name="checkmark" size={15} color={theme.foreground as string} /></View> : null) : null}
        {rows.map(model => {
          const selected = selectedId === model.id && (mode !== 'text' || !autoSelected)
          const favorite = favoriteIds.includes(model.id)
          const locked = !selected && isLocked(model)
          return row(`${current.id}:${model.id}`, model.name, <ProviderLogo provider={model.provider} theme={theme} size={20} />, selected, () => onSelect(mode, model.id), <>
            {mode === 'text' ? <Pressable accessibilityRole="button" accessibilityLabel={`About ${model.name}`} hitSlop={{ top: 6, bottom: 6, left: 6 }} onPress={() => setAbout(model)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
              <Symbol name="info.circle" size={16} color={theme.mutedLight as string} />
            </Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={favorite ? `Remove ${model.name} from favorites` : `Add ${model.name} to favorites`} hitSlop={6} onPress={() => onFavorite(model.id)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
              <Symbol name={favorite ? 'star.fill' : 'star'} size={15} color={(favorite ? theme.foreground : theme.mutedLight) as string} />
            </Pressable>
            <View style={{ width: 24, alignItems: 'center' }}>
              {selected ? <Symbol name="checkmark" size={15} color={theme.foreground as string} /> : locked ? <Symbol name="lock.fill" size={13} color={theme.muted as string} /> : null}
            </View>
          </>, mode === 'text' ? (!searching && current.subscription ? undefined : modelLine(model)) : model.connectionName)
        })}
        {!rows.length && !showAuto ? (
          <T style={{ fontSize: 15, color: theme.muted, paddingHorizontal: 12, paddingVertical: 16 }}>
            {searching ? 'No models match.' : current.id === 'favorites' ? 'Tap the star on a model to keep it here.' : 'No models available in this mode.'}
          </T>
        ) : null}
      </ScrollView>
    </View>
    <ChoiceSheet visible={about !== null} title={about?.name ?? ''} hint={about?.description} onClose={() => setAbout(null)}>
      <Group inset={16}>
        {about ? [{ label: 'Made by', value: providerLabel(about.provider) }, ...modelFacts(about)].map((fact) => <GroupRow key={fact.label} title={fact.label} value={fact.value} />) : null}
      </Group>
    </ChoiceSheet>
  </View>
}
