import { API_SERVICE_NAME, type HealthResponse } from "@clearentry/shared";
import { Hono } from "hono";
import { checkDatabase } from "../../database/client";

export const healthRoutes = new Hono();

healthRoutes.get("/health", async (context) => {
  let body: HealthResponse = {
    status: "degraded",
    service: API_SERVICE_NAME,
    database: "unavailable",
  };

  try {
    if (await checkDatabase()) {
      body = {
        status: "ok",
        service: API_SERVICE_NAME,
        database: "connected",
      };
    }
  } catch (error) {
    console.error(error);
  }

  return context.json(body);
});
