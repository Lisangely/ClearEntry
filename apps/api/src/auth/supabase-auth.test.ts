import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertCompanyAccess,
  createSupabaseAuthMiddleware,
  resetSupabaseAdminClientForTests,
  type AppVariables,
} from "./supabase-auth";
import { HttpError } from "../lib/http-error";

const getUser = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser },
  }),
}));

describe("Supabase auth middleware", () => {
  beforeEach(() => {
    resetSupabaseAdminClientForTests();
    getUser.mockReset();
  });

  it("allows missing token when not required", async () => {
    const app = new Hono<{ Variables: AppVariables }>();
    app.use(
      "*",
      createSupabaseAuthMiddleware({
        url: "https://example.supabase.co",
        serviceRoleKey: "service-role",
        required: false,
        resolveMemberships: async () => [],
      }),
    );
    app.get("/x", (c) => c.json({ auth: c.get("auth") }));

    const res = await app.request("/x");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ auth: null });
  });

  it("rejects invalid tokens", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: "bad" } });
    const app = new Hono<{ Variables: AppVariables }>();
    app.onError((error, c) => {
      if (error instanceof HttpError) {
        return c.json({ error: error.message }, error.status as 401);
      }
      return c.json({ error: "fail" }, 500);
    });
    app.use(
      "*",
      createSupabaseAuthMiddleware({
        url: "https://example.supabase.co",
        serviceRoleKey: "service-role",
        required: true,
        resolveMemberships: async () => [],
      }),
    );
    app.get("/x", (c) => c.json({ ok: true }));

    const res = await app.request("/x", {
      headers: { Authorization: "Bearer bad-token" },
    });
    expect(res.status).toBe(401);
  });

  it("scopes company access from memberships", async () => {
    getUser.mockResolvedValue({
      data: {
        user: { id: "user-1", email: "tester@example.com" },
      },
      error: null,
    });

    const resolveMemberships = vi.fn(async () => [
      { companyId: "co-1", role: "admin" as const, status: " Active " },
    ]);

    const app = new Hono<{ Variables: AppVariables }>();
    app.use(
      "*",
      createSupabaseAuthMiddleware({
        url: "https://example.supabase.co",
        serviceRoleKey: "service-role",
        required: true,
        resolveMemberships,
      }),
    );
    app.get("/x", (c) => {
      const auth = c.get("auth");
      assertCompanyAccess(auth, "co-1", { requiredAuth: true });
      expect(() =>
        assertCompanyAccess(auth, "co-other", { requiredAuth: true }),
      ).toThrow(/Forbidden/);
      return c.json({ companyIds: auth?.companyIds });
    });

    const res = await app.request("/x", {
      headers: { Authorization: "Bearer good-token" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ companyIds: ["co-1"] });
    expect(resolveMemberships).toHaveBeenCalledWith(
      "user-1",
      "tester@example.com",
    );
  });

  it("rejects authenticated users without an active membership", async () => {
    getUser.mockResolvedValue({
      data: {
        user: { id: "user-2", email: "nobody@example.com" },
      },
      error: null,
    });

    const app = new Hono<{ Variables: AppVariables }>();
    app.onError((error, c) => {
      if (error instanceof HttpError) {
        return c.json({ error: error.message }, error.status as 403);
      }
      return c.json({ error: "fail" }, 500);
    });
    app.use(
      "*",
      createSupabaseAuthMiddleware({
        url: "https://example.supabase.co",
        serviceRoleKey: "service-role",
        required: true,
        resolveMemberships: async () => [
          { companyId: "co-1", role: "member", status: "disabled" },
        ],
      }),
    );
    app.get("/x", (c) => c.json({ ok: true }));

    const res = await app.request("/x", {
      headers: { Authorization: "Bearer good-token" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "No active company membership",
    });
  });
});
