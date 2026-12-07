import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { env } from "../config";

describe("GET /api/auth/config", () => {
  it("is public and returns client bootstrap fields without the service role", async () => {
    const app = createApp();
    const response = await app.request("/api/auth/config");

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      authRequired: env.authRequired,
      supabaseUrl: env.supabaseUrl,
      supabaseAnonKey: env.supabaseAnonKey,
    });
    expect(JSON.stringify(body)).not.toContain("SERVICE_ROLE");
    expect(Object.keys(body).sort()).toEqual([
      "authRequired",
      "supabaseAnonKey",
      "supabaseUrl",
    ]);
  });
});
