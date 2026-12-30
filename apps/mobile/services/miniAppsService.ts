import { AUTH_BASE_URL } from './appConfig'
import { api, convexWorkspaceId, mutateConvex, type Id } from './convexClient'

export type MiniAppValues = { name: string; description: string; html: string }

export function createMiniApp(values: MiniAppValues, scope: 'personal' | 'workspace'): Promise<string> {
  return mutateConvex(api.apps.appsBrowse.create, { workspaceId: convexWorkspaceId(), ...values, scope })
}

/** Saves an edit. Refused when the app changed since `expectedUpdatedAt`. */
export async function updateMiniApp(appId: string, values: MiniAppValues, expectedUpdatedAt: number): Promise<void> {
  try {
    await mutateConvex(api.apps.appsBrowse.update, { workspaceId: convexWorkspaceId(), appId: appId as Id<'apps'>, ...values, expectedUpdatedAt })
  } catch (error) {
    if (error instanceof Error && error.message.includes('APP_INVALID:conflict')) throw new Error('This app changed somewhere else. Open it again to edit the newest version.')
    throw error
  }
}

export async function deleteMiniApp(appId: string): Promise<void> {
  await mutateConvex(api.apps.appsBrowse.remove, { workspaceId: convexWorkspaceId(), appId: appId as Id<'apps'> })
}

/** Opens the app on the web, for people in the same workspace. */
export function miniAppLink(appId: string): string {
  return new URL(`/app/tools?view=apps&id=${encodeURIComponent(appId)}`, AUTH_BASE_URL).toString()
}
