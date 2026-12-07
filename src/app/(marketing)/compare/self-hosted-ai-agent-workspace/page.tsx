import { CompareArticle, getCompareMetadata } from '@/features/marketing/compare/CompareArticle'
import { getMoreComparePage } from '@/features/marketing/compare/moreComparePages'

const page = getMoreComparePage('self-hosted-ai-agent-workspace')

export const metadata = getCompareMetadata(page)

export default function SelfHostedAgentWorkspacePage() {
  return <CompareArticle page={page} />
}
