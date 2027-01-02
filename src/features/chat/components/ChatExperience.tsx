"use client";

import { RoomConnectorActions } from './chat/ConnectorActionsProvider'
import { RunPlanContext } from './chat/run-plan-context';
import React, { useCallback, useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { Button } from '@overlay/ui/primitives'
import { exportMessages, personalExportMessages } from './chat/useNativePersonalTranscript'
import { ThreadFindBar } from './timeline/ThreadFindBar'
import dynamic from 'next/dynamic'
import { buildSharePageUrl } from '@/features/share/lib/share-url'
import { ShareDialog } from '@/features/share/components/ShareDialog'
import { ChatExperienceView, type ChatExperienceViewProps } from './ChatExperienceView'
import { QuestionnaireComposerProvider } from '@overlay/chat-react/questionnaire'
import { LinkOpenInterceptor } from '@/components/LinkOpenInterceptor'
import { RightSidebarToggle } from '@overlay/modules-react/shell'
import { DirectMessageExperience } from './DirectMessageExperience'
import { useNewAutomationComposer } from '@/features/automations/components/AutomationComposerPickers'
import { useAutomationPlace } from '@/features/automations/components/useAutomationPlace'
import { LocalAutomation } from './private-threads/LocalAutomation'
import { useNewAutomationBox, useNewAutomationPlace } from './private-threads/useNewAutomationPlace'
import { useOwnModels } from '@/components/desktop/usePrivateModel'
import { useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { NewWorkPlaceMenu } from './NewWorkPlaceMenu'
import { useLiveAutomation } from '@/hooks/use-live-automations'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useBillingBlock } from './useBillingBlock'
import {
  AUTOMATION_PANEL_WIDTH,
  AutomationDetailsPanel,
  useAutomationPanelOpen,
} from '@/features/automations/components/AutomationDetailsPanel'
import { useChatShellPanels } from './chat/useChatShellPanels'
import type { AttachmentPreview } from './chat/useChatPanels'
import { buildChatExperienceViewProps } from './chat/chatExperienceViewProps'
import {
  useChatExperienceController,
  type ChatExperienceProps,
} from './chat/useChatExperienceController'

// Heavy, conditionally-rendered surfaces are code-split out of the initial chat
// bundle. They only mount on specific interactions (billing top-up, export,
// file/attachment preview, draft review, automation editing).
//
// Each MUST pass a `loading` option: next/dynamic only wraps the lazy component
// in its own <Suspense> boundary when `ssr: false` or `loading` is set
// (otherwise it uses a Fragment). Without a local boundary, the chunk's
// first-load suspension bubbles up to ChatSuspenseBoundary and replaces the
// entire chat with its (headerless) fallback — i.e. the chat appears to reload
// when you open an image or send the first message.
// NB: the options must be an inline object literal — next/dynamic's SWC
// transform rejects a shared/referenced options variable.
const FileViewerPanel = dynamic(
  () =>
    import("@overlay/modules-react/knowledge").then((mod) => ({
      default: mod.FileViewerPanel,
    })),
  { loading: () => null },
);
const ExportMenu = dynamic(
  () =>
    import("@/features/files/components/ExportMenu").then((mod) => ({
      default: mod.ExportMenu,
    })),
  { loading: () => null },
)

const turnRow = (turnId: string) => document.querySelector(`[data-exchange-turn="${CSS.escape(turnId)}"]`)

type ChatController = ReturnType<typeof useChatExperienceController>
type ComposerProps = NonNullable<ChatExperienceViewProps['composerProps']>

/** The automation on screen as it is now, where it runs, and what its plan can't run. */
function useChatPlace(c: ChatController, signedIn: boolean, onThisComputer: (() => void) | undefined) {
  const { activeWorkspace } = useWorkspace()
  const { selectedAutomation, refreshSelectedAutomation } = c
  const live = useLiveAutomation(selectedAutomation?._id ?? null)
  const automation = selectedAutomation ? live ?? selectedAutomation : null
  const automationPlace = useAutomationPlace(automation)
  // Moving it to the cloud gives it a thread there, which this page then opens.
  const movedToCloud = Boolean(selectedAutomation?.localEnvironmentId && live && !live.localEnvironmentId)
  useEffect(() => { if (movedToCloud) void refreshSelectedAutomation({ showLoading: false }) }, [movedToCloud, refreshSelectedAutomation])
  const planNotice = useBillingBlock({
    enabled: signedIn, workspace: activeWorkspace, onThisComputer: automation ? automationPlace.moveHere : onThisComputer,
  })
  return { automation, automationPlace, planNotice }
}

function newAutomationComposer(
  composer: ComposerProps,
  automation: NonNullable<ReturnType<typeof useNewAutomationComposer>>,
  { placeMenu, local }: ReturnType<typeof useNewAutomationBox>,
): ComposerProps {
  const { surface, runtime, actions } = composer
  return {
    ...composer,
    surface: { ...surface, placeholder: automation.placeholder, composerControls: automation.composerControls, currentTabScope: undefined,
      ...(local ? { modelControl: local.modelControl } : {}) },
    runtime: { ...runtime, afterComposerContent: placeMenu,
      // The workspace's plan and balance don't matter on the person's own computer.
      ...(local ? { blockedComposerContent: local.blocked, isSendBlocked: local.isSendBlocked, composerNotice: null, billingPromptContent: null } : {}) },
    actions: { ...actions, onSend: automation.onSend },
  }
}

/** A new chat in the cloud can still start on this computer. */
function blankChatComposer(composer: ComposerProps, c: ChatController, onThisComputer: (() => void) | undefined): ComposerProps {
  const blank = c.mode === 'chat' && !c.activeChatId && !c.isTemporaryChat && !c.hasHistory
  if (!blank || !onThisComputer) return composer
  return { ...composer, runtime: { ...composer.runtime, afterComposerContent: <NewWorkPlaceMenu place="cloud" onPlace={onThisComputer} /> } }
}

export default function ChatExperience(props: ChatExperienceProps) {
  const c = useChatExperienceController(props)
  const newAutomationPlace = useNewAutomationPlace(c.headerModelProps.selectedActModel)
  const newAutomation = useNewAutomationComposer({
    computer: newAutomationPlace.computer,
    enabled: c.mode === 'automate' && !c.hasAutomationContext && !c.isTemporaryChat,
    modelId: c.headerModelProps.selectedActModel,
    textareaRef: c.textareaRef,
    onInputChange: c.handleComposerInputChange,
    attachmentCount: c.attachedImages.length + c.pendingChatDocuments.length,
  })
  const newAutomationBox = useNewAutomationBox(newAutomationPlace, newAutomation?.agent ?? null)
  const [automationPanelOpen, setAutomationPanelOpen] = useAutomationPanelOpen()
  const ownModels = useOwnModels(useLocalThreadsBridge(), useWorkspace().activeWorkspaceId ?? '')
  const { automation, automationPlace, planNotice } = useChatPlace(c, Boolean(props.userId), newAutomation ? newAutomationBox.onThisComputer : props.onThisComputer)

  const [searchOpen, setSearchOpen] = useState(false)
  const { readWholeChat } = c
  const saved = Boolean(c.transcriptPaging)
  const canSearch = saved && c.primaryMessages.length > 0
  const renderExportMenu = useCallback(() => {
    if (c.selectedAutomation) {
      return <RightSidebarToggle open={automationPanelOpen} onToggle={() => setAutomationPanelOpen((open) => !open)} />
    }
    if (c.primaryMessages.length === 0 || (!c.activeChatId && !c.isTemporaryChat)) {
      return null
    }
    return (
      <>
      {canSearch ? (
        <DelayedTooltip label="Find in thread" side="bottom">
          <Button variant="ghost" size="icon" type="button" aria-label="Find in thread" onClick={() => setSearchOpen(true)}
            className="h-8 w-8 shrink-0 rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground)">
            <Search size={15} />
          </Button>
        </DelayedTooltip>
      ) : null}
      <ExportMenu
        className="shrink-0"
        type="chat"
        title={c.isTemporaryChat ? 'Temporary chat' : c.activeChatTitle || c.activeChat?.title || 'New conversation'}
        // A temporary chat is all here. A saved one may be only partly loaded.
        content={saved
          ? async () => personalExportMessages(await readWholeChat())
          : exportMessages(c.primaryMessages)}
        metadata={{
          createdAt: c.activeChat?.createdAt,
          updatedAt: c.activeChat?.updatedAt,
          modelIds: c.activeChat?.modelIds,
        }}
        resourceId={c.isTemporaryChat ? undefined : c.activeChatId ?? undefined}
        initialShareVisibility={c.activeChat?.shareVisibility ?? 'private'}
        initialShareUrl={
          !c.isTemporaryChat && c.activeChat?.shareVisibility === 'public' && c.activeChat?.shareToken
            ? buildSharePageUrl('chat', c.activeChat.shareToken)
            : null
        }
        renderShareDialog={(dialogProps) => <ShareDialog {...dialogProps} />}
      />
      {canSearch && c.activeChatId ? (
        <ThreadFindBar open={searchOpen} onOpenChange={setSearchOpen} conversationId={c.activeChatId} search={c.searchChat}
          rowOf={turnRow} onOpenResult={c.jumpToReplyTarget} />
      ) : null}
      </>
    );
  }, [
    c.activeChat,
    c.activeChatId,
    c.activeChatTitle,
    canSearch,
    searchOpen,
    c.searchChat,
    c.jumpToReplyTarget,
    readWholeChat,
    saved,
    c.isTemporaryChat,
    c.primaryMessages,
    c.selectedAutomation,
    automationPanelOpen,
    setAutomationPanelOpen,
  ])

  const renderAttachmentViewer = useCallback(
    ({
      preview,
      headerRight,
    }: {
      preview: AttachmentPreview;
      headerRight: React.ReactNode;
    }) => (
      <FileViewerPanel
        fileId={preview.fileId}
        name={preview.name}
        content={preview.content}
        url={preview.url}
        headerRight={headerRight}
      />
    ),
    [],
  );

  const {
    shellRightPanel,
    shellRightPanelClose,
    shellRightPanelMode,
    shellRightPanelOpen,
    shellRightPanelResize,
    shellRightPanelWidth,
  } = useChatShellPanels({
    ...c.shellPanelInputs,
    renderAttachmentViewer,
  });

  const viewProps: ChatExperienceViewProps = buildChatExperienceViewProps(
    c,
    renderExportMenu,
    renderAttachmentViewer,
    {
      shellRightPanel,
      shellRightPanelClose,
      shellRightPanelMode,
      shellRightPanelOpen,
      shellRightPanelResize,
      shellRightPanelWidth,
    },
    planNotice,
  )
  const closeAutomationPanel = () => setAutomationPanelOpen(false)
  const automationModelId = c.automationHeaderModelId
  const automationPanel = automation && automationPanelOpen ? (
    <AutomationDetailsPanel
      automation={automation}
      place={automationPlace}
      onClose={closeAutomationPanel}
      model={{
        own: ownModels,
        models: c.pickerTextModels,
        modelId: automationModelId,
        modelLabel: c.headerModelProps.getChatModelDisplayName(automationModelId),
        onModelChange: (modelId) => void c.saveAutomationHeaderModel(modelId),
        favoriteScope: c.favoriteScope,
        textModelsLoading: c.headerModelProps.textModelsLoading,
        isTextModelLocked: c.isTextModelLocked,
        onLockedTextModelSelect: c.setUpgradeModel,
      }}
    />
  ) : null
  if (automation?.localEnvironmentId) {
    return (
      <LocalAutomation
        key={automation._id}
        automation={automation}
        place={automationPlace}
        onModel={automationPlace.saveModel}
        headerActions={renderExportMenu()}
        panel={automationPanel ? { rightPanel: automationPanel, rightPanelWidth: AUTOMATION_PANEL_WIDTH, onRightPanelClose: closeAutomationPanel } : undefined}
      />
    )
  }
  // An agent automation's thread is that agent's thread, so it opens in the agent thread view.
  const agentThreadId = c.selectedAutomation?.agentId ? c.selectedAutomation.conversationId : undefined
  if (agentThreadId) {
    return (
      <DirectMessageExperience
        key={agentThreadId}
        conversationId={agentThreadId}
        headerActions={renderExportMenu()}
        externalRightPanel={automationPanel}
        externalRightPanelLabel="Automation details"
        externalRightPanelMode="docked"
        externalRightPanelWidth={AUTOMATION_PANEL_WIDTH}
        onExternalRightPanelClose={closeAutomationPanel}
      />
    )
  }
  if (automationPanel) {
    viewProps.shell = {
      rightPanel: automationPanel,
      rightPanelOpen: true,
      rightPanelWidth: AUTOMATION_PANEL_WIDTH,
      rightPanelMode: 'docked',
      onRightPanelClose: closeAutomationPanel,
    }
  }
  if (newAutomation && viewProps.composerProps) {
    viewProps.composerProps = newAutomationComposer(viewProps.composerProps, newAutomation, newAutomationBox)
  } else if (viewProps.composerProps) {
    viewProps.composerProps = blankChatComposer(viewProps.composerProps, c, props.onThisComputer)
  }

  return (
    <>
      {c.agentRunLifecycle.convexQueryBridge}
      <LinkOpenInterceptor
        preference={c.settings.linkOpenPreference}
        onOpenInOverlay={c.openLinkPreview}
        onOpenFile={(fileId, name) => { void c.openFilePreview(name, [fileId], { mode: 'panel' }) }}
      />
      <QuestionnaireComposerProvider value={c.input} readDraft={() => c.inputRef.current} subscribe={c.subscribeToInput} onChange={c.setQuestionnaireDraft} disabled={c.isActiveLoading || c.nativeThreadSafety.readOnly}>
      <RunPlanContext.Provider value={c.agentRunLifecycle.run}>
      {/* A workspace automation runs with only the workspace's accounts, so its thread's connect cards are for those. */}
      <RoomConnectorActions shared={c.selectedAutomation?.scope === 'workspace'}>
      <ChatExperienceView
        {...viewProps}
        readOnlyFooter={props.readOnlyFooter}
      />
      </RoomConnectorActions>
      </RunPlanContext.Provider>
      </QuestionnaireComposerProvider>
    </>
  );
}
