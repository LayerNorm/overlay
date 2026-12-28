import type { Href } from 'expo-router'

/** Passed to a list shown in the iPad sidebar rather than as a page of its own. */
export type SidebarList = {
  /** The conversation open beside the list. */
  openId?: string
  /** Opens a page beside the sidebar. */
  show: (href: Href) => void
}

/** Room under a sidebar list for the bar that floats over it. */
export const SIDEBAR_BAR_SPACE = 104
