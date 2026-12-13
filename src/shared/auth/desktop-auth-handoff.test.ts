import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidDesktopCodeChallenge,
  shouldOfferAccountSwitch,
  shouldReuseExistingWebSession,
  shouldStartDesktopHandoff,
} from "./desktop-auth-handoff";

const VALID_CHALLENGE = "A".repeat(43);

test("account switching is offered only for a ready signed-in forced or desktop flow", () => {
  assert.equal(
    shouldOfferAccountSwitch({
      authLoading: false,
      isAuthenticated: true,
      forceLogin: true,
      isDirectDesktopCallback: false,
    }),
    true,
  );

  assert.equal(
    shouldOfferAccountSwitch({
      authLoading: false,
      isAuthenticated: true,
      forceLogin: false,
      isDirectDesktopCallback: true,
    }),
    true,
  );

  assert.equal(
    shouldOfferAccountSwitch({
      authLoading: true,
      isAuthenticated: true,
      forceLogin: true,
      isDirectDesktopCallback: false,
    }),
    false,
  );

  assert.equal(
    shouldOfferAccountSwitch({
      authLoading: false,
      isAuthenticated: false,
      forceLogin: true,
      isDirectDesktopCallback: false,
    }),
    false,
  );

  assert.equal(
    shouldOfferAccountSwitch({
      authLoading: false,
      isAuthenticated: true,
      forceLogin: false,
      isDirectDesktopCallback: false,
    }),
    false,
  );
});

test("an existing web session continues without showing sign-in again", () => {
  assert.equal(
    shouldReuseExistingWebSession({
      authLoading: false,
      isAuthenticated: true,
      forceLogin: false,
      isDirectDesktopCallback: false,
    }),
    true,
  );

  assert.equal(
    shouldReuseExistingWebSession({
      authLoading: false,
      isAuthenticated: true,
      forceLogin: true,
      isDirectDesktopCallback: false,
    }),
    false,
  );
});

test("desktop handoff starts only after the authenticated session is ready", () => {
  assert.equal(
    shouldStartDesktopHandoff({
      codeChallenge: VALID_CHALLENGE,
      isAuthenticated: true,
      userId: "user_12345",
      sessionCheckComplete: true,
    }),
    true,
  );

  assert.equal(
    shouldStartDesktopHandoff({
      codeChallenge: VALID_CHALLENGE,
      isAuthenticated: true,
      userId: "user_12345",
      sessionCheckComplete: false,
    }),
    false,
  );
});

test("desktop handoff rejects missing or malformed PKCE challenges", () => {
  assert.equal(isValidDesktopCodeChallenge(VALID_CHALLENGE), true);
  assert.equal(isValidDesktopCodeChallenge("too-short"), false);
});
