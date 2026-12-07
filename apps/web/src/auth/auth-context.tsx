import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { setAccessTokenGetter } from "@/auth/access-token";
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

export function AuthProvider({ children }: { children: ReactNode }) {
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

        const { data, error: sessionError } = await client.auth.getSession();
        if (cancelled) return;
        if (sessionError) {
          throw sessionError;
        }

        setSession(data.session);

        const { data: subscription } = client.auth.onAuthStateChange(
          (_event, nextSession) => {
            setSession(nextSession);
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
        const { data, error: refreshError } = await supabase.auth.getSession();
        if (refreshError) {
          throw refreshError;
        }
        setSession(data.session);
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
