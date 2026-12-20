import { NeedsYouBoundary } from '@/features/attention/NeedsYouHost'
import { NeedsYouPanel } from '@/features/attention/NeedsYouPanel'

/** The desktop app's floating question card. Other surfaces show the same card docked in the app. */
export default function AttentionPage() {
  return <NeedsYouBoundary><NeedsYouPanel /></NeedsYouBoundary>
}
