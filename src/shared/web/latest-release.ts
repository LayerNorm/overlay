/** Signed DMGs ship as this repository's GitHub Releases. Only desktop releases are marked latest. */
export const GITHUB_REPO = "LayerNorm/overlay";
export const CACHE_DURATION = 600; // 10 minutes in seconds
export const LATEST_RELEASE_DOWNLOAD_PATH = "/api/latest-release/download";
/** The desktop download page. */
export const DESKTOP_DOWNLOAD_PATH = "/download";
/** The download page, starting the download as it opens. Download buttons on other pages link here. */
export const DESKTOP_DOWNLOAD_START_PATH = "/download?start=1";

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface GitHubRelease {
  tag_name: string;
  name: string;
  published_at: string;
  assets?: GitHubReleaseAsset[];
}

export interface LatestReleaseInfo {
  version: string;
  downloadUrl: string;
  releaseName: string;
  publishedAt: string;
  /** The installer's file name, as it lands in the Downloads folder. */
  fileName: string;
  sizeBytes: number | null;
  /** The Windows and Linux installers, when this release has them. */
  windowsUrl: string | null;
  linuxUrl: string | null;
}

function assetUrl(release: GitHubRelease, suffix: string): string | null {
  return release.assets?.find((asset) => asset.name.endsWith(suffix))?.browser_download_url ?? null;
}

export async function fetchLatestReleaseInfo(): Promise<LatestReleaseInfo> {
  const response = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    {
      headers: {
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "overlay-landing",
      },
      next: { revalidate: CACHE_DURATION },
    }
  );

  if (!response.ok) {
    throw new Error(`GitHub API error: ${response.status}`);
  }

  const release = (await response.json()) as GitHubRelease;
  const dmgAsset = release.assets?.find((asset) => asset.name.endsWith(".dmg"));

  if (!dmgAsset) {
    throw new Error("No DMG file found in latest release");
  }

  return {
    // "desktop-v0.7.1" is shown as a plain version.
    version: release.tag_name.replace(/^desktop-/, ""),
    downloadUrl: dmgAsset.browser_download_url,
    releaseName: release.name,
    publishedAt: release.published_at,
    fileName: dmgAsset.name,
    windowsUrl: assetUrl(release, "-windows-x64.exe"),
    linuxUrl: assetUrl(release, "-linux-amd64.deb"),
    sizeBytes: typeof dmgAsset.size === "number" ? dmgAsset.size : null,
  };
}
