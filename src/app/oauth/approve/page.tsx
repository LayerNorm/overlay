import type { Metadata } from 'next'
import { Suspense } from 'react'
import { LandingAuthBoundary } from '@/app/auth/_components/AuthPageChrome'
import { ApproveClient } from './ApproveClient'

export const metadata: Metadata = {
  title: { absolute: 'Approve a change' },
  robots: { index: false, follow: false },
}

/** Where a person approves a workspace change an AI app connected with Admin asked for (a role change or removal). */
export default function ApprovePage() {
  return (
    <LandingAuthBoundary>
      <Suspense fallback={null}>
        <ApproveClient />
      </Suspense>
    </LandingAuthBoundary>
  )
}
