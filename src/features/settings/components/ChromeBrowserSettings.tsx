"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@overlay/ui/primitives";
import { SettingsGroup, SettingsToggle } from "@overlay/modules-react/settings";
import type { ChromeBrowserStatus } from "@overlay/chrome-bridge";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { connectChromeBrowser, disconnectChromeBrowser } from "@/components/chrome/chrome-browser-connection";
import { useCurrentTabSharing } from "@/components/chrome/CurrentTabChip";
import { setCurrentTabSharing } from "@/components/chrome/current-tab-store";
import { chromeBrowser } from "@/components/chrome/chrome-extension";
import { overlayAppClient } from "@/shared/app/overlay-app-client";
import { DesktopRow, DesktopSection } from "./DesktopSettingsParts";

const STATUS_POLL_MS = 5_000;
const deps = { api: overlayAppClient.agentEnvironments, bridge: chromeBrowser };

function CurrentTabSettings() {
  const sharing = useCurrentTabSharing();
  return (
    <DesktopSection
      title="Current tab"
      description="Lets agents know which tab is open beside this panel. The message box shows what will be shared, and you can remove it before sending."
    >
      <SettingsGroup>
        <DesktopRow
          title="Share the tab I’m on"
          description="Shares its title and address in your own chats and one-to-one agent threads, never in shared conversations. Page text is shared only when you add it."
          control={
            <SettingsToggle
              checked={sharing}
              onChange={() => setCurrentTabSharing(!sharing)}
              aria-label="Share the tab I’m on"
            />
          }
        />
      </SettingsGroup>
    </DesktopSection>
  );
}

/** Settings → Browser, only inside the Chrome side panel: whether agents may use this Chrome, and its sites. */
export function ChromeBrowserSettings() {
  const { activeWorkspaceId, workspaces } = useWorkspace();
  const [status, setStatus] = useState<ChromeBrowserStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const refresh = () => chromeBrowser.status().then(
      (next) => { if (live) setStatus(next); },
      () => { if (live) setError((current) => current || "The Overlay extension did not answer. Update it, then reopen this panel."); },
    );
    void refresh();
    const timer = window.setInterval(() => void refresh(), STATUS_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);

  const run = useCallback(async (action: () => Promise<ChromeBrowserStatus>) => {
    setBusy(true);
    setError("");
    try {
      setStatus(await action());
    } catch (value) {
      setError(value instanceof Error ? value.message : "Could not change this browser.");
      await chromeBrowser.status().then(setStatus, () => undefined);
    } finally {
      setBusy(false);
    }
  }, []);

  const browser = status?.browser;
  const enabled = browser?.state === "on";
  const elsewhere = enabled && activeWorkspaceId !== null && browser.workspaceId !== activeWorkspaceId;
  const workspaceName = workspaces.find((workspace) => workspace.id === (enabled ? browser.workspaceId : activeWorkspaceId))?.name;
  const toggle = () => {
    if (browser?.state === "on") return void run(() => disconnectChromeBrowser(deps, browser));
    if (activeWorkspaceId) void run(() => connectChromeBrowser({ ...deps, workspaceId: activeWorkspaceId }));
  };
  const description = busy || browser?.state === "connecting" ? (enabled ? "Turning off…" : "Connecting…")
    : elsewhere ? `Connected to ${workspaceName ?? "another workspace"}, not this workspace. Turn it off, then on again, to use it here.`
    : enabled ? (browser.online ? `Connected to ${workspaceName ?? "this workspace"}` : "Reconnecting…")
    : browser?.state === "off" && browser.error ? browser.error : workspaceName ? `Off. Turning it on connects it to ${workspaceName}.` : "Off";

  return (
    <div className="flex flex-col gap-6">
      <DesktopSection
        title="This browser"
        description="Agents you start on any device can use this Chrome, with your sign-ins. They work in their own tabs, ask before each new site, and never type passwords or payment details. Only you can use it."
      >
        <SettingsGroup>
          <DesktopRow
            title="Let agents use this browser"
            description={description}
            control={
              <SettingsToggle
                checked={enabled}
                disabled={busy || !status || browser?.state === "connecting" || (!enabled && !activeWorkspaceId)}
                onChange={toggle}
                aria-label="Let agents use this browser"
              />
            }
          />
        </SettingsGroup>
        {error ? <p role="alert" className="px-1 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
      </DesktopSection>
      <CurrentTabSettings />
      {status && status.sites.length > 0 ? (
        <DesktopSection title="Sites" description="Sites you allowed or blocked when an agent asked. Remove one to be asked again.">
          <SettingsGroup>
            {status.sites.map(({ site, access }) => (
              <DesktopRow
                key={site}
                title={<span className="break-all">{site}</span>}
                description={access === "allow" ? "Always allowed" : "Blocked"}
                control={
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remove ${site}`}
                    onClick={() => void run(() => chromeBrowser.removeSite(site))}
                  >
                    Remove
                  </Button>
                }
              />
            ))}
          </SettingsGroup>
        </DesktopSection>
      ) : null}
    </div>
  );
}
