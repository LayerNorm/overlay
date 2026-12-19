import React from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { AppStorePlans } from '../components/billing/AppStorePlans'

/** The plans sheet for a workspace (`/plans?workspaceId=…`), opened with `useOpenPlans`. */
export default function PlansScreen() {
  const router = useRouter()
  const { workspaceId, workspaceName } = useLocalSearchParams<{ workspaceId?: string; workspaceName?: string }>()
  return <AppStorePlans workspaceId={workspaceId ?? null} workspaceName={workspaceName} onClose={() => router.back()} />
}
