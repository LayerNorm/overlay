import { CompareArticle, getCompareMetadata } from '@/features/marketing/compare/CompareArticle'
import { getMoreComparePage } from '@/features/marketing/compare/moreComparePages'

const page = getMoreComparePage('claude-code-slack-team')

export const metadata = getCompareMetadata(page)

export default function ClaudeCodeSlackTeamPage() {
  return <CompareArticle page={page} />
}
