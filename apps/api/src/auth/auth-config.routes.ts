import { Hono } from "hono";
import { env } from "../config";

/**
 * Public client bootstrap for Supabase Auth.
 * Anon key is designed for browser use; service role is never exposed here.
 */
export const authConfigRoutes = new Hono();

authConfigRoutes.get("/auth/config", (context) => {
  return context.json({
    authRequired: env.authRequired,
    supabaseUrl: env.supabaseUrl,
    supabaseAnonKey: env.supabaseAnonKey,
  });
});
