import React from 'react'
import { Alert } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { useRouter } from 'expo-router'
import { SKILL_TEMPLATES } from '@overlay/app-core/extensions'
import { parseSkillMarkdown } from '../../../../src/shared/integrations/skill-markdown'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useLiveWorkspaceId, type ExtensionView } from '../../hooks/useExtensions'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { createSkill, updateSkill } from '../../services/integrationsService'
import { ResourceState } from '../knowledge/ResourceViews'
import { Group, GroupRow } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'
import { primeRecord, startSkill } from './ExtensionForms'
import { AddRow, SwitchRow } from './ExtensionRows'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** A skill is a page of writing; anything bigger is the wrong file. */
const MAX_FILE_BYTES = 400_000

/** Instructions Overlay can use again: yours, ready-made ones, a SKILL.md file, or your own words. */
export function Skills({ view, canAdd }: { view: ExtensionView; canAdd: boolean }) {
  const { theme } = useTheme()
  const router = useRouter()
  const workspaceId = useLiveWorkspaceId()
  const skills = useLiveResource(api.integrations.skillsBrowse.list, workspaceId ? { workspaceId, view } : null)
  if (skills.error || skills.data === null) return <ResourceState theme={theme} error="Could not load your skills." onRetry={skills.retry} />
  if (!skills.data) return <SkeletonRows rows={5} />
  const templates = SKILL_TEMPLATES.filter(template => !skills.data!.some(skill => same(skill.name, template.name)))
  const addFile = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: ['text/*', 'net.daringfireball.markdown', 'public.plain-text'] })
      if (picked.canceled) return
      const file = picked.assets[0]
      if ((file.size ?? 0) > MAX_FILE_BYTES) { Alert.alert('That file is too big', 'Choose a SKILL.md file with instructions in it.'); return }
      startSkill(parseSkillMarkdown(await (await fetch(file.uri)).text(), file.name))
      router.push('/skill-edit')
    } catch {
      Alert.alert('Could not read that file', 'Choose a SKILL.md or another text file.')
    }
  }
  return (
    <>
      {skills.data.length ? (
        <Group label="Yours" inset={16}>
          {skills.data.map(skill => (
            <SwitchRow
              key={skill._id}
              title={skill.name || 'Untitled'}
              detail={skill.description}
              on={skill.enabled !== false}
              disabled={!skill.canEdit}
              onChange={enabled => updateSkill(skill._id, { enabled })}
              onOpen={() => { primeRecord(skill); router.push({ pathname: '/skill-edit', params: { id: skill._id } }) }}
            />
          ))}
        </Group>
      ) : null}
      {canAdd ? (
        <>
          <Group label="Make one" hint={skills.data.length ? undefined : 'A skill is a set of instructions Overlay can use again.'}>
            <GroupRow symbol="square.and.pencil" title="Write my own" chevron={false} onPress={() => { startSkill(null); router.push('/skill-edit') }} />
            <GroupRow symbol="doc.badge.plus" title="Add a SKILL.md file" chevron={false} onPress={() => void addFile()} />
          </Group>
          {templates.length ? (
            <Group label="Ready-made" inset={16}>
              {templates.map(template => (
                <AddRow key={template.id} title={template.name} detail={template.description} action="Add" failed="Not added"
                  onAdd={() => createSkill({ name: template.name, description: template.description, instructions: template.instructions, enabled: true })} />
              ))}
            </Group>
          ) : null}
        </>
      ) : null}
    </>
  )
}
