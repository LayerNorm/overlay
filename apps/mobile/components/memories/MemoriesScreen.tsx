import React, { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { usePaginatedQuery } from 'convex/react'
import type { MemoryTopic } from '../../../../src/shared/knowledge/memory-import'
import { groupMemoriesByDay, isSmallImport, MEMORY_TOPIC_IDS, MEMORY_TOPIC_LABELS, memorySource, smallImportMessage } from '../../../../src/shared/knowledge/memory-list'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { askToShare, forgetMemories } from '../../lib/memoryActions'
import { api } from '../../services/convexClient'
import { dismissImport, undoImport, type MemoryImport, type MemoryItem } from '../../services/memoryService'
import { useOpenPlans } from '../billing/AppStorePlans'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { showToast } from '../motion/Toast'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Chips } from '../ui/Chips'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { SelectBar } from '../ui/SelectBar'
import { PageLoading } from '../ui/SettingsPage'
import { SkeletonRows } from '../ui/Skeleton'
import { MemoryImportCard } from './MemoryImportCard'

const PAGE = 40
/** Everyone's shared memories and the person's own; only their own; or one member's or agent's. */
type Owner = 'all' | 'mine' | (string & {})
const ownerArgs = (owner: Owner) => owner === 'mine' ? { mine: true } : owner === 'all' ? {} : { ownerPrincipalId: owner }
const problem = (title: string) => (reason: unknown) => Alert.alert(title, errorText(reason, 'Check your connection and try again.'))

/** What was just written on the add page. Its result is said here when it is ready. */
const waitingFor = new Set<string>()
export const announceImport = (requestId: string) => void waitingFor.add(requestId)

/** The words the person typed, once they pause. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250)
    return () => clearTimeout(timer)
  }, [value])
  return settled
}

/** Settings → Memories. With an `agent`, only what that agent remembers. */
export function MemoriesScreen({ agent }: { agent?: { principalId: string; name: string; avatarShape?: string; avatarColor?: string } }) {
  const workspaceId = useLiveWorkspaceId()
  const { mode } = useMode()
  return workspaceId ? <Memories key={`${workspaceId}:${mode}`} workspaceId={workspaceId} inWorkspace={mode === 'workspace'} agent={agent} /> : <PageLoading />
}

function Memories({ workspaceId, inWorkspace, agent }: { workspaceId: string; inWorkspace: boolean; agent?: React.ComponentProps<typeof MemoriesScreen>['agent'] }) {
  const { theme } = useTheme()
  const router = useRouter()
  const openPlans = useOpenPlans()
  const params = useLocalSearchParams<{ owner?: string }>()
  const { activeWorkspace } = useWorkspace()
  const workspaceName = activeWorkspace?.name ?? 'the workspace'
  const base: Owner = agent?.principalId ?? (inWorkspace ? 'all' : 'mine')
  const [owner, setOwner] = useState<Owner>(agent ? base : params.owner?.trim() || base)
  const [topic, setTopic] = useState<MemoryTopic | 'all'>('all')
  const [words, setWords] = useState('')
  const [viewing, setViewing] = useState<MemoryImport['importId'] | null>(null)
  const [chosen, setChosen] = useState<ReadonlyMap<string, MemoryItem> | null>(null)
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  const search = useSettled(words.trim())
  const counts = useLiveResource(api.knowledge.memoryBrowse.counts, { workspaceId, ...ownerArgs(owner) })
  const imports = useLiveResource(api.knowledge.memoryImports.recent, agent ? null : { workspaceId }).data
  const { results, status, loadMore } = usePaginatedQuery(api.knowledge.memoryBrowse.page, {
    workspaceId, ...ownerArgs(owner), ...(topic === 'all' ? {} : { topic }), ...(search ? { search } : {}), ...(viewing ? { importId: viewing } : {}),
  }, { initialNumItems: PAGE })
  // Filters can leave the first pages empty while later ones have matches.
  useEffect(() => { if (status === 'CanLoadMore' && !results.length) loadMore(PAGE) }, [loadMore, results.length, status])
  useEffect(() => {
    for (const row of imports ?? []) {
      if ((row.state !== 'done' && row.state !== 'full') || !waitingFor.delete(row.requestId) || !isSmallImport(row)) continue
      showToast({ text: smallImportMessage(row), ...(row.added ? { undo: () => void undoImport(row.importId).catch(problem('Not undone')) } : {}) })
    }
  }, [imports])
  const sections = useMemo(() => groupMemoriesByDay(results, now, Boolean(search)).map(group => ({ title: group.title, data: group.rows })), [now, results, search])

  const cards = (imports ?? []).filter(row => row.state !== 'receiving' && !isSmallImport(row))
  const total = counts.data?.all ?? 0
  const nothing = counts.data && !total && !cards.length && owner === base
  const picked = [...(chosen?.values() ?? [])]
  const shareable = picked.filter(item => item.mine && item.isPrivate)
  const add = (from?: string) => router.push({ pathname: '/memory-add', params: from ? { from } : {} })
  const press = (item: MemoryItem) => {
    if (!chosen) { router.push({ pathname: '/memory/[id]', params: { id: item.memoryId } }); return }
    hapticSelect()
    const next = new Map(chosen)
    if (!next.delete(item.memoryId)) next.set(item.memoryId, item)
    setChosen(next)
  }
  const forget = async () => {
    setBusy(true)
    if (await forgetMemories(workspaceId, picked)) setChosen(null)
    setBusy(false)
  }

  const title = agent ? `What ${agent.name} remembers` : 'Memories'
  const tools = agent ? null : (
    <Stack.Toolbar placement="right">
      {chosen ? <Stack.Toolbar.Button disabled={busy} onPress={() => setChosen(null)}>Done</Stack.Toolbar.Button> : (
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Memory options">
          <Stack.Toolbar.MenuAction icon="plus" onPress={() => add()}>Add a memory</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="square.and.arrow.down" onPress={() => add('chatgpt')}>Bring in from another AI</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="checkmark.circle" disabled={!total} onPress={() => { setWords(''); setChosen(new Map()) }}>Select</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      )}
    </Stack.Toolbar>
  )
  if (counts.error || counts.data === null) {
    return <><Stack.Screen options={{ title }} /><CreatureEmpty title="Can’t show memories" detail={counts.error ? 'Check your connection and try again.' : 'You don’t have access to memories here.'} shape="cloud" color="#2563eb" action={counts.error ? 'Try again' : undefined} onAction={counts.retry} /></>
  }
  if (nothing && agent) {
    return <><Stack.Screen options={{ title }} /><CreatureEmpty title="Nothing yet" detail={`What ${agent.name} learns while it works shows up here.`} shape={agent.avatarShape} color={agent.avatarColor} /></>
  }
  return (
    <>
      <Stack.Screen options={{ title, headerSearchBarOptions: nothing || agent || chosen ? undefined : { placeholder: 'Search memories', hideWhenScrolling: false, onChangeText: event => setWords(event.nativeEvent.text), onCancelButtonPress: () => setWords('') } }} />
      {tools}
      <SectionList
        sections={sections}
        keyExtractor={item => item.memoryId}
        stickySectionHeadersEnabled={false}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: chosen ? 140 : 60 }}
        onEndReachedThreshold={0.6}
        onEndReached={() => { if (status === 'CanLoadMore') loadMore(PAGE) }}
        ListHeaderComponent={(
          <View style={{ gap: 14 }}>
            {cards.map(row => (
              <MemoryImportCard key={row.importId} row={row} viewing={viewing === row.importId} onUpgrade={() => openPlans(workspaceId, activeWorkspace?.name)}
                onView={() => setViewing(viewing === row.importId ? null : row.importId)}
                onUndo={() => { setViewing(null); void undoImport(row.importId).catch(problem('Not undone')) }}
                onDismiss={() => { setViewing(null); void dismissImport(row.importId).catch(problem('Still there')) }} />
            ))}
            {nothing ? null : (
              <Chips value={topic} onChange={next => { setTopic(next); setChosen(current => current && new Map()) }} options={(['all', ...MEMORY_TOPIC_IDS] as const).map(id => ({
                value: id, label: id === 'all' ? 'All' : MEMORY_TOPIC_LABELS[id].label, count: counts.data?.[id],
              }))} />
            )}
            {!agent && (inWorkspace || owner !== base) ? <OwnerRow workspaceId={workspaceId} owner={owner} base={base} onChoose={next => { setOwner(next); setChosen(current => current && new Map()) }} /> : null}
          </View>
        )}
        ListEmptyComponent={
          nothing ? <FirstMemories onAdd={add} />
            : status !== 'Exhausted' ? <View style={{ paddingTop: 20 }}><SkeletonRows rows={6} /></View>
              : <View style={{ paddingTop: 40 }}><Hint>{search ? `Nothing matches “${search}”.` : 'Nothing here yet.'}</Hint></View>
        }
        ListFooterComponent={status === 'LoadingMore' && results.length ? <ActivityIndicator style={{ paddingTop: 20 }} color={theme.muted as string} /> : null}
        renderSectionHeader={({ section }) => section.title
          ? <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 8 }}>{section.title}</T>
          : <View style={{ height: 16 }} />}
        renderItem={({ item, index, section }) => (
          <Row item={item} first={index === 0} last={index === section.data.length - 1} selected={chosen ? chosen.has(item.memoryId) : null} workspaceName={inWorkspace ? workspaceName : null} onPress={() => press(item)} />
        )}
      />
      {chosen ? (
        <SelectBar>
          {inWorkspace ? <PillButton label={shareable.length ? `Share ${shareable.length}` : 'Share'} disabled={!shareable.length || busy} onPress={() => askToShare(workspaceId, workspaceName, shareable, () => setChosen(null))} /> : null}
          <PillButton label={picked.length ? `Delete ${picked.length}` : 'Delete'} variant="secondary" disabled={!picked.length || busy} busy={busy} onPress={() => void forget()} />
        </SelectBar>
      ) : null}
    </>
  )
}

/** One memory in its day's card: the words, where they came from, and who can see them. */
function Row({ item, first, last, selected, workspaceName, onPress }: { item: MemoryItem; first: boolean; last: boolean; /** Null outside of choosing. */ selected: boolean | null; /** Null where nothing is shared. */ workspaceName: string | null; onPress: () => void }) {
  const { theme } = useTheme()
  const seen = !item.mine ? `Saved by ${item.ownerName}` : !workspaceName ? null : item.isPrivate ? 'Only you' : `Everyone in ${workspaceName}`
  const detail = [memorySource(item), seen].filter(Boolean).join(' · ')
  return (
    <Pressable
      accessible
      accessibilityRole={selected === null ? 'button' : 'checkbox'}
      accessibilityState={selected === null ? undefined : { checked: selected }}
      accessibilityLabel={[item.content, detail].filter(Boolean).join('. ')}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, borderCurve: 'continuous', overflow: 'hidden',
        borderTopLeftRadius: first ? 20 : 0, borderTopRightRadius: first ? 20 : 0, borderBottomLeftRadius: last ? 20 : 0, borderBottomRightRadius: last ? 20 : 0,
        backgroundColor: pressed ? theme.border : theme.surfaceSubtle,
      })}
    >
      {first ? null : <View style={{ position: 'absolute', top: 0, right: 0, left: 16, height: StyleSheet.hairlineWidth, backgroundColor: theme.border }} />}
      {selected === null ? null : <Image alt="" source={`sf:${selected ? 'checkmark.circle.fill' : 'circle'}`} style={{ width: 23, height: 23 }} contentFit="contain" tintColor={(selected ? theme.foreground : theme.muted) as string} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T numberOfLines={4} style={{ color: theme.foreground, fontSize: 16, lineHeight: 22 }}>{item.content}</T>
        {detail ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 20 }}>{detail}</T> : null}
      </View>
    </Pressable>
  )
}

/** Whose memories the list shows, and the sheet that changes it. */
function OwnerRow({ workspaceId, owner, base, onChoose }: { workspaceId: string; owner: Owner; base: Owner; onChoose: (owner: Owner) => void }) {
  const { theme, isDark } = useTheme()
  const [open, setOpen] = useState(false)
  const people = useLiveResource(api.collaboration.management.view, { workspaceId, view: 'people' }).data
  const { agents } = useAgentDirectory(workspaceId)
  const me = people?.currentPrincipalId
  const agentIds = new Set((agents ?? []).map(agent => agent.principalId))
  const everyone: { id: Owner; name: string; symbol?: string; picture?: React.ReactNode }[] = [
    ...(base === 'all' ? [{ id: 'all', name: 'Everyone’s', symbol: 'person.2' }] : []),
    { id: 'mine', name: 'Yours', symbol: 'person' },
  ]
  const others = (people?.items ?? []).flatMap(item => item.kind === 'member' && item.status === 'active' && item.principalId && item.principalId !== me && !agentIds.has(item.principalId)
    ? [{ id: item.principalId as Owner, name: item.name, symbol: 'person' }] : [])
  const helpers = (agents ?? []).map(agent => ({ id: agent.principalId as Owner, name: agent.name, picture: <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground as string} size={24} /> }))
  const chosen = owner === me ? 'mine' : owner
  const current = [...everyone, ...others, ...helpers].find(option => option.id === chosen)
  const rows = (options: typeof everyone) => options.map(option => (
    <GroupRow key={option.id} symbol={option.symbol} picture={option.picture} title={option.name} chosen={option.id === chosen} chevron={false} onPress={() => { setOpen(false); onChoose(option.id) }} />
  ))
  return (
    <>
      <Group><GroupRow symbol="person.2" title="Whose" value={current?.name ?? ''} onPress={() => setOpen(true)} /></Group>
      <ChoiceSheet visible={open} title="Whose memories" onClose={() => setOpen(false)}>
        <Group>{rows(everyone)}</Group>
        {others.length ? <Group label="People">{rows(others)}</Group> : null}
        {helpers.length ? <Group label="Agents">{rows(helpers)}</Group> : null}
      </ChoiceSheet>
    </>
  )
}

/** What an empty page offers. */
function FirstMemories({ onAdd }: { onAdd: (from?: string) => void }) {
  return (
    <View style={{ paddingTop: 12, gap: 22 }}>
      <CreatureEmpty title="Nothing to remember yet" detail="Overlay saves useful things as you chat. You can also start with what another AI already knows." shape="cloud" color="#2563eb" />
      <Group>
        <GroupRow symbol="square.and.arrow.down" title="Bring in from another AI" onPress={() => onAdd('chatgpt')} />
        <GroupRow symbol="plus" title="Add a memory" onPress={() => onAdd()} />
      </Group>
    </View>
  )
}
