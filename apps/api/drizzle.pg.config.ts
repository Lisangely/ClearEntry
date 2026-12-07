import { defineConfig } from "drizzle-kit";

/**
 * Drizzle Kit config for Postgres (Supabase).
 * Local SQLite continues to use drizzle.config.ts.
 */
export default defineConfig({
  schema: "./src/database/postgres/schema/company-memberships.ts",
  out: "./src/database/postgres/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://localhost:5432/clearentry",
  },
  strict: true,
  verbose: true,
});
