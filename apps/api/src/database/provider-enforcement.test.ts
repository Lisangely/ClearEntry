import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Stage 2 database provider enforcement", () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = ":memory:";
  });

  it("rejects postgres provider without DATABASE_URL at config load", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    delete process.env.DATABASE_URL;

    await expect(import("../config")).rejects.toThrow(/DATABASE_URL/i);
  });

  it("rejects non-postgres DATABASE_URL schemes", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    process.env.DATABASE_URL = "mysql://example.local/db";

    await expect(import("../config")).rejects.toThrow(
      /postgres:\/\/|postgresql:\/\//i,
    );
  });

  it("accepts postgresql URL when provider is postgres", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    process.env.DATABASE_URL = "postgresql://user:pass@127.0.0.1:5432/clearentry";

    const { env } = await import("../config");
    expect(env.databaseProvider).toBe("postgres");
    expect(env.databaseUrl).toMatch(/^postgresql:\/\//);
  });

  it("throws a clear configuration error when opening SQLite under postgres", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    process.env.DATABASE_URL = "postgresql://user:pass@127.0.0.1:5432/clearentry";

    const { openSqlite, assertSqliteProviderAllowed } = await import("./client");

    expect(() => assertSqliteProviderAllowed("unit-test")).toThrow(
      /SQLite is not available when DATABASE_PROVIDER=postgres/,
    );
    try {
      assertSqliteProviderAllowed("unit-test");
      expect.unreachable("expected throw");
    } catch (error) {
      expect(error).toMatchObject({
        name: "DatabaseConfigurationError",
        code: "DATABASE_CONFIGURATION_ERROR",
      });
    }

    expect(() => openSqlite(":memory:")).toThrow(
      /SQLite is not available when DATABASE_PROVIDER=postgres/,
    );
  });

  it("allows explicit tooling override under postgres", async () => {
    process.env.DATABASE_PROVIDER = "postgres";
    process.env.DATABASE_URL = "postgresql://user:pass@127.0.0.1:5432/clearentry";

    const { createDatabase } = await import("./client");
    const handle = createDatabase(":memory:", { allowUnderPostgres: true });
    try {
      expect(handle.db).toBeTruthy();
    } finally {
      handle.close();
    }
  });

  it("keeps helper messages free of secrets", async () => {
    const {
      missingDatabaseUrlMessage,
      invalidDatabaseUrlMessage,
      sqliteUnavailableUnderPostgresMessage,
    } = await import("./configuration-error");

    expect(missingDatabaseUrlMessage()).not.toMatch(/postgres:\/\/\S+/);
    expect(invalidDatabaseUrlMessage()).not.toMatch(/postgres:\/\/\S+/);
    expect(sqliteUnavailableUnderPostgresMessage("x")).not.toMatch(
      /postgres:\/\/\S+/,
    );
  });
});
