'use client'

import { Suspense, useEffect, type ReactNode } from 'react'
import { AuthProvider, useAuth, type AuthUser } from '@/contexts/AuthContext'
import { ArchiveToastHost } from '@/components/feedback/ArchiveToastHost'
import ObservabilityClient from '@/components/providers/ObservabilityClient'
import { AppSettingsProvider } from '@/components/providers/AppSettingsProvider'
import { ConvexAuthProvider } from '@/components/providers/ConvexAuthProvider'
import type { InitialConvexToken } from '@/components/providers/native-convex-token-broker'
import { LiveAccountSync } from '@/components/providers/LiveAccountSync'
import { VercelInsights } from '@/components/providers/VercelInsights'
import { prefetchGatewayModelCatalog } from '@/components/providers/useGatewayModelCatalog'
import { shouldLoadGatewayModelCatalog } from '@/shared/ai/gateway/catalog-access'

export function GatewayModelCatalogPrefetch() {
  const { user, isLoading } = useAuth()
  const enabled = shouldLoadGatewayModelCatalog({
    isAuthenticated: Boolean(user),
    isAuthLoading: isLoading,

  })
  useEffect(() => {
    if (enabled) prefetchGatewayModelCatalog()
  }, [enabled])
  return null
}

export function AppClientProviders({
  children,
  initialUser,
  initialConvexToken = null,
}: {
  children: ReactNode
  initialUser: AuthUser | null
  /** The signed-in user's Convex token, read while rendering, so live queries start without fetching one. */
  initialConvexToken?: InitialConvexToken | null
}) {
  return (
    <AuthProvider
      initialUser={initialUser}
      initialSessionResolved={Boolean(initialUser)}
    >
      <AppSettingsProvider>
        <ConvexAuthProvider initialConvexToken={initialConvexToken}>
          <Suspense fallback={null}>
            <ObservabilityClient />
          </Suspense>
          <LiveAccountSync />
          {children}
          <ArchiveToastHost />
          <Suspense fallback={null}>
            <VercelInsights />
          </Suspense>
        </ConvexAuthProvider>
      </AppSettingsProvider>
    </AuthProvider>
  )
}
