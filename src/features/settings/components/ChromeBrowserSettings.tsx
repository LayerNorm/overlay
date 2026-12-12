"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@overlay/ui/primitives";
import { SettingsGroup, SettingsToggle } from "@overlay/modules-react/settings";
import type { ChromeBrowserStatus } from "@overlay/chrome-bridge";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { CONNECT_LOCK, connectChromeBrowser, disconnectChromeBrowser } from "@/components/chrome/chrome-browser-connection";
import { useCurrentTabSharing } from "@/components/chrome/CurrentTabChip";
import { ensureTabConsent, setCurrentTabSharing } from "@/components/chrome/current-tab-store";
import { chromeBrowser, chromeConsent } from "@/components/chrome/chrome-extension";
import { overlayAppClient } from "@/shared/app/overlay-app-client";
import { DesktopRow, DesktopSection } from "./DesktopSettingsParts";

const STATUS_POLL_MS = 5_000;
const deps = { api: overlayAppClient.agentEnvironments, bridge: chromeBrowser };

function CurrentTabSettings({ consented, onConsent }: { consented: boolean; onConsent: (agreed: boolean) => void }) {
  const sharing = useCurrentTabSharing() && consented;
  const toggle = async () => {
    if (sharing) return setCurrentTabSharing(false);
    const agreed = await ensureTabConsent(chromeConsent);
    onConsent(agreed);
    if (agreed) setCurrentTabSharing(true);
  };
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
              onChange={() => void toggle().catch(() => undefined)}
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
  const [consented, setConsented] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const refresh = () => Promise.all([chromeBrowser.status(), chromeConsent.status()]).then(
      ([next, agreed]) => {
        if (!live) return;
        setStatus(next);
        setConsented(agreed);
      },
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
    if (!activeWorkspaceId) return;
    void run(async () => {
      const agreed = await ensureTabConsent(chromeConsent);
      setConsented(agreed);
      if (!agreed) return await chromeBrowser.status();
      return await navigator.locks.request(CONNECT_LOCK, async () => {
        // Agreeing may have connected it already.
        const current = await chromeBrowser.status();
        return current.browser.state === "on" ? current : await connectChromeBrowser({ ...deps, workspaceId: activeWorkspaceId });
      });
    });
  };
  const toggleReading = () => void run(async () => {
    if (!consented) {
      setConsented(await ensureTabConsent(chromeConsent));
      return await chromeBrowser.status();
    }
    // The extension stops at once, then the browser is removed on the server.
    setConsented(await chromeConsent.revoke());
    return browser?.state === "on" ? await disconnectChromeBrowser(deps, browser, false) : await chromeBrowser.status();
  });
  const description = busy || browser?.state === "connecting" ? (enabled ? "Turning off…" : "Connecting…")
    : elsewhere ? `Connected to ${workspaceName ?? "another workspace"}, not this workspace. Turn it off, then on again, to use it here.`
    : enabled ? (browser.online ? `Connected to ${workspaceName ?? "this workspace"}` : "Reconnecting…")
    : browser?.state === "off" && browser.error ? browser.error : workspaceName ? `Off. Turning it on connects it to ${workspaceName}.` : "Off";

  return (
    <div className="flex flex-col gap-6">
      <DesktopSection
        title="Privacy"
        description="Controls everything Overlay can read in Chrome. Turning it on shows what can be shared and asks you to agree."
      >
        <SettingsGroup>
          <DesktopRow
            title="Let Overlay read your tabs"
            description="Off stops tab sharing, Add this page and agents using this browser."
            control={
              <SettingsToggle
                checked={consented === true}
                disabled={busy || consented === null}
                onChange={toggleReading}
                aria-label="Let Overlay read your tabs"
              />
            }
          />
        </SettingsGroup>
      </DesktopSection>
      <DesktopSection
        title="This browser"
        description="Agents you start on any device can use this Chrome, with your sign-ins. They work in their own tabs, or in the tab you’re on when you ask about it. They can see pages, ask before each new site, and can’t type in fields Overlay recognizes as password, code or payment fields. Only you can use it."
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
      <CurrentTabSettings consented={consented === true} onConsent={setConsented} />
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
