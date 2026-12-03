import { afterEach, describe, expect, it, vi } from "vitest";
import { getHealth } from "./health";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getHealth", () => {
  it("returns the API health payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: "ok",
          service: "clearentry-api",
          database: "connected",
        }),
      }),
    );

    await expect(getHealth()).resolves.toEqual({
      status: "ok",
      service: "clearentry-api",
      database: "connected",
    });
  });

  it("throws when the API is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      }),
    );

    await expect(getHealth()).rejects.toThrow("Health check failed (503)");
  });
});
