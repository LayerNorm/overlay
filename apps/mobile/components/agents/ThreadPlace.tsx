import React, { useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import type { ThreadPlace } from '../../hooks/useThreadPlace'
import { useNow } from '../../hooks/useNow'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { computerStateLabel, folderChoices, placeChoices, placeLabel, type FolderChoice } from '../../lib/threadPlace'
import { useOpenPlans } from '../billing/AppStorePlans'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { GlassSurface } from '../ui/GlassSurface'
import { Group, GroupRow } from '../ui/Grouped'

/** Above the message box: where the agent works, "Cloud · Website". Both can change between replies. */
export function ThreadPlaceChip({ place, agentName, workspaceId, busy }: {
  place: ThreadPlace
  agentName: string
  workspaceId: string
  /** A reply is running, so nothing can change until it ends. */
  busy: boolean
}) {
  const { theme } = useTheme()
  const [open, setOpen] = useState<'place' | 'folder' | null>(null)
  if (!place.ready || !place.work || !place.options) return null
  const { computer, folder } = placeLabel(place.work, place.computerName)
  const cloud = place.work.computer?.kind !== 'mac'
  return (
    <View style={{ paddingHorizontal: 14, paddingBottom: 6, flexDirection: 'row' }}>
      <GlassSurface interactive={!busy} style={{ maxWidth: '100%', borderRadius: 17, borderCurve: 'continuous', overflow: 'hidden', opacity: busy ? 0.55 : 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Where ${agentName} works: ${computer}${folder ? `, ${folder}` : ''}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={6}
          onPress={() => { hapticSelect(); setOpen('place') }}
          style={{ height: 34, paddingLeft: 12, paddingRight: 11, flexDirection: 'row', alignItems: 'center', gap: 7 }}
        >
          <Image alt="" source={`sf:${cloud ? 'cloud' : 'laptopcomputer'}`} style={{ width: 17, height: 15 }} contentFit="contain" tintColor={theme.muted as string} />
          <T numberOfLines={1} style={{ flexShrink: 1, color: theme.muted, fontSize: 13.5 }}>
            <T style={{ color: theme.foreground, fontSize: 13.5, fontFamily: 'GeistMedium' }}>{computer}</T>
            {folder ? ` · ${folder}` : ''}
          </T>
          <Image alt="" source="sf:chevron.down" style={{ width: 10, height: 8 }} contentFit="contain" tintColor={theme.mutedLight as string} />
        </Pressable>
      </GlassSurface>
      <PlaceSheet open={open} setOpen={setOpen} place={place} agentName={agentName} workspaceId={workspaceId} />
    </View>
  )
}

function PlaceSheet({ open, setOpen, place, agentName, workspaceId }: {
  open: 'place' | 'folder' | null
  setOpen: (next: 'place' | 'folder' | null) => void
  place: ThreadPlace
  agentName: string
  workspaceId: string
}) {
  const { theme } = useTheme()
  const router = useRouter()
  const openPlans = useOpenPlans()
  const now = useNow()
  const [find, setFind] = useState('')
  const work = place.work!
  const options = place.options!
  const close = () => { setOpen(null); setFind('') }
  // A page opens once the sheet has started to leave, so the two never fight.
  const leave = (run: () => void) => { close(); setTimeout(run, 280) }
  const pick = (run: () => void) => { hapticSelect(); run(); close() }
  const plans = () => leave(() => openPlans(workspaceId))
  const cloud = work.computer?.kind !== 'mac'
  const folder = placeLabel(work, null).folder

  if (open === 'folder') {
    const choices = folderChoices(work, options, place.repositories ?? [])
    const wanted = find.trim().toLowerCase()
    const rows = (items: FolderChoice[], symbol: string) => items
      .filter((item) => !wanted || `${item.title} ${item.detail ?? ''}`.toLowerCase().includes(wanted))
      .map((item) => (
        <GroupRow key={item.key} symbol={symbol} title={item.title} detail={item.detail} chevron={false} chosen={item.selected}
          onPress={() => pick(() => place.chooseFolder(item.folder))} />
      ))
    const computer = rows(choices.computer, 'folder')
    const files = rows(choices.files, 'folder')
    const github = rows(choices.github, 'arrow.triangle.branch')
    const many = choices.computer.length + choices.files.length + choices.github.length > 7
    return (
      <ChoiceSheet visible title="Folder" hint={`${agentName} works on the files in it.`} onClose={close}>
        {many ? (
          <View style={{ height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: theme.surfaceSubtle }}>
            <Image alt="" source="sf:magnifyingglass" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.muted as string} />
            <TextInput value={find} onChangeText={setFind} placeholder="Find a folder" placeholderTextColor={theme.muted} accessibilityLabel="Find a folder" autoCorrect={false}
              style={{ flex: 1, color: theme.foreground, fontFamily: 'Geist', fontSize: 16 }} />
          </View>
        ) : null}
        {wanted ? null : (
          <Group><GroupRow symbol="nosign" title="No folder" chevron={false} chosen={!folder} onPress={() => pick(() => place.chooseFolder(null))} /></Group>
        )}
        {computer.length ? <Group label={`On ${place.computerName ?? 'that computer'}`}>{computer}</Group> : null}
        {files.length ? <Group label="Files">{files}</Group> : null}
        {github.length ? <Group label="GitHub">{github}</Group> : null}
        {cloud && place.repositories === null ? <T style={{ color: theme.muted, fontSize: 14, paddingHorizontal: 16 }}>Loading your GitHub projects…</T> : null}
        {cloud && !wanted ? (
          <Group>
            <GroupRow symbol="link" title={options.githubConnected ? 'Connect GitHub again' : 'Connect GitHub'} detail={options.githubConnected ? undefined : 'To work on your projects there'} onPress={() => leave(place.connectGitHub)} />
          </Group>
        ) : null}
        {wanted && !computer.length && !files.length && !github.length ? (
          <T style={{ color: theme.muted, fontSize: 15, textAlign: 'center', paddingVertical: 24 }}>No folder with that name.</T>
        ) : null}
      </ChoiceSheet>
    )
  }
  const computers = placeChoices(options.macs, work.computer ?? { kind: 'cloud' }, now)
  return (
    <ChoiceSheet visible={open === 'place'} title="Where it works" onClose={close}>
      <Group label="Runs on">
        <GroupRow symbol="cloud" title="Cloud" chevron={false} detail={place.cloudNeedsPlan ? 'Needs a plan' : 'Keeps working when your computers are off'}
          value={place.cloudNeedsPlan ? 'See plans' : undefined} chosen={cloud && !place.cloudNeedsPlan}
          onPress={place.cloudNeedsPlan ? plans : () => pick(() => place.chooseComputer({ kind: 'cloud' }))} />
        {computers.map((item) => {
          const usable = options.localComputer && item.online && !item.off
          return (
            <GroupRow key={item.id} symbol="laptopcomputer" title={item.name} chosen={item.selected}
              detail={options.localComputer ? computerStateLabel(item, now) : `${agentName} can’t use your computers`}
              disabled={!usable && !item.selected}
              chevron={false}
              onPress={place.cloudNeedsPlan ? plans : () => pick(() => place.chooseComputer({ kind: 'mac', environmentId: item.id }))} />
          )
        })}
      </Group>
      <Group label="Folder">
        <GroupRow symbol="folder" title={folder ?? 'No folder'} onPress={() => { hapticSelect(); place.loadRepositories(); setOpen('folder') }} />
      </Group>
      <Group><GroupRow symbol="gearshape" title="Manage computers" onPress={() => leave(() => router.push('/computers'))} /></Group>
    </ChoiceSheet>
  )
}
