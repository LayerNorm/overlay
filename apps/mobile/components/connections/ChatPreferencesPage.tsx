import React from 'react'
import { useAppSession } from '../../contexts/AppSessionContext'
import { updateUiSettings } from '../../services/settingsService'
import { Group, GroupRow } from '../ui/Grouped'
import { SettingsPage, useChange } from '../ui/SettingsPage'

/** Settings › Models › Chat preferences. They are the person's own, on every device. */
export function ChatPreferencesPage() {
  const { uiSettings, capabilities } = useAppSession()
  const { change, shown } = useChange()
  const toggle = (key: 'autoContinue' | 'collapseAgentWork' | 'onlyAllowZdrModels') => ({
    on: shown(key, uiSettings[key]),
    onToggle: (on: boolean) => void change(key, on, () => updateUiSettings({ [key]: on })),
  })
  return (
    <SettingsPage>
      <Group inset={16}>
        <GroupRow title="Keep going automatically" detail="Long jobs carry on without asking" {...toggle('autoContinue')} />
        <GroupRow title="Fold working details" detail="Show one line instead of every step" {...toggle('collapseAgentWork')} />
      </Group>
      {capabilities.billing ? (
        <Group><GroupRow title="Only models that keep no data" detail="Fewer models to choose from" {...toggle('onlyAllowZdrModels')} /></Group>
      ) : null}
    </SettingsPage>
  )
}
