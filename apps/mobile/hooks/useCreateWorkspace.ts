import { useCallback, useState } from 'react'
import { Alert } from 'react-native'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { createWorkspace } from '../services/workspaceService'
import { errorText } from '../lib/errorText'

/**
 * Asks for a name, creates an organization workspace and switches to it, the same as Create workspace on the
 * web. `onCreated` runs with the new workspace's id once it is active.
 */
export function useCreateWorkspace(onCreated?: (workspaceId: string) => void): { creating: boolean; promptCreate: () => void } {
  const workspace = useWorkspace()
  const [creating, setCreating] = useState(false)
  const create = useCallback(
    (name: string) => {
      if (!name.trim()) return
      setCreating(true)
      void createWorkspace(name)
        .then(async (created) => {
          await workspace.switchWorkspace(created.id)
          onCreated?.(created.id)
        })
        .catch((error: unknown) =>
          Alert.alert('Could not create workspace', errorText(error, 'Check your connection and try again.')),
        )
        .finally(() => setCreating(false))
    },
    [onCreated, workspace],
  )
  const promptCreate = useCallback(() => {
    if (creating) return
    Alert.prompt(
      'Create workspace',
      'A shared space for your people and agents.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Create', isPreferred: true, onPress: (name?: string) => create(name ?? '') },
      ],
      'plain-text',
    )
  }, [create, creating])
  return { creating, promptCreate }
}
