import { auditHistoryQuerySchema } from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import { HttpError } from "../../lib/http-error";
import { eq } from "drizzle-orm";
import { shipments } from "../../database/schema";
import {
  auditService as defaultAuditService,
  createAuditService,
} from "./audit.service";
import { db as defaultDb } from "../../database/client";

export function createAuditRoutes(
  service: ReturnType<typeof createAuditService> = defaultAuditService,
  database: Database = defaultDb,
) {
  const routes = new Hono();

  routes.get("/shipments/:shipmentId/audit-history", async (context) => {
    const shipmentId = context.req.param("shipmentId");
    const exists = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);
    if (!exists[0]) throw new HttpError(404, "Shipment not found");

    const query = parseOrThrow(
      auditHistoryQuerySchema.safeParse(context.req.query()),
    );
    const result = await service.listForShipment(shipmentId, query);
    return context.json(result);
  });

  return routes;
}

export const auditRoutes = createAuditRoutes();

export function createAuditRoutesWithDb(database: Database) {
  return createAuditRoutes(createAuditService({ database }), database);
}
