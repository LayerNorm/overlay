import Image from 'next/image'

/** The apps setup shows before the connector catalog has loaded, each with its current logo in `public/assets/svg/apps`. */
const LOCAL = new Set(['gmail', 'googlecalendar', 'googledrive', 'slack', 'notion', 'github', 'linear'])

/** An app's own logo in its full colors, on the white tile that keeps dark marks visible in dark mode. */
export function AppLogo({ slug, logoUrl, size = 20 }: { slug: string; logoUrl?: string | null; size?: number }) {
  const src = LOCAL.has(slug) ? `/assets/svg/apps/${slug}.svg` : logoUrl
  return (
    <span className="grid size-full place-items-center rounded-[inherit] bg-white">
      {src ? <Image src={src} alt="" width={size} height={size} unoptimized className="block object-contain" style={{ width: size, height: size }} /> : null}
    </span>
  )
}
