import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { FormField } from "@/components/form-layout";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function resolveReturnTo(state: unknown) {
  if (
    state &&
    typeof state === "object" &&
    "from" in state &&
    typeof (state as { from?: unknown }).from === "string"
  ) {
    const from = (state as { from: string }).from;
    if (from.startsWith("/") && !from.startsWith("//") && from !== "/login") {
      return from;
    }
  }
  return "/";
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { status, authRequired, session, supabase, signInWithPassword, error } =
    useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <LoadingIndicator label="Loading sign-in" />
      </div>
    );
  }

  if (session) {
    return <Navigate to={resolveReturnTo(location.state)} replace />;
  }

  const authConfigured = Boolean(supabase) && status === "ready";
  const returnTo = resolveReturnTo(location.state);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await signInWithPassword({
        email: email.trim(),
        password,
      });
      navigate(returnTo, { replace: true });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Unable to sign in. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,oklch(0.92_0.03_250),transparent_45%),radial-gradient(circle_at_bottom_right,oklch(0.9_0.04_220),transparent_40%),oklch(0.96_0.01_250)]">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-[oklch(0.22_0.04_255)] text-white">
            <ShieldCheck className="size-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xl font-semibold tracking-tight text-foreground">
              ClearEntry
            </p>
            <p className="text-sm text-muted-foreground">
              Private beta sign-in
            </p>
          </div>
        </div>

        <section className="rounded-2xl border border-border bg-card/95 p-6 shadow-sm backdrop-blur">
          <h1 className="text-lg font-semibold text-foreground">Sign in</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Use your ClearEntry beta email and password to continue.
          </p>

          {!authConfigured ? (
            <p className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error ??
                "Authentication is not configured. Ask an admin to set SUPABASE_URL and SUPABASE_ANON_KEY."}
            </p>
          ) : (
            <form className="mt-6 space-y-4" onSubmit={onSubmit}>
              <FormField label="Email" htmlFor="login-email">
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                />
              </FormField>
              <FormField label="Password" htmlFor="login-password">
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter password"
                />
              </FormField>

              {formError ? (
                <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {formError}
                </p>
              ) : null}

              <Button
                type="submit"
                className="w-full"
                size="lg"
                disabled={submitting}
              >
                {submitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          )}

          {!authRequired ? (
            <p className="mt-4 text-xs text-muted-foreground">
              Auth is optional in this environment. You can continue without a
              session when AUTH_REQUIRED is false.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
