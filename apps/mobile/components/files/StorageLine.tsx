import React from 'react'
import { View } from 'react-native'
import { formatBytes } from '../../../../src/shared/storage/storage-limits'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { T } from '../shell/primitives'
import { ProgressLine } from '../ui/ProgressLine'

/** How much of your storage is used, at the end of Files. */
export function StorageLine({ workspaceId }: { workspaceId: string }) {
  const { theme } = useTheme()
  const storage = useLiveResource(api.billing.browse.workspaceSummary, { workspaceId }).data?.storage
  if (!storage?.limitBytes) return null
  const said = `${formatBytes(storage.usedBytes)} of ${formatBytes(storage.limitBytes)} used`
  return (
    <View style={{ paddingHorizontal: 18, paddingTop: 26, gap: 10 }}>
      <ProgressLine label={said} done={storage.usedBytes} total={storage.limitBytes} />
      <T accessibilityElementsHidden importantForAccessibility="no" style={{ color: theme.muted, fontSize: 14, textAlign: 'center' }}>{said}</T>
    </View>
  )
}
