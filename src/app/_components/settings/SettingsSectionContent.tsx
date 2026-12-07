'use client'

// One settings section's content. The settings dialog (SettingsDialog) frames it.
import { DesktopSettings } from '@/features/settings/components/DesktopSettings'
import { DesktopImportSettings } from '@/features/settings/components/DesktopImportSettings'
import { ChromeBrowserSettings } from '@/features/settings/components/ChromeBrowserSettings'
import type { ReactNode } from 'react'
import { Link2, ListCollapse, Mail, Moon, Sun, Play, Palette, PanelsLeftBottom, ShieldCheck } from 'lucide-react'
import { ProfileSettings } from '@/features/account/components/ProfileSettings'
import { DefaultChatModelSetting } from '@/features/settings/components/DefaultChatModelSetting'
import { useAppSettings } from '@/components/providers/AppSettingsProvider'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { LIGHT_PRESETS, DARK_PRESETS } from '@/shared/app/themes'
import type { resolveOverlayAppShellConfig } from '@overlay/app-core'
import type { resolveSettingsPanel } from '@overlay/app-core/settings-account'
import { ListboxSelect } from '@overlay/ui/primitives'
import type { LinkOpenPreference } from '@overlay/app-core'
import {
  SettingRow,
  SettingsActionRow,
  SettingsCard,
  SettingsGroup,
  ThemePresetRow,
} from '@overlay/modules-react/settings'
import dynamic from 'next/dynamic'
import { MemoriesLoadingState } from '@/features/knowledge/components/MemoriesLoadingState'
import { WebhookSettings } from '@/features/settings/components/WebhookSettings'
import { ConnectedAppsHub } from '@/features/settings/components/connected-apps/ConnectedAppsHub'
import { ArchivedSettings } from '@/features/settings/components/ArchivedSettings'
import { ComputerSettings } from '@/features/settings/components/ComputerSettings'
import { ShortcutsSettings } from '@/features/settings/components/ShortcutsSettings'
import { WorkspaceSettingsPanel } from '@/features/workspaces/components/WorkspaceSettingsPanel'
import { isWorkspaceSettingsTab } from '@/features/workspaces/lib/workspace-settings-tabs'
import { ProviderConnectionsSetting } from '@/features/settings/components/ProviderConnectionsSetting'

const MemoriesView = dynamic(
  () => import('@/features/knowledge/components/MemoriesView'),
  { loading: () => <MemoriesLoadingState /> },
)

export interface MemoriesHeaderState {
  count: number
  actions: ReactNode
}

type AppSettingsApi = ReturnType<typeof useAppSettings>
type OverlayCapabilitiesApi = ReturnType<typeof useOverlayCapabilities>
type AppShellConfig = ReturnType<typeof resolveOverlayAppShellConfig>

function GeneralSettingsSection({
  settings,
  busy,
  billingEnabled,
  updateSettings,
}: {
  settings: AppSettingsApi['settings']
  busy: boolean
  billingEnabled: OverlayCapabilitiesApi['capabilities']['billing']
  updateSettings: AppSettingsApi['updateSettings']
}) {
  return (
    <SettingsGroup>
      <SettingRow
        icon={<Play size={18} strokeWidth={1.8} />}
        title="Auto-continue"
        description="Automatically resume chats when the assistant times out or is interrupted."
        checked={settings.autoContinue}
        disabled={busy}
        onChange={() => void updateSettings({ autoContinue: !settings.autoContinue })}
      />
      <DefaultChatModelSetting
        defaultActModelId={settings.defaultActModelId}
        defaultAskModelIds={settings.defaultAskModelIds}
        onlyAllowZdrModels={settings.onlyAllowZdrModels}
        disabled={busy}
        onSelect={(actModelId, askModelIds) => {
          void updateSettings({
            defaultActModelId: actModelId,
            defaultAskModelIds: askModelIds,
          })
        }}
      />
      {billingEnabled ? (
        <SettingRow
          icon={<ShieldCheck size={18} strokeWidth={1.8} />}
          title="Only allow ZDR models"
          description="Hide non-ZDR text models from the chat model picker and block stale requests that use them."
          checked={settings.onlyAllowZdrModels}
          disabled={busy}
          onChange={() => void updateSettings({ onlyAllowZdrModels: !settings.onlyAllowZdrModels })}
        />
      ) : null}
      <SettingsActionRow
        icon={<Link2 size={18} strokeWidth={1.8} />}
        title="Open links in"
        description="Where a link in a response opens. Overlay shows it in the right-hand panel without leaving the chat."
        action={
          <ListboxSelect<LinkOpenPreference>
            value={settings.linkOpenPreference}
            options={[
              { value: 'ask', label: 'Ask every time' },
              { value: 'overlay', label: 'Overlay' },
              { value: 'new-tab', label: 'New tab' },
            ]}
            disabled={busy}
            aria-label="Where to open links"
            className="shrink-0"
            buttonClassName="min-w-38"
            onChange={(linkOpenPreference) => void updateSettings({ linkOpenPreference })}
          />
        }
      />
    </SettingsGroup>
  )
}

/** Settings for agents: how their replies read, then the accounts agents on Overlay Cloud run on. */
function AgentsSettingsSection({
  settings,
  busy,
  updateSettings,
}: {
  settings: AppSettingsApi['settings']
  busy: boolean
  updateSettings: AppSettingsApi['updateSettings']
}) {
  return (
    <div className="space-y-6">
      <SettingsGroup>
        <SettingRow
          icon={<ListCollapse size={18} strokeWidth={1.8} />}
          title="Collapse working details in responses"
          description="An agent's reply shows its final answer, with the tool calls and the text written between them folded behind “Worked for…”. Turn off to show the whole response."
          checked={settings.collapseAgentWork !== false}
          disabled={busy}
          onChange={() => void updateSettings({ collapseAgentWork: settings.collapseAgentWork === false })}
        />
      </SettingsGroup>
    </div>
  )
}

function WorkspaceSettingsSection({
  workspaceTabParam,
}: {
  workspaceTabParam: string | null | undefined
}) {
  return (
    <WorkspaceSettingsPanel
      // Opening settings at another workspace tab (Billing from a thread) shows that tab.
      key={workspaceTabParam ?? ''}
      initialTab={isWorkspaceSettingsTab(workspaceTabParam)
        ? workspaceTabParam as Parameters<typeof WorkspaceSettingsPanel>[0]['initialTab']
        : undefined}
    />
  )
}

function CustomizationSettingsSection({
  settings,
  busy,
  updateSettings,
}: {
  settings: AppSettingsApi['settings']
  busy: boolean
  updateSettings: AppSettingsApi['updateSettings']
}) {
  return (
    <SettingsGroup>
      <SettingRow
        icon={settings.theme === 'dark' ? <Moon size={18} strokeWidth={1.8} /> : <Sun size={18} strokeWidth={1.8} />}
        title="Dark mode"
        description="Toggle the app between light and dark appearance."
        checked={settings.theme === 'dark'}
        disabled={busy}
        onChange={() => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
      />
      <SettingRow
        icon={<PanelsLeftBottom size={18} strokeWidth={1.8} />}
        title="Double sidebar"
        description="Keep an icon rail beside the current page's sidebar. Turn off for a single sidebar."
        checked={settings.useSecondarySidebar}
        disabled={busy}
        onChange={() => void updateSettings({ useSecondarySidebar: !settings.useSecondarySidebar })}
      />
      {settings.theme === 'dark' ? (
        <ThemePresetRow
          label="Dark theme"
          description="Choose the color preset used when the app is in dark mode."
          presets={DARK_PRESETS}
          value={settings.darkThemePreset}
          disabled={busy}
          icon={<Palette size={18} strokeWidth={1.8} />}
          onChange={(id) => void updateSettings({ darkThemePreset: id })}
        />
      ) : (
        <ThemePresetRow
          label="Light theme"
          description="Choose the color preset used when the app is in light mode."
          presets={LIGHT_PRESETS}
          value={settings.lightThemePreset}
          disabled={busy}
          icon={<Palette size={18} strokeWidth={1.8} />}
          onChange={(id) => void updateSettings({ lightThemePreset: id })}
        />
      )}
    </SettingsGroup>
  )
}

function MemoriesSettingsSection({
  onHeaderStateChange,
}: {
  onHeaderStateChange: (state: MemoriesHeaderState | null) => void
}) {
  return (
    <div className="h-full">
      <MemoriesView userId="" onHeaderStateChange={onHeaderStateChange} />
    </div>
  )
}

function ContactSettingsSection({
  supportEmail,
}: {
  supportEmail: AppShellConfig['brand']['supportEmail']
}) {
  return (
    <SettingsCard title="Contact">
      <p className="flex items-start gap-2">
        <Mail size={16} className="mt-0.5 shrink-0 text-(--muted)" strokeWidth={1.75} />
        <span>
          Questions or feedback? Email the founder:{' '}
          <a
            href={`mailto:${supportEmail ?? 'divyansh@layernorm.co'}`}
            className="font-medium text-(--foreground) underline underline-offset-4 hover:opacity-90"
          >
            {supportEmail ?? 'divyansh@layernorm.co'}
          </a>
          .
        </span>
      </p>
    </SettingsCard>
  )
}

function UnimplementedSettingsPanel({
  registeredPanel,
  sectionLabel,
  extensionSettingsPanel,
}: {
  registeredPanel: ReturnType<typeof resolveSettingsPanel>
  sectionLabel: string
  extensionSettingsPanel: ReactNode
}) {
  if (extensionSettingsPanel) return <>{extensionSettingsPanel}</>
  return (
    <SettingsCard title={registeredPanel?.label ?? sectionLabel}>
      <p>
        {registeredPanel
          ? `The settings panel ${registeredPanel.componentKey} is registered in the app shell but does not have a local web renderer yet.`
          : 'This settings section is registered in the app shell but does not have a web implementation yet.'}
      </p>
    </SettingsCard>
  )
}

export function SettingsSectionContent({
  section,
  settings,
  busy,
  billingEnabled,
  workspaceTabParam,
  updateSettings,
  onMemoriesHeaderStateChange,
  supportEmail,
  registeredPanel,
  sectionLabel,
  extensionSettingsPanel,
}: {
  section: string
  settings: AppSettingsApi['settings']
  busy: boolean
  billingEnabled: OverlayCapabilitiesApi['capabilities']['billing']
  workspaceTabParam: string | null | undefined
  updateSettings: AppSettingsApi['updateSettings']
  onMemoriesHeaderStateChange: (state: MemoriesHeaderState | null) => void
  supportEmail: AppShellConfig['brand']['supportEmail']
  registeredPanel: ReturnType<typeof resolveSettingsPanel>
  sectionLabel: string
  extensionSettingsPanel: ReactNode
}) {
  if (section === 'general') {
    return (
      <GeneralSettingsSection
        settings={settings}
        busy={busy}
        billingEnabled={billingEnabled}
        updateSettings={updateSettings}
      />
    )
  }
  if (section === 'profile') return <ProfileSettings />
  if (section === 'workspace') {
    return (
      <WorkspaceSettingsSection
        workspaceTabParam={workspaceTabParam}
      />
    )
  }
  if (section === 'customization') {
    return <CustomizationSettingsSection settings={settings} busy={busy} updateSettings={updateSettings} />
  }
  if (section === 'shortcuts') return <ShortcutsSettings />
  if (section === 'memories') {
    return <MemoriesSettingsSection onHeaderStateChange={onMemoriesHeaderStateChange} />
  }
  if (section === 'providers') return <ProviderConnectionsSetting />
  if (section === 'desktop') return <DesktopSettings />
  if (section === 'browser') return <ChromeBrowserSettings />
  if (section === 'import') return <DesktopImportSettings />
  if (section === 'webhooks') return <WebhookSettings />
  if (section === 'agent-accounts') return <AgentsSettingsSection settings={settings} busy={busy} updateSettings={updateSettings} />
  if (section === 'connected-apps') return <ConnectedAppsHub />
  if (section === 'computers') return <ComputerSettings />
  if (section === 'archived') return <ArchivedSettings />
  if (section === 'contact') return <ContactSettingsSection supportEmail={supportEmail} />
  return (
    <UnimplementedSettingsPanel
      registeredPanel={registeredPanel}
      sectionLabel={sectionLabel}
      extensionSettingsPanel={extensionSettingsPanel}
    />
  )
}
