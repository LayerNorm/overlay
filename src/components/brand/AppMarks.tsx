import { GITHUB_PATH, SLACK_PATH } from '@/shared/brand/app-marks'

/** Monochrome app marks in currentColor, so they sit in the muted chrome the way Lucide icons do. */
export function SlackMark({ size = 12, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}><path d={SLACK_PATH} /></svg>
}

export function GitHubMark({ size = 12, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}><path d={GITHUB_PATH} /></svg>
}
