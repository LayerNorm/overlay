import React, { useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useRouter } from 'expo-router'
import { runBulkWith } from '../../../../src/shared/archive/archived-actions'
import { ARCHIVED_CATEGORIES, ARCHIVED_CATEGORY_LABELS, ARCHIVED_KIND_LABELS, filterArchivedItems, summarizeBulk, type ArchivedCategoryFilter, type ArchivedItem, type ArchivedItemKind } from '../../../../src/shared/archive/archived-items'
import { useArchived } from '../../hooks/useArchived'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { AgentAvatar } from '../shell/AgentAvatar'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { Chips } from '../ui/Chips'
import { Hint } from '../ui/Grouped'
import { SelectBar } from '../ui/SelectBar'
import { SkeletonRows } from '../ui/Skeleton'

const SYMBOLS: Record<ArchivedItemKind, string> = {
  chat: 'bubble.left', file: 'doc', folder: 'folder', note: 'doc.text', agent: 'person.crop.circle', 'agent-thread': 'text.bubble',
  skill: 'sparkles', app: 'macwindow', 'mcp-server': 'powerplug', automation: 'clock', 'work-item': 'checkmark.circle',
}

function when(item: ArchivedItem): string {
  const kind = item.kind === 'agent-thread' && item.detail ? item.detail : item.kind === 'chat' && item.detail ? item.detail : ARCHIVED_KIND_LABELS[item.kind]
  return item.archivedAt ? `${kind} · ${new Date(item.archivedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : kind
}

/** Everything put away, in one place: bring it back, or choose several to bring back or delete for good. */
export function ArchivedScreen(): React.ReactElement {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const { items, agents, missing, restore, remove } = useArchived()
  const [kind, setKind] = useState<ArchivedCategoryFilter>('all')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [bulk, setBulk] = useState<'restore' | 'delete' | null>(null)

  const all = items ?? []
  const kinds = ARCHIVED_CATEGORIES.filter(value => value === 'all' || value === kind || all.some(item => item.category === value))
  const rows = filterArchivedItems(all, kind, query)
  // Something restored on another device leaves the choice with it.
  const picked = all.filter(item => chosen?.has(item.key))

  const bringBack = async (item: ArchivedItem) => {
    setBusy(current => new Set(current).add(item.key))
    try {
      await restore(item)
      hapticNotify()
    } catch (reason) {
      Alert.alert('Could not bring it back', errorText(reason, 'You may not have access to it, or the connection dropped.'))
    } finally {
      setBusy(current => new Set([...current].filter(key => key !== item.key)))
    }
  }
  const runAll = async (mode: 'restore' | 'delete') => {
    setBulk(mode)
    const outcome = await runBulkWith(picked, mode, mode === 'restore' ? restore : remove)
    setBulk(null)
    setChosen(outcome.failed.length ? new Set(outcome.failed.map(({ key }) => key)) : null)
    if (outcome.failed.length) Alert.alert(mode === 'restore' ? 'Not everything came back' : 'Not everything was deleted', summarizeBulk(mode === 'restore' ? 'restored' : 'deleted', outcome))
    else hapticNotify()
  }
  const askDelete = () => {
    const agents = picked.some(item => item.kind === 'agent')
    Alert.alert(picked.length === 1 ? `Delete “${picked[0].name}” for good?` : `Delete ${picked.length} things for good?`, `${agents ? 'An agent’s threads go with it. ' : ''}You can’t undo this.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void runAll('delete') },
    ])
  }
  const toggle = (item: ArchivedItem) => {
    hapticSelect()
    setChosen(current => {
      const next = new Set(current)
      if (!next.delete(item.key)) next.add(item.key)
      return next
    })
  }
  const open = (item: ArchivedItem) => {
    if (item.kind !== 'chat') return
    const type = item.conversationType === 'channel' || item.conversationType === 'dm' ? item.conversationType : 'chat'
    router.push(`/${type}/${item.id}` as never)
  }

  return (
    <>
      {/* The search field sits at the bottom, where the buttons for the chosen things go. */}
      <Stack.Screen options={{ headerSearchBarOptions: all.length && !chosen ? { placeholder: 'Search archived', hideWhenScrolling: true, onChangeText: event => setQuery(event.nativeEvent.text), onCancelButtonPress: () => setQuery('') } : undefined }} />
      {all.length ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel={chosen ? 'Stop choosing' : 'Choose several'} disabled={bulk !== null} onPress={() => { setQuery(''); setChosen(chosen ? null : new Set()) }}>{chosen ? 'Done' : 'Select'}</Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {items && !all.length ? (
        <CreatureEmpty title={missing ? 'Can’t show everything' : 'Nothing archived'} detail={missing ? 'Check your connection and open this page again.' : 'Things you archive show up here. You can bring them back any time.'} shape="cloud" color="#2563eb" />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={item => item.key}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, backgroundColor: theme.background }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: chosen ? 140 : 60 }}
          ListHeaderComponent={kinds.length > 2 ? <View style={{ paddingBottom: 10 }}><Chips options={kinds.map(value => ({ value, label: ARCHIVED_CATEGORY_LABELS[value] }))} value={kind} onChange={setKind} /></View> : null}
          ListEmptyComponent={items ? <View style={{ paddingTop: 40 }}><Hint>{query.trim() ? 'No matches.' : 'Nothing here.'}</Hint></View> : <SkeletonRows rows={8} />}
          ListFooterComponent={rows.length && missing ? <Hint>Some things could not load. Check your connection and open this page again.</Hint> : null}
          renderItem={({ item }) => {
            const selected = Boolean(chosen?.has(item.key))
            const agent = item.kind === 'agent' && !chosen ? agents.find(({ id }) => id === item.id) : undefined
            const press = chosen ? () => toggle(item) : item.kind === 'chat' ? () => open(item) : undefined
            return (
              <View style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Pressable
                  accessible
                  accessibilityRole={chosen ? 'checkbox' : press ? 'button' : 'text'}
                  accessibilityLabel={`${item.name}, ${when(item)}`}
                  accessibilityState={chosen ? { checked: selected } : undefined}
                  disabled={bulk !== null || !press}
                  onPress={press}
                  style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 4, opacity: pressed ? 0.6 : 1 })}
                >
                  {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground as string} size={24} /> : <Image alt="" source={`sf:${chosen ? selected ? 'checkmark.circle.fill' : 'circle' : SYMBOLS[item.kind]}`} style={{ width: 23, height: 23 }} contentFit="contain" tintColor={(selected ? theme.foreground : theme.muted) as string} />}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{item.name}</T>
                    <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{when(item)}</T>
                  </View>
                </Pressable>
                {chosen ? null : (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Restore ${item.name}`} disabled={busy.has(item.key)} hitSlop={6} onPress={() => void bringBack(item)}
                    style={({ pressed }) => ({ minWidth: 82, height: 36, borderRadius: 18, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle, opacity: pressed ? 0.6 : 1 })}>
                    {busy.has(item.key) ? <ActivityIndicator size="small" color={theme.muted as string} /> : <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>Restore</T>}
                  </Pressable>
                )}
              </View>
            )
          }}
        />
      )}
      {chosen ? (
        <SelectBar>
          <PillButton label={picked.length ? `Restore ${picked.length}` : 'Restore'} disabled={!picked.length || bulk !== null} busy={bulk === 'restore'} onPress={() => void runAll('restore')} />
          <PillButton label={picked.length ? `Delete ${picked.length}` : 'Delete'} variant="secondary" disabled={!picked.length || bulk !== null} busy={bulk === 'delete'} onPress={askDelete} />
        </SelectBar>
      ) : null}
    </>
  )
}
