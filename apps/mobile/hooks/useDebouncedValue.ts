import { useEffect, useState } from 'react'

/** `value`, once it has stopped changing for `ms`. */
export function useDebouncedValue<V>(value: V, ms: number): V {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [ms, value])
  return settled
}
