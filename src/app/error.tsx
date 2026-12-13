"use client";
import { ReloadOverlay } from './_components/ReloadOverlay'
import { useEffect } from "react";

export default function Error({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    console.error("[Page Error]", error);
  }, [error]);

  return <ReloadOverlay />
}
