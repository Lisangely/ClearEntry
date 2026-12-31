import { Hono } from "hono";
import type { Database } from "../../database/client";
import {
  createReturnedGoodsService,
  returnedGoodsService as defaultService,
} from "./returned-goods.service";

export function createReturnedGoodsRoutes(
  service: ReturnType<typeof createReturnedGoodsService> = defaultService,
) {
  const routes = new Hono();

  routes.get("/products/:productId/returned-goods", async (context) => {
    const result = await service.getForProduct(context.req.param("productId"));
    return context.json(result);
  });

  routes.post("/products/:productId/returned-goods/revalidate", async (context) => {
    const data = await service.classifyProduct(context.req.param("productId"));
    return context.json({ data });
  });

  routes.patch("/products/:productId/returned-goods", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      isReturnedGoods?: boolean;
      returnReason?: string | null;
      originalExportDate?: string | null;
      returnDate?: string | null;
      countryOfExport?: string | null;
      evidence?: string[];
      returnedGoodsStatus?: string | null;
      documentChapter98HtsCode?: string | null;
    };
    const result = await service.updateReturnedGoods(
      context.req.param("productId"),
      body,
    );
    return context.json(result);
  });

  routes.post("/products/:productId/returned-goods/approve", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      notes?: string | null;
    };
    const result = await service.approve(
      context.req.param("productId"),
      body.notes,
    );
    return context.json(result);
  });

  routes.post("/products/:productId/returned-goods/reject", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      reason?: string;
    };
    if (!body.reason?.trim()) {
      return context.json({ error: "A rejection reason is required." }, 400);
    }
    const result = await service.reject(
      context.req.param("productId"),
      body.reason.trim(),
    );
    return context.json(result);
  });

  routes.patch("/shipments/:shipmentId/returned-goods", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      containsReturnedGoods?: boolean;
    };
    const result = await service.setShipmentReturnedGoods(
      context.req.param("shipmentId"),
      Boolean(body.containsReturnedGoods),
    );
    return context.json(result);
  });

  routes.post(
    "/shipments/:shipmentId/returned-goods/classify",
    async (context) => {
      const result = await service.classifyShipmentReturnedGoods(
        context.req.param("shipmentId"),
      );
      return context.json(result);
    },
  );

  return routes;
}

export const returnedGoodsRoutes = createReturnedGoodsRoutes();

export function createReturnedGoodsRoutesWithDb(database: Database) {
  return createReturnedGoodsRoutes(createReturnedGoodsService({ database }));
}
