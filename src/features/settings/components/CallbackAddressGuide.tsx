import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react'

/** Where the provider sends the browser after sign-in. It is in the sign-in link, so the picture shows the real address. */
export function callbackAddress(authorizationUrl: string): string | null {
  try {
    const redirect = new URL(authorizationUrl).searchParams.get('redirect_uri')
    if (!redirect) return null
    const { protocol, host, pathname } = new URL(redirect)
    return protocol === 'http:' ? `${host}${pathname}` : null
  } catch {
    return null
  }
}

/** Why a pasted address can't be the one that finishes sign-in; null when it can be. */
export function callbackProblem(pasted: string, address: string | null): string | null {
  let url: URL
  try { url = new URL(pasted.trim()) } catch { return 'Paste the whole address, starting with http://' }
  if (address && `${url.host}${url.pathname}` !== address) return `That’s a different page. The address starts with ${address.split('/')[0]}`
  if (!url.searchParams.get('code') || !url.searchParams.get('state')) return 'Part of the address is missing. Copy all of it, to the very end.'
  return null
}

/** A picture of the page people land on after approving: it looks broken, and its address is what Overlay needs. */
export function CallbackAddressGuide({ address }: { address: string }) {
  return <figure role="img" aria-label={`A browser page that says the site can’t be reached. Its address, starting with ${address}, is highlighted: copy all of it.`} className="overflow-hidden rounded-lg border border-(--border) bg-(--surface-elevated) select-none">
    <div aria-hidden className="flex items-center gap-2 bg-(--surface-muted) px-2.5 py-2 text-muted-foreground">
      <ArrowLeft size={13} className="shrink-0" /><ArrowRight size={13} className="shrink-0 opacity-40" /><RotateCw size={12} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate rounded-full bg-(--surface-elevated) px-3 py-1 text-xs text-foreground ring-2 ring-(--foreground)">
        {address}<span className="text-muted-foreground">?code=Xk29…&amp;state=8fQ…</span>
      </span>
    </div>
    <div aria-hidden className="flex flex-col items-center gap-1 px-4 pb-4 text-center">
      <span className="mb-2 flex flex-col items-center text-xs font-medium text-foreground"><span className="-mt-1 mb-1 h-4 w-px bg-(--foreground)" />Copy this whole address</span>
      <span className="text-sm text-muted-foreground">This site can’t be reached</span>
      <span className="text-xs text-(--muted-light)">{address.split(/[:/]/)[0]} refused to connect.</span>
    </div>
  </figure>
}
