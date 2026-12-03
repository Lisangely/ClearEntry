import {
  createComparisonSchema,
  updateComparisonResultSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  comparisonsService as defaultComparisonsService,
  createComparisonsService,
} from "./comparisons.service";

export function createComparisonRoutes(
  service: ReturnType<typeof createComparisonsService> = defaultComparisonsService,
) {
  const routes = new Hono();

  routes.get("/shipments/:shipmentId/comparisons", async (context) => {
    const result = await service.listForShipment(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.post("/shipments/:shipmentId/comparisons", async (context) => {
    const body = parseOrThrow(
      createComparisonSchema.safeParse(await context.req.json()),
    );
    const result = await service.create(context.req.param("shipmentId"), body);
    return context.json(result, 201);
  });

  routes.get("/comparisons/:id", async (context) => {
    const result = await service.getById(context.req.param("id"));
    return context.json(result);
  });

  routes.get("/comparisons/:id/results", async (context) => {
    const result = await service.listResults(context.req.param("id"));
    return context.json(result);
  });

  routes.patch("/comparison-results/:id", async (context) => {
    const body = parseOrThrow(
      updateComparisonResultSchema.safeParse(await context.req.json()),
    );
    const result = await service.updateResult(context.req.param("id"), body);
    return context.json(result);
  });

  return routes;
}

export const comparisonRoutes = createComparisonRoutes();

export function createComparisonRoutesWithDb(database: Database) {
  return createComparisonRoutes(createComparisonsService({ database }));
}
