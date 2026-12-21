import { DesktopProvider } from '@/components/desktop/DesktopProvider'
import { ChromeExtensionSignedOut } from '@/components/chrome/ChromeExtensionSignedOut'
import { ensureDefaultUserRole } from '@/server/authorization/ensure-default-user-role'
import { MEMBER_AUTHORIZATION_ROLE_ID } from '@/shared/authorization/default-member-role'
import { Suspense } from 'react'
import { OnboardingShell } from './onboarding/OnboardingShell'
import { Loader2 } from 'lucide-react'
import { getOverlaySession } from '@/server/auth/session'
import { AppShellSidebar } from '@/app/app/_components/AppShellSidebar'
import { AsyncSessionsProvider } from '@/components/providers/async-sessions-store'
import BackgroundPollManager from '@/components/providers/BackgroundPollManager'
import { NavigationProgressProvider, NavigationProgressBar } from '@/components/providers/navigation-progress'
import { GuestGateProvider } from '@/components/providers/GuestGateProvider'
import { CapabilitiesProvider } from '@/components/providers/CapabilitiesProvider'
import { ChatFilesHostProvider } from '@/components/providers/ChatFilesHostProvider'
import { AuthorizationProvider } from '@/components/providers/AuthorizationProvider'
import { AuthorizationRouteGuard } from '@/components/providers/AuthorizationRouteGuard'
import { AppClientProviders, GatewayModelCatalogPrefetch } from '@/components/providers/AppClientProviders'
import type { AppAuthorizationState } from '@overlay/app-core'
import type { InitialConvexToken } from '@/components/providers/native-convex-token-broker'
import { resolveNativeConvexToken } from '@/server/auth/native-convex-token'
import { getOverlayCapabilitiesSync } from '@/server/capabilities'
import { getOverlayServerContext } from '@/server/bootstrap'
import { getAuthorizationEnforcementMode } from '@/server/authorization'
import { AppConfigurationErrorState } from '@/app/app/_components/AppConfigurationErrorState'
import { AppShellLoadingFallback, NeutralRouteSkeleton } from '@/app/app/_components/AppRouteSkeletons'
import { getSelectedIntegrationProviderId } from '@/server/integrations'
import { WorkspaceAppBoundary } from '@/features/workspaces/components/WorkspaceAppBoundary'
import { WorkspaceScopedContentBoundary } from '@/features/workspaces/components/WorkspaceScopedContentBoundary'
import { AppBreadcrumbProvider } from '@/components/layout/AppBreadcrumbProvider'
import { SettingsDialogHost } from '@/app/_components/settings/SettingsDialog'
import { CollaborationRealtimeProvider } from '@/features/chat/components/collaboration/CollaborationRealtimeProvider'
import { NeedsYouBoundary, NeedsYouHost } from '@/features/attention/NeedsYouHost'
import { PersonalChatProvider } from '@/components/providers/PersonalChatProvider'

/**
 * The person's roles. Sign-in already grants the baseline member role, so the grant (a Convex write) runs here only
 * when the member role is missing, instead of on every page load. A person who has it through a group alone gets no
 * direct grant; that grant would have added nothing they don't already have.
 */
async function resolveSubjectWithDefaultRole(userId: string) {
  const authorizationService = getOverlayServerContext().authorizationService
  const subject = await authorizationService.resolveSubject(userId)
  if (subject.roleIds.includes(MEMBER_AUTHORIZATION_ROLE_ID)) return subject
  await ensureDefaultUserRole(userId)
  return authorizationService.resolveSubject(userId)
}

/** The session's Convex token, so the browser's live queries can start without asking for one. Best effort. */
async function readInitialConvexToken(
  session: NonNullable<Awaited<ReturnType<typeof getOverlaySession>>>,
): Promise<InitialConvexToken | null> {
  try {
    const auth = getOverlayServerContext().auth
    const token = await resolveNativeConvexToken(session, (value) => auth.verifyAccessToken(value))
    return token ? { userId: session.user.id, token } : null
  } catch {
    return null
  }
}

function AppMainFallback() {
  return <NeutralRouteSkeleton />
}

function WorkspaceSwitchFallback() {
  return (
    <div className="flex min-h-full items-center justify-center text-sm text-muted-foreground">
      <span className="inline-flex items-center gap-2">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Switching workspace…
      </span>
    </div>
  )
}

async function AppShellContent({
  children,
  suppressGuestPrompts,
}: {
  children: React.ReactNode
  suppressGuestPrompts: boolean
}) {
  let session: Awaited<ReturnType<typeof getOverlaySession>>
  let capabilities: ReturnType<typeof getOverlayCapabilitiesSync>
  let authorization: AppAuthorizationState | null
  let initialConvexToken: InitialConvexToken | null = null
  try {
    session = await getOverlaySession()
    capabilities = getOverlayCapabilitiesSync()
    if (session?.user) {
      const [subject, token] = await Promise.all([
        resolveSubjectWithDefaultRole(session.user.id),
        readInitialConvexToken(session),
      ])
      authorization = { ...subject, enforcementMode: getAuthorizationEnforcementMode() }
      initialConvexToken = token
    } else {
      authorization = null
    }
  } catch (error) {
    return <AppConfigurationErrorState error={error} />
  }

  const user = session?.user ?? null

  return (
    <AppClientProviders initialUser={user} initialConvexToken={initialConvexToken}>
      <DesktopProvider><ChromeExtensionSignedOut /><WorkspaceAppBoundary hasAuthenticatedUser={Boolean(user)}>
        <PersonalChatProvider>
        <GatewayModelCatalogPrefetch />
        <div data-app-shell className="flex h-screen overflow-hidden bg-background text-foreground">
          <AsyncSessionsProvider>
            <NavigationProgressProvider>
              <NavigationProgressBar />
              <CapabilitiesProvider
                initialCapabilities={capabilities}
                initialIntegrationProvider={getSelectedIntegrationProviderId()}
              >
                <CollaborationRealtimeProvider>
                  <AuthorizationProvider authorization={authorization}>
                    <BackgroundPollManager />
                    <NeedsYouBoundary><NeedsYouHost /></NeedsYouBoundary>
                    <GuestGateProvider suppressPrompts={suppressGuestPrompts}>
                        <OnboardingShell sidebar={<AppShellSidebar />}>
                          <Suspense fallback={<AppMainFallback />}>
                            <WorkspaceScopedContentBoundary fallback={<WorkspaceSwitchFallback />}>
                              <AppBreadcrumbProvider><ChatFilesHostProvider><AuthorizationRouteGuard>{children}</AuthorizationRouteGuard><SettingsDialogHost /></ChatFilesHostProvider></AppBreadcrumbProvider>
                            </WorkspaceScopedContentBoundary>
                          </Suspense>
                        </OnboardingShell>
                    </GuestGateProvider>
                  </AuthorizationProvider>
                </CollaborationRealtimeProvider>
              </CapabilitiesProvider>
            </NavigationProgressProvider>
          </AsyncSessionsProvider>
        </div>
        </PersonalChatProvider>
      </WorkspaceAppBoundary></DesktopProvider>
    </AppClientProviders>
  )
}

export function AppShellLayout({
  children,
  suppressGuestPrompts = false,
}: {
  children: React.ReactNode
  suppressGuestPrompts?: boolean
}) {
  return (
    <Suspense fallback={<AppShellLoadingFallback settled />}>
      <AppShellContent
        suppressGuestPrompts={suppressGuestPrompts}
      >
        {children}
      </AppShellContent>
    </Suspense>
  )
}
