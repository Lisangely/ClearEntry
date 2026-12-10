import { beforeEach, describe, expect, it, vi } from "vitest";

describe("phase 3 env defaults", () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_URL;
    delete process.env.STORAGE_PROVIDER;
    delete process.env.AUTH_REQUIRED;
    delete process.env.SUPABASE_STORAGE_BUCKET;
    process.env.DATABASE_PATH = ":memory:";
  });

  it("defaults to sqlite + local storage with auth optional", async () => {
    const { env } = await import("./config");
    expect(env.databaseProvider).toBe("sqlite");
    expect(env.storageProvider).toBe("local");
    expect(env.authRequired).toBe(false);
    expect(env.supabaseStorageBucket).toBe("clearentry-documents");
  });

  it("requires DATABASE_URL for postgres provider", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    delete process.env.DATABASE_URL;
    await expect(import("./config")).rejects.toThrow(/DATABASE_URL/i);
  });
});
