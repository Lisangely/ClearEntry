import { Hono } from "hono";
import type { Database } from "../../database/client";
import {
  createDashboardService,
  dashboardService as defaultDashboardService,
} from "./dashboard.service";

export function createDashboardRoutes(
  service: ReturnType<typeof createDashboardService> = defaultDashboardService,
) {
  const routes = new Hono();

  routes.get("/dashboard/summary", async (context) => {
    const data = await service.getSummary();
    return context.json({ data });
  });

  return routes;
}

export const dashboardRoutes = createDashboardRoutes();

export function createDashboardRoutesWithDb(database: Database) {
  return createDashboardRoutes(createDashboardService(database));
}
