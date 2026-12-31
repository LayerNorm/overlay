import { useEffect } from 'react'
import { usePaginatedQuery, type PaginatedQueryArgs, type PaginatedQueryItem, type PaginatedQueryReference } from 'convex/react'

const PAGE = 100

/** Every row of a list that comes oldest first, for a screen that opens at its end. `complete` once the last one is in. */
export function useAllPages<Q extends PaginatedQueryReference>(query: Q, args: PaginatedQueryArgs<Q> | null): { rows: PaginatedQueryItem<Q>[]; complete: boolean } {
  const { results, status, loadMore } = usePaginatedQuery(query, args ?? 'skip', { initialNumItems: PAGE })
  useEffect(() => {
    if (status === 'CanLoadMore') loadMore(PAGE)
  }, [loadMore, status])
  return { rows: results, complete: status === 'Exhausted' }
}
