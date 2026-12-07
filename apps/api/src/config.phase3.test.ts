import { afterEach, describe, expect, it, vi } from "vitest";

describe("phase 3 env defaults", () => {
  afterEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_PROVIDER;
    delete process.env.STORAGE_PROVIDER;
    delete process.env.AUTH_REQUIRED;
    delete process.env.SUPABASE_STORAGE_BUCKET;
  });

  it("defaults to sqlite + local storage with auth optional", async () => {
    const { env } = await import("./config");
    expect(env.databaseProvider).toBe("sqlite");
    expect(env.storageProvider).toBe("local");
    expect(env.authRequired).toBe(false);
    expect(env.supabaseStorageBucket).toBe("clearentry-documents");
  });
});
