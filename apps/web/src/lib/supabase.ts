import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;
let clientKey: string | null = null;

export function getSupabaseBrowserClient(options: {
  url: string;
  anonKey: string;
}): SupabaseClient {
  const key = `${options.url}::${options.anonKey}`;
  if (!client || clientKey !== key) {
    client = createClient(options.url, options.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    clientKey = key;
  }
  return client;
}

export function resetSupabaseBrowserClientForTests() {
  client = null;
  clientKey = null;
}
