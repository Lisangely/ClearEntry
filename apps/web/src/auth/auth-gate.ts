import type { Session } from "@supabase/supabase-js";

export type AuthBootstrapStatus = "loading" | "ready" | "error";

export type AuthGateDecision = "loading" | "login" | "error" | "allow";

/**
 * Decide whether protected routes may render the app shell.
 * Fail closed: bootstrap errors and missing sessions never open the shell
 * when authentication is required (or when config never loaded).
 */
export function resolveAuthGate(input: {
  status: AuthBootstrapStatus;
  authRequired: boolean;
  configLoaded: boolean;
  session: Session | null;
}): AuthGateDecision {
  if (input.status === "loading") {
    return "loading";
  }

  // Config/bootstrap failure must not open the dashboard shell.
  if (input.status === "error") {
    return "login";
  }

  const mustAuthenticate = input.authRequired || !input.configLoaded;
  if (mustAuthenticate && !input.session) {
    return "login";
  }

  return "allow";
}
