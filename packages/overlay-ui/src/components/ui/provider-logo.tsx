import { cn } from '../../utils/cn'
import { canonicalLogoProvider, PROVIDER_MARKS } from './provider-marks'

export function providerLabel(provider: string): string {
  const labels: Record<string, string> = {
    google: 'Google', xai: 'xAI', spacexai: 'xAI', moonshotai: 'Moonshot AI',
    minimax: 'MiniMax', alibaba: 'Alibaba', qwen: 'Alibaba', klingai: 'Kling AI',
  }
  return labels[provider] ?? PROVIDER_MARKS[canonicalLogoProvider(provider)]?.label
    ?? provider.replace(/[-_]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function hasProviderLogo(provider: string): boolean {
  return canonicalLogoProvider(provider) in PROVIDER_MARKS
}

export function ProviderLogo({
  provider,
  size = 16,
  className,
}: {
  provider: string
  size?: number
  className?: string
}) {
  const mark = PROVIDER_MARKS[canonicalLogoProvider(provider)]
  if (!mark) {
    const initial = providerLabel(provider).trim().charAt(0).toUpperCase() || '?'
    return (
      <span
        data-slot="provider-logo"
        data-provider={provider}
        aria-hidden="true"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }}
        className={cn('inline-flex shrink-0 items-center justify-center rounded-[4px] bg-current/12 font-semibold leading-none', className)}
      >
        {initial}
      </span>
    )
  }
  return (
    <svg
      data-slot="provider-logo"
      data-provider={provider}
      width={size}
      height={size}
      viewBox={mark.viewBox ?? '0 0 24 24'}
      fill="currentColor"
      fillRule={mark.fillRule ?? 'evenodd'}
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      {mark.paths.map((path, index) => (
        <path key={index} d={path.d} opacity={path.opacity} />
      ))}
    </svg>
  )
}
