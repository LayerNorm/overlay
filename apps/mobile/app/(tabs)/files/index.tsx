import React from 'react'
import { FilesBrowserScreen } from '../../../components/knowledge/ResourceScreens'
import { useWorkspace } from '../../../contexts/WorkspaceContext'

export default function FilesTab(): React.ReactElement {
  const { activeWorkspaceId } = useWorkspace()
  return <FilesBrowserScreen key={activeWorkspaceId} />
}
