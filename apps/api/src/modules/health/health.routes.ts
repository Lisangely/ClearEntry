import { API_SERVICE_NAME, type HealthResponse } from "@clearentry/shared";
import { Hono } from "hono";
import { env } from "../../config";
import { checkDatabase } from "../../database/client";
import {
  checkPostgresDatabase,
  createPostgresPool,
} from "../../database/postgres/client";
import { resolveAppVersion } from "../../lib/app-version";

export const healthRoutes = new Hono();

async function probeDatabase() {
  if (env.databaseProvider === "postgres") {
    if (!env.databaseUrl) return false;
    const pool = createPostgresPool(env.databaseUrl);
    try {
      return await checkPostgresDatabase(pool);
    } finally {
      await pool.end();
    }
  }
  return checkDatabase();
}

healthRoutes.get("/health", async (context) => {
  const version = resolveAppVersion();
  let body: HealthResponse = {
    status: "degraded",
    service: API_SERVICE_NAME,
    database: "unavailable",
    version,
  };

  try {
    if (await probeDatabase()) {
      body = {
        status: "ok",
        service: API_SERVICE_NAME,
        database: "connected",
        version,
      };
    }
  } catch (error) {
    console.error(error);
  }

  return context.json(body);
});

healthRoutes.get("/version", (context) => {
  return context.json(resolveAppVersion());
});
