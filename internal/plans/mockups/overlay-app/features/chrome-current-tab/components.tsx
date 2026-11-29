"use client";

import { useEffect, useState } from "react";
import { Globe, X } from "lucide-react";
import { Button } from "@overlay/ui/primitives";

type SharedTab = { title: string; host: string; withText: boolean };

/**
 * Proposed: the tab beside the side panel, shared with the next message. `chrome-current-tab.html` plays the
 * extension, sending the current tab (or null when nothing is shared) and hearing when it is removed.
 */
export function CurrentTabChip() {
  const [tab, setTab] = useState<SharedTab | null>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === window.parent && event.data?.mockup === "current-tab") setTab(event.data.tab);
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ mockup: "current-tab-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (!tab) return null;
  return (
    <div className="mb-2 flex min-w-0">
      <div className="flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-(--surface-subtle) pl-2.5 pr-1 text-xs text-(--foreground)">
        <Globe size={12} strokeWidth={1.75} className="shrink-0 text-(--muted)" aria-hidden />
        <span className="min-w-0 truncate font-medium">{tab.title}</span>
        <span className="shrink-0 text-(--muted-light)">{tab.withText ? "with page text" : tab.host}</span>
        <Button
          variant="ghost"
          size="icon"
          type="button"
          aria-label="Don’t share this tab"
          className="h-5 w-5 shrink-0 rounded-full p-0 text-(--muted) hover:bg-(--border) hover:text-(--foreground)"
          onClick={() => window.parent.postMessage({ mockup: "current-tab-removed" }, "*")}
        >
          <X size={11} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}
