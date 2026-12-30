import { toast } from '@overlay/ui/primitives'

/** Copies the full address of a page in the app and says so. */
export async function copyLink(href: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(new URL(href, window.location.origin).href)
    toast.success('Link copied')
  } catch {
    toast.error('Could not copy the link.')
  }
}
