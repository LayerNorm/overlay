"use client";
import { Input } from '@overlay/ui/primitives'
import { Loader2 } from 'lucide-react'

import { useState, useEffect } from "react";
import { redirect, useSearchParams } from 'next/navigation'
import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";
import { StageButton, StageScreen, stageField } from "@/components/stage/Stage";
import { ConnectingAppNotice } from "../../_components/AuthPageChrome";
import { AuthDivider, AuthStage } from "../../_components/AuthStage";
import { sanitizeClientAuthRedirect } from "@/shared/auth/auth-redirect";
import {
  persistMobilePkceChallengeFromUrl,
  resolveCodeChallengeForSso,
} from "@/shared/auth/mobile-auth-client";
import { SsoProviderIcon } from "../../_components/useAuthUiOptions";
import { CheckEmailScreen } from "../../_components/EmailVerification";
import { useEmailCodeSignIn } from "../../_components/useEmailCodeSignIn";
import { useEmailPasswordSignIn } from "../../_components/useEmailPasswordSignIn";
import type { ClientAuthUiOptions } from "../../_components/useAuthUiOptions";
import { shouldReuseExistingWebSession } from "@/shared/auth/desktop-auth-handoff";
import { LegalFinePrint } from "@/features/auth/components/LegalFinePrint";
import { SIGN_IN_EMAIL_KEY } from "@/features/auth/components/SignInForm";
import { legalAcceptanceQuery } from "@/shared/legal/legal-documents";

function useClearExistingSession(isDesktopAuth: boolean, forceLogin: boolean) {
  const [sessionCleared, setSessionCleared] = useState(false);
  const [clearingSession, setClearingSession] = useState(false);

  // One-shot session-clear on mount; guarded by clearingSession/sessionCleared.
  // react-doctor-disable-next-line react-doctor/no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    if ((isDesktopAuth || forceLogin) && !sessionCleared && !clearingSession) {
      setClearingSession(true);
      const signOutExisting = async () => {
        try {
          await fetch("/api/auth/sign-out", { method: "POST" });
        } catch (e) {
          console.error("[SignIn] Failed to clear session:", e);
        } finally {
          setSessionCleared(true);
          setClearingSession(false);
        }
      };
      void signOutExisting();
    }
  }, [isDesktopAuth, forceLogin, sessionCleared, clearingSession]);
}

function useRedirectExistingSession({
  authLoading,
  isAuthenticated,
  forceLogin,
  isDesktopAuth,
  redirectUrl,
}: {
  authLoading: boolean;
  isAuthenticated: boolean;
  forceLogin: boolean;
  isDesktopAuth: boolean;
  redirectUrl: string;
}) {
  const shouldRedirect =
    !authLoading && isAuthenticated && !forceLogin && !isDesktopAuth;

  if (shouldRedirect) {
    redirect(redirectUrl);
  }
}

function useSsoSignIn({
  ssoEnabled,
  isDesktopAuth,
  forceLogin,
  redirectUrl,
  searchParams,
}: {
  ssoEnabled: boolean;
  isDesktopAuth: boolean;
  forceLogin: boolean;
  redirectUrl: string;
  searchParams: ReturnType<typeof useSearchParams>;
}) {
  const [ssoLoading, setSsoLoading] = useState<string | null>(null);

  const handleSSO = (provider: string) => {
    if (!ssoEnabled) return;
    setSsoLoading(provider);
    const forceParam = isDesktopAuth || forceLogin ? "&force=true" : "";
    const codeChallenge = resolveCodeChallengeForSso(searchParams);
    const pkceParam = codeChallenge
      ? `&codeChallenge=${encodeURIComponent(codeChallenge)}`
      : "";
    const ssoUrl = `/api/auth/sso/${provider}?redirect=${encodeURIComponent(redirectUrl)}${forceParam}${pkceParam}&${legalAcceptanceQuery()}`;
    window.location.href = ssoUrl;
  };

  return { ssoLoading, handleSSO };
}

type AuthForm = { email: string; loading: boolean; error: string | null }

/** Everyone starts here, with an account or without one; the page never says which. */
function StartScreen({ email, loading, error, redirectUrl, providers, ssoLoading, showEmail, onSso, onEmailChange, onSubmit, onUsePassword }: AuthForm & {
  redirectUrl: string
  providers: ClientAuthUiOptions['ssoProviders']
  ssoLoading: string | null
  showEmail: boolean
  onSso(provider: string): void
  onEmailChange(value: string): void
  onSubmit(): void
  onUsePassword?: () => void
}) {
  const busy = loading || ssoLoading !== null
  return (
    <StageScreen title="Welcome to Overlay" subtitle="Your AI team is ready when you are." error={error} footer={<LegalFinePrint className="" />}>
      <ConnectingAppNotice redirectUrl={redirectUrl} />
      {providers.map((provider) => (
        <StageButton key={provider.id} disabled={busy} onClick={() => onSso(provider.id)}>
          {ssoLoading === provider.id ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <SsoProviderIcon icon={provider.icon} />}{provider.label}
        </StageButton>
      ))}
      {providers.length && showEmail ? <AuthDivider /> : null}
      {showEmail ? <form onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
        <Input type="email" aria-label="Email" autoComplete="email" value={email} onChange={(event) => onEmailChange(event.target.value)} required placeholder="Email address" className={stageField} />
        <StageButton type="submit" variant="primary" disabled={busy}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}Continue with email</StageButton>
      </form> : null}
      {/* A code that can't be sent must not keep out someone with a password. */}
      {error && onUsePassword ? <StageButton variant="ghost" disabled={busy} onClick={onUsePassword}>Use a password instead</StageButton> : null}
    </StageScreen>
  )
}

function PasswordScreen({ email, password, loading, error, canReset, onPasswordChange, onSubmit, onUseCode }: AuthForm & {
  password: string
  canReset: boolean
  onPasswordChange(value: string): void
  onSubmit(event: React.FormEvent): void
  onUseCode?: () => void
}) {
  return (
    <StageScreen title="Enter your password" subtitle={email} error={error}>
      <form onSubmit={onSubmit}>
        {/* Lets a password manager match the account. */}
        <Input type="email" name="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <Input type="password" name="password" aria-label="Password" autoComplete="current-password" autoFocus value={password} onChange={(event) => onPasswordChange(event.target.value)} required placeholder="Password" className={stageField} />
        <StageButton type="submit" variant="primary" disabled={loading}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}Continue</StageButton>
      </form>
      {onUseCode ? <StageButton variant="ghost" disabled={loading} onClick={onUseCode}>Email me a code instead</StageButton> : null}
      {canReset ? <StageButton asChild variant="ghost" className="mt-0!"><Link href="/auth/forgot-password">Forgot password?</Link></StageButton> : null}
    </StageScreen>
  )
}

/** An email typed into the app's sign-in popover already asked for a code. Taken once, so a reload sends nothing. */
function takeRequestedEmail(): string {
  try {
    const requested = window.sessionStorage.getItem(SIGN_IN_EMAIL_KEY) ?? "";
    window.sessionStorage.removeItem(SIGN_IN_EMAIL_KEY);
    return requested;
  } catch {
    return "";
  }
}

/** The email typed into the app's sign-in popover, or the address an invitation was sent to. */
function initialEmail(searchParams: ReturnType<typeof useSearchParams>): string {
  const invited = searchParams?.get("email")?.trim();
  if (invited) return invited;
  try {
    return window.sessionStorage.getItem(SIGN_IN_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function SignInClient({
  authUiOptions,
  ssoEnabled,
}: {
  authUiOptions: ClientAuthUiOptions;
  ssoEnabled: boolean;
}) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(() => initialEmail(searchParams));
  const [password, setPassword] = useState("");
  const [passwordChosen, setPasswordChosen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Auth params intentionally gate first paint; page is client-gated by (shell).
  // react-doctor-disable-next-line react-doctor/no-hydration-branch-on-browser-global
  const redirectUrl = sanitizeClientAuthRedirect(searchParams?.get("redirect"));
  // Auth params intentionally gate first paint; page is client-gated by (shell).
  // react-doctor-disable-next-line react-doctor/no-hydration-branch-on-browser-global
  const forceLogin = searchParams?.get("force") === "true";
  const isDesktopAuth = redirectUrl.startsWith("overlay://");

  const [seenSearchParams, setSeenSearchParams] = useState<ReturnType<typeof useSearchParams> | null>(null);
  if (seenSearchParams !== searchParams) {
    setSeenSearchParams(searchParams);
    const errorParam = searchParams?.get("error");
    if (errorParam) {
      try {
        setError(decodeURIComponent(errorParam));
      } catch {
        setError(errorParam);
      }
    }
  }

  useEffect(() => {
    persistMobilePkceChallengeFromUrl(searchParams);
  }, [searchParams]);

  useClearExistingSession(isDesktopAuth, forceLogin);
  useRedirectExistingSession({
    authLoading,
    isAuthenticated,
    forceLogin,
    isDesktopAuth,
    redirectUrl,
  });
  const { handleSubmit, loading, verification } = useEmailPasswordSignIn({
    email,
    password,
    redirectUrl,
    setError,
  });
  const emailCode = useEmailCodeSignIn({ redirectUrl, setError });
  const { sendCode } = emailCode;
  const supportsEmailCode = authUiOptions.supportsEmailCode === true;
  // One request per email handed over by the popover; taking it clears it.
  useEffect(() => {
    if (!supportsEmailCode) return;
    const requested = takeRequestedEmail();
    if (requested) void sendCode(requested);
  }, [supportsEmailCode, sendCode]);
  const { ssoLoading, handleSSO } = useSsoSignIn({
    ssoEnabled,
    isDesktopAuth,
    forceLogin,
    redirectUrl,
    searchParams,
  });

  const supportsPassword = authUiOptions.supportsPasswordSignIn === true;
  const codeEntry = verification ? { ...verification, email } : emailCode.entry;
  const shouldReuseExistingSession = shouldReuseExistingWebSession({
    authLoading,
    isAuthenticated,
    forceLogin,
    isDirectDesktopCallback: isDesktopAuth,
  });
  const choosePassword = (address = email) => {
    emailCode.entry?.onBack();
    setEmail(address.trim());
    setError(null);
    setPasswordChosen(true);
  };
  const leavePassword = () => {
    setPasswordChosen(false);
    setPassword("");
    setError(null);
  };

  const screen = () => {
    if (shouldReuseExistingSession) return <StageScreen key="opening" title="Welcome back" subtitle="Opening Overlay…" />;
    if (codeEntry) {
      return (
        <CheckEmailScreen
          key="code"
          email={codeEntry.email}
          code={codeEntry.code}
          error={error}
          verifying={codeEntry.verifying}
          resending={codeEntry.resending}
          onCodeChange={codeEntry.onCodeChange}
          onResend={codeEntry.onResend}
          onUsePassword={supportsPassword && !verification ? () => choosePassword(codeEntry.email) : undefined}
        />
      );
    }
    if (passwordChosen) {
      return (
        <PasswordScreen
          key="password"
          email={email}
          password={password}
          loading={loading || emailCode.sending}
          error={error}
          canReset={authUiOptions.supportsPasswordReset}
          onPasswordChange={setPassword}
          onSubmit={handleSubmit}
          onUseCode={supportsEmailCode ? () => {
            leavePassword();
            void sendCode(email.trim());
          } : undefined}
        />
      );
    }
    return (
      <StartScreen
        key="start"
        email={email}
        loading={emailCode.sending}
        error={error}
        redirectUrl={redirectUrl}
        providers={ssoEnabled && authUiOptions.supportsSso ? authUiOptions.ssoProviders : []}
        ssoLoading={ssoLoading}
        showEmail={supportsEmailCode || supportsPassword}
        onSso={handleSSO}
        onEmailChange={setEmail}
        onSubmit={supportsEmailCode ? () => void sendCode(email.trim()) : () => choosePassword()}
        onUsePassword={supportsEmailCode && supportsPassword && email.includes("@") ? () => choosePassword() : undefined}
      />
    );
  };
  const back = shouldReuseExistingSession ? undefined : codeEntry ? codeEntry.onBack : passwordChosen ? leavePassword : undefined;

  return <AuthStage onBack={back}>{screen()}</AuthStage>;
}
