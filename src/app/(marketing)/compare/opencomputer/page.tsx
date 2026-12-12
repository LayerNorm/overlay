import { CompareArticle, getCompareMetadata } from '@/features/marketing/compare/CompareArticle'
import { getMoreComparePage } from '@/features/marketing/compare/moreComparePages'

const page = getMoreComparePage('opencomputer')

export const metadata = getCompareMetadata(page)

export default function OpenComputerComparisonPage() {
  return <CompareArticle page={page} />
}
