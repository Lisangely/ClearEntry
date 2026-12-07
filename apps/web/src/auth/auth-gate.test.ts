import { describe, expect, it } from "vitest";
import { resolveAuthGate } from "@/auth/auth-gate";
import type { Session } from "@supabase/supabase-js";

const session = { access_token: "tok" } as Session;

describe("resolveAuthGate", () => {
  it("shows loading while auth bootstraps", () => {
    expect(
      resolveAuthGate({
        status: "loading",
        authRequired: true,
        configLoaded: false,
        session: null,
      }),
    ).toBe("loading");
  });

  it("sends users to login when bootstrap fails (fail closed)", () => {
    expect(
      resolveAuthGate({
        status: "error",
        authRequired: false,
        configLoaded: false,
        session: null,
      }),
    ).toBe("login");
  });

  it("sends users to login when auth is required and there is no session", () => {
    expect(
      resolveAuthGate({
        status: "ready",
        authRequired: true,
        configLoaded: true,
        session: null,
      }),
    ).toBe("login");
  });

  it("sends users to login when config never loaded even if authRequired defaults false", () => {
    expect(
      resolveAuthGate({
        status: "ready",
        authRequired: false,
        configLoaded: false,
        session: null,
      }),
    ).toBe("login");
  });

  it("allows the shell when auth is optional and there is no session", () => {
    expect(
      resolveAuthGate({
        status: "ready",
        authRequired: false,
        configLoaded: true,
        session: null,
      }),
    ).toBe("allow");
  });

  it("allows the shell when auth is required and a session exists", () => {
    expect(
      resolveAuthGate({
        status: "ready",
        authRequired: true,
        configLoaded: true,
        session,
      }),
    ).toBe("allow");
  });
});
