import { Navigate, Outlet, useLocation } from "react-router";
import { LoadingIndicator } from "@/components/loading-indicator";
import { useAuth } from "@/auth/auth-context";
import { resolveAuthGate } from "@/auth/auth-gate";

export function RequireAuth() {
  const location = useLocation();
  const { status, authRequired, config, session } = useAuth();

  const decision = resolveAuthGate({
    status,
    authRequired,
    configLoaded: config !== null,
    session,
  });

  if (decision === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <LoadingIndicator label="Checking session" />
      </div>
    );
  }

  if (decision === "login") {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <Outlet />;
}
