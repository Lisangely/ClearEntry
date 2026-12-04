import {
  createShipmentSchema,
  listShipmentsQuerySchema,
  updateShipmentSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  createShipmentsService,
  shipmentsService as defaultShipmentsService,
} from "./shipments.service";

export function createShipmentRoutes(
  service: ReturnType<typeof createShipmentsService> = defaultShipmentsService,
) {
  const routes = new Hono();

  routes.get("/shipments", async (context) => {
    const query = parseOrThrow(
      listShipmentsQuerySchema.safeParse({
        search: context.req.query("search") ?? undefined,
        status: context.req.query("status") ?? undefined,
        companyId: context.req.query("companyId") ?? undefined,
        originCountry: context.req.query("originCountry") ?? undefined,
      }),
    );

    const data = await service.list(query);
    return context.json({ data });
  });

  routes.post("/shipments", async (context) => {
    const body = parseOrThrow(
      createShipmentSchema.safeParse(await context.req.json()),
    );
    const data = await service.create(body);
    return context.json({ data }, 201);
  });

  routes.get("/shipments/:id", async (context) => {
    const data = await service.getById(context.req.param("id"));
    return context.json({ data });
  });

  routes.patch("/shipments/:id", async (context) => {
    const body = parseOrThrow(
      updateShipmentSchema.safeParse(await context.req.json()),
    );
    const data = await service.update(context.req.param("id"), body);
    return context.json({ data });
  });

  routes.delete("/shipments/:id", async (context) => {
    const result = await service.remove(context.req.param("id"));
    return context.json(result);
  });

  return routes;
}

export const shipmentRoutes = createShipmentRoutes();

export function createShipmentRoutesWithDb(database: Database) {
  return createShipmentRoutes(createShipmentsService(database));
}
