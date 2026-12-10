import { API_SERVICE_NAME, type HealthResponse } from "@clearentry/shared";
import { Hono } from "hono";
import { env } from "../../config";
import { checkDatabase } from "../../database/client";
import { checkPostgresDatabase } from "../../database/postgres/client";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { resolveAppVersion } from "../../lib/app-version";

export const healthRoutes = new Hono();

async function probeDatabase() {
  if (isPostgresProvider()) {
    if (!env.databaseUrl) return false;
    // Shared pool — do not open/close a pool per health probe.
    return checkPostgresDatabase(getAppPostgresPool());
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
    // Never log connection strings / secrets from driver errors.
    const message =
      error instanceof Error ? error.message.split("\n")[0] : "health probe failed";
    console.error(
      message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]"),
    );
  }

  return context.json(body);
});

healthRoutes.get("/version", (context) => {
  return context.json(resolveAppVersion());
});
