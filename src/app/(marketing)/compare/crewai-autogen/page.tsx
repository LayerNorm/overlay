import { CompareArticle, getCompareMetadata } from '@/features/marketing/compare/CompareArticle'
import { getMoreComparePage } from '@/features/marketing/compare/moreComparePages'

const page = getMoreComparePage('crewai-autogen')

export const metadata = getCompareMetadata(page)

export default function CrewAIAutoGenComparisonPage() {
  return <CompareArticle page={page} />
}
