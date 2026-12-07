import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { setAccessTokenGetter } from "@/auth/access-token";
import { setUnauthorizedHandler } from "@/auth/unauthorized";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { getAuthConfig, type AuthConfig } from "@/services/auth-config";

type AuthStatus = "loading" | "ready" | "error";

interface AuthContextValue {
  status: AuthStatus;
  error: string | null;
  authRequired: boolean;
  config: AuthConfig | null;
  session: Session | null;
  user: User | null;
  supabase: SupabaseClient | null;
  signInWithPassword: (input: {
    email: string;
    password: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function resolveTrustedSession(
  client: SupabaseClient,
  authRequired: boolean,
): Promise<Session | null> {
  const { data, error: sessionError } = await client.auth.getSession();
  if (sessionError) {
    throw sessionError;
  }

  let nextSession = data.session;
  if (!nextSession) {
    return null;
  }

  // Local storage can hold a residual session that looks unexpired but is
  // rejected by Auth/API. When auth is required, validate with Auth server.
  if (authRequired) {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) {
      await client.auth.signOut({ scope: "local" });
      return null;
    }
  }

  return nextSession;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    async function bootstrap() {
      setStatus("loading");
      setError(null);

      try {
        const nextConfig = await getAuthConfig();
        if (cancelled) return;

        setConfig(nextConfig);

        if (!nextConfig.supabaseUrl || !nextConfig.supabaseAnonKey) {
          setSupabase(null);
          setSession(null);
          setStatus("ready");
          return;
        }

        const client = getSupabaseBrowserClient({
          url: nextConfig.supabaseUrl,
          anonKey: nextConfig.supabaseAnonKey,
        });
        setSupabase(client);

        const nextSession = await resolveTrustedSession(
          client,
          nextConfig.authRequired,
        );
        if (cancelled) return;

        setSession(nextSession);

        const { data: subscription } = client.auth.onAuthStateChange(
          (_event, nextAuthSession) => {
            setSession(nextAuthSession);
          },
        );
        unsubscribe = () => subscription.subscription.unsubscribe();
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Unable to initialize authentication",
        );
        setStatus("error");
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    setAccessTokenGetter(() => session?.access_token ?? null);
    return () => setAccessTokenGetter(null);
  }, [session]);

  useEffect(() => {
    const authRequired = config?.authRequired ?? false;
    setUnauthorizedHandler(() => {
      // Only force login when AUTH_REQUIRED is on; local optional-auth stays open.
      if (!authRequired) {
        return;
      }

      setSession(null);
      void supabase?.auth.signOut({ scope: "local" }).catch(() => {
        // Ignore local sign-out failures; redirect still clears the shell.
      });

      if (window.location.pathname === "/login") {
        return;
      }

      const from = `${window.location.pathname}${window.location.search}`;
      navigate("/login", {
        replace: true,
        state: { from },
      });
    });

    return () => setUnauthorizedHandler(null);
  }, [config?.authRequired, navigate, supabase]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      error,
      authRequired: config?.authRequired ?? false,
      config,
      session,
      user: session?.user ?? null,
      supabase,
      async signInWithPassword({ email, password }) {
        if (!supabase) {
          throw new Error("Authentication is not configured");
        }
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInError) {
          throw signInError;
        }
      },
      async signOut() {
        if (!supabase) {
          setSession(null);
          return;
        }
        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) {
          throw signOutError;
        }
      },
      async refresh() {
        if (!supabase) return;
        const nextSession = await resolveTrustedSession(
          supabase,
          config?.authRequired ?? false,
        );
        setSession(nextSession);
      },
    }),
    [config, error, session, status, supabase],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return value;
}
