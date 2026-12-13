"use client";
import { ReloadOverlay } from './_components/ReloadOverlay'
import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

function errorReportingEnabled(): boolean {
  const value = process.env.NEXT_PUBLIC_OVERLAY_FEATURE_ERROR_REPORTING;
  return !["0", "false", "no", "off"].includes((value ?? "").trim().toLowerCase());
}

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    if (!errorReportingEnabled()) return;
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en" style={{ colorScheme: 'light dark' }}>
      <body style={{ margin: 0 }}>
        <ReloadOverlay />
      </body>
    </html>
  )
}
