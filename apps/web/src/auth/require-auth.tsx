import { Navigate, Outlet, useLocation } from "react-router";
import { LoadingIndicator } from "@/components/loading-indicator";
import { useAuth } from "@/auth/auth-context";

export function RequireAuth() {
  const location = useLocation();
  const { status, authRequired, session, error } = useAuth();

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <LoadingIndicator label="Checking session" />
      </div>
    );
  }

  if (status === "error" && authRequired) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-card px-6 py-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-foreground">
            Unable to start ClearEntry
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {error ?? "Authentication configuration could not be loaded."}
          </p>
        </div>
      </div>
    );
  }

  if (authRequired && !session) {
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
