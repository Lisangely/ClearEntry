import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Context, Next } from "hono";
import { createMiddleware } from "hono/factory";
import { HttpError } from "../lib/http-error";

export type MembershipRole = "owner" | "admin" | "member" | "viewer";

export interface AuthUserContext {
  user: User;
  accessToken: string;
  companyIds: string[];
  roleByCompanyId: Record<string, MembershipRole>;
}

export type AppVariables = {
  auth: AuthUserContext | null;
};

export interface SupabaseAuthOptions {
  url: string;
  serviceRoleKey: string;
  /** When false, missing Authorization is allowed (local MVP). */
  required: boolean;
  /**
   * Resolve company memberships for a Supabase user id (email optional fallback).
   * Injected so SQLite/Postgres backends can supply their own lookup.
   */
  resolveMemberships: (
    supabaseUserId: string,
    email?: string | null,
  ) => Promise<
    Array<{ companyId: string; role: MembershipRole; status: string }>
  >;
}

let adminClient: SupabaseClient | null = null;

export function getSupabaseAdminClient(options: {
  url: string;
  serviceRoleKey: string;
}): SupabaseClient {
  if (!adminClient) {
    adminClient = createClient(options.url, options.serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return adminClient;
}

export function resetSupabaseAdminClientForTests() {
  adminClient = null;
}

function extractBearerToken(authorizationHeader: string | undefined) {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

/**
 * Validates Supabase JWTs server-side via Auth admin API.
 * Does not trust frontend-only session state.
 */
export function createSupabaseAuthMiddleware(options: SupabaseAuthOptions) {
  const client = getSupabaseAdminClient({
    url: options.url,
    serviceRoleKey: options.serviceRoleKey,
  });

  return createMiddleware<{ Variables: AppVariables }>(
    async (context, next) => {
      const token = extractBearerToken(context.req.header("authorization"));

      if (!token) {
        if (options.required) {
          throw new HttpError(401, "Authentication required");
        }
        context.set("auth", null);
        await next();
        return;
      }

      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) {
        throw new HttpError(401, "Invalid or expired authentication token");
      }

      // Memberships are optional context for future company scoping.
      // A valid Supabase credential is enough to access the private beta.
      const memberships = await options.resolveMemberships(
        data.user.id,
        data.user.email,
      );
      const active = memberships.filter(
        (membership) => membership.status.trim().toLowerCase() === "active",
      );

      const roleByCompanyId: Record<string, MembershipRole> = {};
      for (const membership of active) {
        roleByCompanyId[membership.companyId] = membership.role;
      }

      context.set("auth", {
        user: data.user,
        accessToken: token,
        companyIds: active.map((membership) => membership.companyId),
        roleByCompanyId,
      });

      await next();
    },
  );
}

/** Enforce that a requested companyId is in the caller's memberships. */
export function assertCompanyAccess(
  auth: AuthUserContext | null,
  companyId: string | null | undefined,
  options?: { requiredAuth?: boolean },
) {
  if (!companyId) {
    return;
  }
  if (!auth) {
    if (options?.requiredAuth) {
      throw new HttpError(401, "Authentication required");
    }
    return;
  }
  if (!auth.companyIds.includes(companyId)) {
    throw new HttpError(403, "Forbidden for company");
  }
}

export async function requireAuth(
  context: Context<{ Variables: AppVariables }>,
  _next?: Next,
) {
  const auth = context.get("auth");
  if (!auth) {
    throw new HttpError(401, "Authentication required");
  }
  return auth;
}
