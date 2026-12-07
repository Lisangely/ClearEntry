import { auditHistoryQuerySchema } from "@clearentry/shared";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import { shipments } from "../../database/schema";
import { parseOrThrow } from "../../lib/parse";
import { HttpError } from "../../lib/http-error";
import {
  auditService as defaultAuditService,
  createAuditService,
} from "./audit.service";

async function ensureShipmentExists(
  shipmentId: string,
  database: Database,
) {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query(
      `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
      [shipmentId],
    );
    if (!result.rows[0]) {
      throw new HttpError(404, "Shipment not found");
    }
    return;
  }

  const exists = await database
    .select({ id: shipments.id })
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);
  if (!exists[0]) throw new HttpError(404, "Shipment not found");
}

export function createAuditRoutes(
  service: ReturnType<typeof createAuditService> = defaultAuditService,
  database: Database = defaultDb,
) {
  const routes = new Hono();

  routes.get("/shipments/:shipmentId/audit-history", async (context) => {
    const shipmentId = context.req.param("shipmentId");
    await ensureShipmentExists(shipmentId, database);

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
