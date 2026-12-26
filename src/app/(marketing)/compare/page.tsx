import type { Metadata } from 'next'
import { CompareIndexView } from '@/features/marketing/compare/ComparePageView'
import { COMPARE_PAGES } from '@/features/marketing/compare/comparePages'
import { MORE_COMPARE_PAGES } from '@/features/marketing/compare/moreComparePages'

export const metadata: Metadata = {
  title: 'Overlay compared: Devin, OpenHands, OpenComputer, Lindy, CrewAI and AI agent platforms',
  description:
    'How Overlay, the source-available control plane for AI employees, compares with Devin, OpenHands, Lindy and other AI agent platforms.',
  alternates: { canonical: '/compare' },
  robots: { index: true, follow: true },
}

export default function CompareIndexPage() {
  return (
    <CompareIndexView
      pages={[...COMPARE_PAGES, ...MORE_COMPARE_PAGES].map(({ slug, title, description }) => ({ slug, title, description }))}
    />
  )
}
