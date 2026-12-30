import { useEffect, useState } from 'react'
import { LIST_GLIDE } from '../components/motion/transitions'

/** Rows glide only once a list has settled. While it fills in, everything would move at once and overlap. */
export function useListGlide(ready: boolean) {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => setSettled(true), 1_200)
    return () => {
      clearTimeout(timer)
      setSettled(false)
    }
  }, [ready])
  return ready && settled ? LIST_GLIDE : undefined
}
