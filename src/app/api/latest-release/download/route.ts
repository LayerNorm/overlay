import { logger } from '@/server/observability/logger'
import { connection, NextResponse } from "next/server";
import { fetchLatestReleaseInfo } from "@/shared/web/latest-release";
import { areOfficialDesktopDownloadsEnabled } from '@/server/releases/desktop-download-policy'

const DOWNLOADS_FROZEN_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  'Retry-After': '3600',
} as const

export async function GET() {
  // Only the release lookup is cached. Saving this redirect too kept sending people to the old installer.
  await connection()

  if (!areOfficialDesktopDownloadsEnabled()) {
    return NextResponse.json(
      { error: 'Desktop downloads are temporarily unavailable' },
      { status: 503, headers: DOWNLOADS_FROZEN_HEADERS }
    )
  }

  try {
    const { downloadUrl } = await fetchLatestReleaseInfo();
    const response = NextResponse.redirect(downloadUrl, 307);

    response.headers.set("Cache-Control", "no-store");

    return response;
  } catch (error) {
    logger.error("Failed to redirect latest release download:", error);
    return NextResponse.json(
      { error: "Failed to fetch latest release download" },
      { status: 500 }
    );
  }
}
