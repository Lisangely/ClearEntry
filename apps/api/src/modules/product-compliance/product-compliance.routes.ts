import { Hono } from "hono";
import type { Database } from "../../database/client";
import {
  createProductComplianceScreeningService,
  productComplianceScreeningService,
} from "./product-compliance.service";

export function createProductComplianceRoutesWithDb(database: Database) {
  const service = createProductComplianceScreeningService({ database });
  return buildRoutes(service);
}

function buildRoutes(
  service: ReturnType<typeof createProductComplianceScreeningService>,
) {
  const routes = new Hono();

  routes.post("/products/:productId/compliance-screen", async (context) => {
    const result = await service.screenProduct(context.req.param("productId"));
    return context.json(result);
  });

  routes.get("/products/:productId/compliance-warnings", async (context) => {
    const result = await service.listForProduct(context.req.param("productId"));
    return context.json(result);
  });

  routes.get("/products/:productId/material-profile", async (context) => {
    const result = await service.getMaterialProfile(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.put("/products/:productId/material-profile", async (context) => {
    const body = await context.req.json().catch(() => ({}));
    const result = await service.upsertMaterialProfile(
      context.req.param("productId"),
      body,
    );
    return context.json(result);
  });

  routes.patch("/compliance-warnings/:warningId", async (context) => {
    const body = await context.req.json().catch(() => ({}));
    const result = await service.updateWarning(
      context.req.param("warningId"),
      body,
    );
    return context.json(result);
  });

  routes.post("/shipments/:shipmentId/compliance-screen", async (context) => {
    const result = await service.screenShipment(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/compliance-summary", async (context) => {
    const result = await service.getShipmentSummary(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/required-documents", async (context) => {
    const result = await service.listRequiredDocuments(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  return routes;
}

export const productComplianceRoutes = buildRoutes(
  productComplianceScreeningService,
);
