import { useWindowDimensions } from 'react-native'
import { useIsSidebarPermanent } from '../contexts/DrawerContext'

/** The iPad sidebar's width, in points. */
export const SIDEBAR_WIDTH = 320

/** How wide a page is: the window, less the iPad's permanent sidebar when it shows. */
export function useContentWidth(): number {
  const { width } = useWindowDimensions()
  return useIsSidebarPermanent() ? width - SIDEBAR_WIDTH : width
}
