"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useDesktopBridge } from "@/components/desktop/DesktopProvider";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@overlay/ui/primitives";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useLiveWorkspaceBilling } from "@/hooks/use-billing";
import { onboardingThread, type OnboardingSession, type OnboardingSessionResponse } from "@/shared/onboarding/session";
import { useLeaveToAgents } from "@/hooks/use-leave-to-agents";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { OnboardingHandoff } from "@/components/providers/OnboardingHandoff";
import { agentThreadHref } from "@/components/layout/sidebar-nav";
import { OnboardingDots } from "./OnboardingDots";
import { OnboardingIntro } from "./OnboardingIntro";
import { resumesDesktopTeam } from "./desktop/desktop-setup-state";
import { DesktopOnboarding } from "./desktop/DesktopOnboarding";
import { requestOnboarding, skipOnboarding } from "./onboarding-client";
import styles from "./onboarding.module.css";
import { trackOnboarding } from "./onboarding-analytics";
import { enableChecklist } from "./onboarding-checklist-state";

const OnboardingConversation = dynamic(
  () => import("./OnboardingConversation").then((mod) => ({ default: mod.OnboardingConversation })),
  { loading: () => <OnboardingDots /> },
);
const OnboardingStory = dynamic(
  () => import("./story/OnboardingStory").then((mod) => ({ default: mod.OnboardingStory })),
  { loading: () => <OnboardingDots /> },
);

type ShellProps = { sidebar: ReactNode; children: ReactNode };

export function OnboardingShell(props: ShellProps) {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const desktop = useDesktopBridge();
  const search = useSearchParams();
  const path = usePathname();
  // The desktop's floating question card is only the card, over other apps.
  if (desktop?.info.surface === "panel" && /\/attention$/.test(path ?? ""))
    return <main data-desktop-panel className="min-w-0 flex-1">{props.children}</main>;
  if (
    desktop &&
    (desktop.info.surface === "panel" || search?.get("surface") === "panel") &&
    /\/(chat|notes)$/.test(path ?? "")
  )
    return (
      <main
        data-desktop-panel
        className="app-main min-w-0 flex-1 overflow-hidden rounded-xl border bg-background pt-8"
      >
        <div
          data-desktop-drag
          className="fixed inset-x-0 top-0 h-8 border-b bg-background"
        />
        {props.children}
      </main>
    );
  if (!user || !activeWorkspaceId)
    return (
      <>
        {props.sidebar}
        <main className="app-main min-w-0 flex-1 overflow-hidden pt-14 md:pt-0">
          {props.children}
        </main>
      </>
    );
  return (
    <AuthenticatedOnboardingShell
      key={`${user.id}:${activeWorkspaceId}`}
      {...props}
      workspaceId={activeWorkspaceId}
    />
  );
}

function AuthenticatedOnboardingShell({
  sidebar,
  children,
  workspaceId,
}: ShellProps & { workspaceId: string }) {
  const router = useRouter();
  const billingSummary = useLiveWorkspaceBilling(workspaceId);
  const { activeWorkspace, workspaces } = useWorkspace();
  const personalId = workspaces.find((item) => item.kind === "personal")?.id ?? workspaceId;
  const buildWorkspaceHref = useWorkspaceHref();
  const pathname = usePathname();
  const [result, setResult] = useState<OnboardingSessionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [bypass, setBypass] = useState(false);
  const [intro, setIntro] = useState(false);
  const [active, setActive] = useState(false);
  const [handoff, setHandoff] = useState<{ view: OnboardingSession; finished: OnboardingSession } | null>(null);
  // New desktop accounts finish in setup without starting the web conversation. The app's
  // preload exposes its bridge before the page runs, so this is known before the bridge's handshake finishes.
  const [desktopApp] = useState(() => typeof window !== "undefined" && "overlayDesktop" in window);
  const { user } = useAuth();
  const userId = user?.id;
  const [desktopSetup, setDesktopSetup] = useState(false);
  const conversation = useRef<HTMLDivElement>(null);
  const dismissIntro = useCallback(() => setIntro(false), []);
  const revealed = !bypass && (!result || desktopSetup || (active && !result.completed)) ? 'hidden' : handoff ? 'handoff' : 'open';
  const leave = useLeaveToAgents(router, pathname, revealed);
  const skip = useCallback(() => {
    enableChecklist(workspaceId, false);
    // Setup can cover any page, so skipping opens the default one, as finishing does.
    leave(buildWorkspaceHref(workspaceId, "/app/agents"));
    // If saving fails, still open the workspace for this visit; setup resumes next time.
    void skipOnboarding(workspaceId).then(
      () => {
        setActive(false);
      },
      () => setBypass(true),
    );
  }, [buildWorkspaceHref, leave, workspaceId]);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      let next = await requestOnboarding(workspaceId, undefined, abort.signal);
      if (desktopApp && !next.completed && !next.session && (next.desktopSetup ||
          (userId && resumesDesktopTeam(userId, workspaceId)))) {
        if (!abort.signal.aborted) { setDesktopSetup(true); setResult(next); }
        return;
      }
      if (!next.completed) {
        void import("./story/OnboardingStory");
        const fresh = !next.session;
        next = await requestOnboarding(
          workspaceId,
          { action: "start" },
          abort.signal,
        );
        if (!abort.signal.aborted) {
          setActive(true);
          // The story opens with its own entrance; earlier flows show the lockup first.
          setIntro(fresh && next.session?.flowVersion !== 5);
          if (fresh) trackOnboarding("onboarding_started", { flow: next.session?.flowVersion ?? 0 });
        }
      }
      if (!abort.signal.aborted) setResult(next);
    })().catch((value) => {
      if (!abort.signal.aborted)
        setError(
          value instanceof Error ? value.message : "Could not load onboarding.",
        );
    });
    return () => abort.abort();
  }, [workspaceId, retry, desktopApp, userId]);
  const openChat = useCallback((session: OnboardingSession, replace = false) => {
    const thread = onboardingThread(session);
    const href = agentThreadHref(buildWorkspaceHref(workspaceId, "/app/agents", thread.scope), thread.agentId, thread.conversationId, thread.scope);
    if (replace) router.replace(href);
    else leave(href);
  }, [buildWorkspaceHref, leave, router, workspaceId]);
  // Both ways out of setup lead here, as does a task that started before the last page could finish.
  const finishedFlow = result?.completed ? result.session?.flowVersion : undefined;
  useEffect(() => {
    if ((finishedFlow ?? 0) >= 4) enableChecklist(workspaceId, Boolean(result?.session?.taskConversationId));
  }, [finishedFlow, result?.session?.taskConversationId, workspaceId]);
  const finishHandoff = useCallback(() => setHandoff(null), []);
  const updateResult = (next: OnboardingSessionResponse) => {
    // The story ends on Work, where the first task is (running, or saved for later on Free).
    if (next.completed && next.session?.flowVersion === 5) {
      const started = Boolean(next.session.taskConversationId);
      const name = next.session.profile.name;
      setActive(false);
      setResult(next);
      leave(buildWorkspaceHref(workspaceId, "/app/work"));
      toast(started ? `I’m on it, ${name}. I’ll message you in Agents if I need anything.` : "Your first task is saved on Work. Start it whenever you’re ready.");
      return;
    }
    if (next.completed && next.session) {
      setHandoff({ view: result?.session ?? next.session, finished: next.session });
      setActive(false);
      openChat(next.session);
    }
    setResult(next);
  };
  const billingRecovery = pathname?.endsWith('/settings') && result?.session?.step === 'task';
  const locked = !bypass && !billingRecovery && (!result || desktopSetup || (active && !result.completed) || Boolean(handoff));
  const visibleSession = handoff?.view ?? result?.session;
  const showConversation =
    !bypass && !billingRecovery && billingSummary && visibleSession && (active || Boolean(handoff));
  return (
    <>
      <div
        className={styles.chrome}
        data-hidden={locked}
        inert={locked}
        aria-hidden={locked}
      >
        {sidebar}
      </div>
      <main
        data-onboarding-locked={locked}
        className={`app-main ${styles.main} ${locked ? "" : "pt-14 md:pt-0"}`}
      >
        {desktopSetup && !bypass && user ? (
          <DesktopOnboarding
            userId={user.id}
            userName={[user.firstName, user.lastName].filter(Boolean).join(" ")}
            personalWorkspaceId={personalId}
          />
        ) : !bypass && (!result || (active && !result.completed && !billingSummary)) ? (
          <div className="flex h-full items-center justify-center px-6">
            <div className="max-w-sm space-y-4 text-center">
              {error || billingSummary === null ? (
                <>
                  <p role="alert" className="text-sm text-muted-foreground">
                    {error ?? 'Workspace billing is unavailable. Please reload and try again.'}
                  </p>
                  <div className="flex justify-center gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setRetry((value) => value + 1)}
                    >
                      Retry
                    </Button>
                    <Button variant="ghost" onClick={() => setBypass(true)}>
                      Open workspace
                    </Button>
                  </div>
                </>
              ) : (
                <OnboardingDots />
              )}
            </div>
          </div>
        ) : showConversation && visibleSession ? (
          <div
            ref={conversation}
            className={`${styles.conversation} ${handoff ? "relative z-10 bg-background" : ""}`}
            data-hidden={intro}
            inert={intro || Boolean(handoff)}
          >
            {visibleSession.flowVersion === 5 ? <OnboardingStory
              session={visibleSession}
              billingSummary={billingSummary!}
              personal={activeWorkspace?.kind === 'personal'}
              workspaceName={activeWorkspace?.name ?? visibleSession.workspaceContext?.workspaceName ?? 'Your workspace'}
              onChange={updateResult}
              onSkip={skip}
            /> : <OnboardingConversation
              session={visibleSession}
              billingSummary={billingSummary!}
              personal={activeWorkspace?.kind === 'personal'}
              workspaceName={activeWorkspace?.name ?? visibleSession.workspaceContext?.workspaceName ?? 'Your workspace'}
              onChange={updateResult}
              onSkip={skip}
            />}
          </div>
        ) : null}
        {(!locked && (bypass || result)) || handoff ? <OnboardingHandoff pending={handoff ? { conversationId: onboardingThread(handoff.finished).conversationId, onReady: finishHandoff, onConversationMissing: () => openChat(handoff.finished, true) } : null}>
          {children}
        </OnboardingHandoff> : null}
        {intro && !billingRecovery && billingSummary ? <OnboardingIntro onDone={dismissIntro} /> : null}
      </main>
    </>
  );
}
