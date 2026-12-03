import {
  createDutyEstimateSchema,
  reviewDutyEstimateSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  createDutiesService,
  dutiesService as defaultDutiesService,
} from "./duties.service";

export function createDutiesRoutes(
  service: ReturnType<typeof createDutiesService> = defaultDutiesService,
) {
  const routes = new Hono();

  routes.get("/products/:productId/duty-estimate", async (context) => {
    const result = await service.getProductEstimate(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.post("/products/:productId/duty-estimate", async (context) => {
    const body = parseOrThrow(
      createDutyEstimateSchema.safeParse(await context.req.json()),
    );
    const result = await service.createProductEstimate(
      context.req.param("productId"),
      body,
    );
    return context.json(result, 201);
  });

  routes.get("/shipments/:shipmentId/duty-summary", async (context) => {
    const result = await service.getShipmentSummary(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.post("/duty-estimates/:id/review", async (context) => {
    const body = parseOrThrow(
      reviewDutyEstimateSchema.safeParse(await context.req.json()),
    );
    const result = await service.reviewEstimate(context.req.param("id"), body);
    return context.json(result);
  });

  return routes;
}

export const dutiesRoutes = createDutiesRoutes();

export function createDutiesRoutesWithDb(database: Database) {
  return createDutiesRoutes(createDutiesService({ database }));
}
