'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, BookOpen, Check, Copy, Cpu, FileCheck, Shield } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import { useAuth } from '@/contexts/AuthContext'
import { AppleMark } from '@/features/marketing/landing/AppleMark'
import { GithubMark } from '@/features/marketing/landing/GithubMark'
import { MarketingPageHead, StaticMarketingShell } from '@/features/marketing/components/StaticMarketingShell'
import { useVisitorPlatform } from '@/features/marketing/lib/visitor-platform'
import { getMarketingAppHref } from '@/shared/marketing/marketing'
import { DESKTOP_DOWNLOAD_PATH, LATEST_RELEASE_DOWNLOAD_PATH, type LatestReleaseInfo } from '@/shared/web/latest-release'

const RELEASES_URL = 'https://github.com/LayerNorm/overlay/releases'
const DESKTOP_SOURCE_URL = 'https://github.com/LayerNorm/overlay/tree/main/apps/desktop'
const REQUIREMENT = 'Apple silicon (M1 or later)'

export type DesktopDownloadPageProps = {
  downloadsEnabled: boolean
  release: LatestReleaseInfo | null
  releaseError: string | null
}

function formatPublishedAt(iso: string | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/** "Version 0.3.0 · November 17, 2026 · Apple silicon (M1 or later) · 131 MB". */
export function releaseLine(release: LatestReleaseInfo, withSize: boolean): string {
  const size = withSize && release.sizeBytes ? `${Math.round(release.sizeBytes / 1_000_000)} MB` : null
  return [`Version ${release.version.replace(/^v/, '')}`, formatPublishedAt(release.publishedAt), REQUIREMENT, size]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Whether this visit has started a download. It outlives the `?start=1` that a
 * "Download for Mac" button arrives with, which is removed so a reload doesn't
 * download again.
 */
let downloadStarted = false
const startedListeners = new Set<() => void>()
function markDownloadStarted() {
  downloadStarted = true
  for (const listener of startedListeners) listener()
}
function subscribeToStarted(listener: () => void) {
  startedListeners.add(listener)
  return () => {
    startedListeners.delete(listener)
  }
}

function ExternalButton({ href, primary = false, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <a className={primary ? 'btn primary' : 'btn ghost'} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

const ReleaseNotes = () => (
  <ExternalButton href={`${RELEASES_URL}/latest`}>Release notes <ArrowUpRight className="i" /></ExternalButton>
)

function CopyLinkButton() {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(`${window.location.origin}${DESKTOP_DOWNLOAD_PATH}`).then(() => setCopied(true), () => {})
  }
  return (
    <Button variant="ghost" className={unstyledButton('btn ghost')} type="button" onClick={copy}>
      {copied ? <Check className="i" /> : <Copy className="i" />} {copied ? 'Link copied' : 'Copy download page'}
    </Button>
  )
}

/** The top of the page when a signed build is available. */
function ReleaseHead({ release }: { release: LatestReleaseInfo }) {
  const { isAuthenticated } = useAuth()
  const platform = useVisitorPlatform()
  const started = useSyncExternalStore(subscribeToStarted, () => downloadStarted, () => false)

  // A "Download for Mac" button elsewhere on the site links here with ?start=1.
  useEffect(() => {
    if (platform !== 'mac' || downloadStarted) return
    if (new URLSearchParams(window.location.search).get('start') !== '1') return
    window.history.replaceState(window.history.state, '', DESKTOP_DOWNLOAD_PATH)
    markDownloadStarted()
    window.location.assign(LATEST_RELEASE_DOWNLOAD_PATH)
  }, [platform])

  if (platform === 'windows' || platform === 'linux') {
    const windows = platform === 'windows'
    const current = windows ? release.windowsUrl : release.linuxUrl
    if (current) {
      return (
        <MarketingPageHead
          label="Desktop"
          title={windows ? 'Overlay for Windows' : 'Overlay for Linux'}
          lead="Run agents on your own computer, in the folders you choose."
        >
          <div className="actions">
            <a className="btn primary" href={current}>{windows ? 'Download for Windows' : 'Download for Linux'}</a>
            <ReleaseNotes />
          </div>
          <p className="meta-line">Version {release.version.replace(/^v/, '')} · {windows ? 'Windows x64 · Windows may show a warning the first time you install it' : 'Debian or Ubuntu x64 · Needs an unlocked desktop keyring'}</p>
        </MarketingPageHead>
      )
    }
    return (
      <MarketingPageHead
        label="Desktop preview"
        title={windows ? 'Overlay for Windows' : 'Overlay for Linux'}
        lead={windows
          ? 'Use your cloud workspace on Windows x64. This preview is unsigned, so Windows SmartScreen may show a warning.'
          : 'Use your cloud workspace on Debian or Ubuntu x64. Sign-in requires an unlocked desktop keyring.'}
      >
        <div className="actions">
          <a className="btn primary" href={windows ? windowsDownload : linuxDownload}>{windows ? 'Download EXE' : 'Download DEB'}</a>
          <ExternalButton href={previewNotes}>Verify download <FileCheck className="i" /></ExternalButton>
        </div>
        <p className="meta-line">Version {previewVersion} · Manual updates · Local agents require a Mac</p>
      </MarketingPageHead>
    )
  }
  if (platform !== 'mac') {
    return (
      <MarketingPageHead
        label="Desktop"
        title="Overlay Desktop"
        lead="Open your workspace in a dedicated app. Choose your platform below or keep working in your browser."
      >
        <div className="actions">
          <Link className="btn ghost" href={getMarketingAppHref(isAuthenticated)}>Open in browser <ArrowRight className="i go" /></Link>
          <CopyLinkButton />
        </div>
      </MarketingPageHead>
    )
  }

  return (
    <MarketingPageHead
      label="Desktop"
      title={started ? 'Your download has started' : 'Overlay for Mac'}
      lead={started ? (
        <><span className="file">{release.fileName}</span> is on its way to your Downloads folder. Three steps and you’re in.</>
      ) : 'Run agents on your own computer, in the folders and apps you choose.'}
    >
      <div className="actions">
        <a className={started ? 'btn ghost' : 'btn primary'} href={LATEST_RELEASE_DOWNLOAD_PATH} onClick={markDownloadStarted}>
          <AppleMark /> {started ? 'Download again' : 'Download for Mac'}
        </a>
        <ReleaseNotes />
      </div>
      <p className="meta-line">{releaseLine(release, true)}</p>
    </MarketingPageHead>
  )
}

/** The top of the page when no signed build can be offered. */
function UnavailableHead({ downloadsEnabled, releaseError, loading }: { downloadsEnabled: boolean; releaseError: string | null; loading: boolean }) {
  return (
    <MarketingPageHead
      label="Desktop"
      title="Overlay for Mac"
      lead="Run agents on your own computer, in the folders and apps you choose."
    >
      {loading ? (
        <p className="meta-line" role="status">Loading the latest release…</p>
      ) : !downloadsEnabled ? (
        <>
          <p className="body">This site doesn’t offer a signed build. The source is public, and you can build the app yourself.</p>
          <div className="actions">
            <ExternalButton href={DESKTOP_SOURCE_URL} primary><GithubMark /> View source</ExternalButton>
            <ExternalButton href={`${DESKTOP_SOURCE_URL}#readme`}><BookOpen className="i" /> Read me</ExternalButton>
          </div>
        </>
      ) : (
        <>
          <p className="body">
            A signed build could not be loaded right now{releaseError ? ` (${releaseError})` : ''}. Try again later, or install from source.
          </p>
          <div className="actions">
            <ExternalButton href={RELEASES_URL} primary>GitHub Releases <ArrowUpRight className="i" /></ExternalButton>
            <ExternalButton href={DESKTOP_SOURCE_URL}><GithubMark /> Build from source</ExternalButton>
          </div>
        </>
      )}
    </MarketingPageHead>
  )
}

const previewVersion = '0.13.1-preview.1'
const previewTag = `desktop-v${previewVersion}`
const previewRoot = `${RELEASES_URL}/download/${previewTag}/Overlay-${previewVersion}`

const windowsDownload = `${previewRoot}-windows-x64.exe`
const linuxDownload = `${previewRoot}-linux-amd64.deb`
const previewNotes = `${RELEASES_URL}/tag/${previewTag}`

function PlatformDownloads({ release }: { release: LatestReleaseInfo | null }) {
  const platform = useVisitorPlatform()
  const current = Boolean(release?.windowsUrl && release.linuxUrl)
  return (
    <section className="sec">
      <div className="head">
        <h2 className="h2">Choose your download</h2>
        <p className="lead">{current
          ? 'Run agents on your own computer and get updates automatically. Agents can also use your screen and other apps on Mac.'
          : 'Windows and Linux previews support cloud workspaces. Install updates manually. Local agents and private threads are available on Mac.'}</p>
      </div>
      <div className="grid3 downloads">
        <div className="cell">
          <h3 className="h3">macOS</h3>
          <p className="body">Apple silicon · M1 or later</p>
          <div className="actions left">
            <a className="btn ghost" href={release ? LATEST_RELEASE_DOWNLOAD_PATH : `${RELEASES_URL}/latest`}><AppleMark /> {release ? 'Download DMG' : 'Mac releases'}</a>
          </div>
        </div>
        <div className="cell">
          <h3 className="h3">{current ? 'Windows' : 'Windows · Preview'}</h3>
          <p className="body">Windows x64. This installer is unsigned and may trigger a SmartScreen warning.</p>
          <div className="actions left">
            <a className={platform === 'windows' ? 'btn primary' : 'btn ghost'} href={release?.windowsUrl ?? windowsDownload}>Download EXE</a>
          </div>
        </div>
        <div className="cell">
          <h3 className="h3">{current ? 'Linux' : 'Linux · Preview'}</h3>
          <p className="body">Debian or Ubuntu x64. Sign-in requires an unlocked desktop keyring.</p>
          <div className="actions left">
            <a className={platform === 'linux' ? 'btn primary' : 'btn ghost'} href={release?.linuxUrl ?? linuxDownload}>Download DEB</a>
          </div>
        </div>
      </div>
      {current ? null : <p className="meta-line"><a href={previewNotes}>Preview {previewVersion} · Installation, checksums and build provenance <ArrowUpRight className="i" /></a></p>}
    </section>
  )
}

function InstallSteps({ fileName }: { fileName: string }) {
  return (
    <section className="sec">
      <div className="head"><h2 className="h2">Install in three steps</h2></div>
      <div className="grid3">
        <div className="cell">
          <div className="num">01</div>
          <h3 className="h3">Open the download</h3>
          <p className="body">Find <span className="file">{fileName}</span> in your Downloads folder and open it.</p>
        </div>
        <div className="cell">
          <div className="num">02</div>
          <h3 className="h3">Drag Overlay to Applications</h3>
          <p className="body">The disk image shows Overlay next to your Applications folder. Drag it across.</p>
        </div>
        <div className="cell">
          <div className="num">03</div>
          <h3 className="h3">Open Overlay and sign in</h3>
          <p className="body">Sign-in happens in your browser and brings you straight back to the app.</p>
        </div>
      </div>
    </section>
  )
}

function DetailRow({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  const content = <>{icon}{label}<ArrowRight className="i go" /></>
  return href.startsWith('/') ? (
    <Link className="prow" href={href}>{content}</Link>
  ) : (
    <a className="prow" href={href} target="_blank" rel="noopener noreferrer">{content}</a>
  )
}

/** The desktop download page; pass no release while loading. */
export function DesktopDownloadPage({ downloadsEnabled, release, releaseError, loading = false }: DesktopDownloadPageProps & { loading?: boolean }) {
  const platform = useVisitorPlatform()
  const offered = downloadsEnabled && !loading ? release : null
  return (
    <StaticMarketingShell>
      <main>
        {offered
          ? <ReleaseHead release={offered} />
          : <UnavailableHead downloadsEnabled={downloadsEnabled} releaseError={releaseError} loading={loading} />}

        {downloadsEnabled && !loading && <PlatformDownloads release={offered} />}
        {offered && platform === 'mac' ? <InstallSteps fileName={offered.fileName} /> : null}

        <section className="sec">
          <div className="split">
            <div className="head">
              <h2 className="h2">Before you install</h2>
              <p className="lead">Check the requirements, read how your data is handled, or build it yourself.</p>
            </div>
            <div className="pcol">
              <DetailRow href={`${DESKTOP_SOURCE_URL}#readme`} icon={<Cpu className="i" />} label="System requirements" />
              <DetailRow href="/privacy" icon={<Shield className="i" />} label="Privacy policy" />
              <DetailRow href={DESKTOP_SOURCE_URL} icon={<GithubMark />} label="Source repository" />
              {offered ? (
                <DetailRow href={`${RELEASES_URL}/latest`} icon={<FileCheck className="i" />} label="Mac checksums and provenance" />
              ) : null}
            </div>
          </div>
        </section>
      </main>
    </StaticMarketingShell>
  )
}
