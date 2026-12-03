import {
  createProductSchema,
  listProductsQuerySchema,
  updateProductSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  createProductsService,
  productsService as defaultProductsService,
} from "./products.service";

export function createProductRoutes(
  service: ReturnType<typeof createProductsService> = defaultProductsService,
) {
  const routes = new Hono();

  routes.get("/shipments/:shipmentId/products", async (context) => {
    const query = parseOrThrow(
      listProductsQuerySchema.safeParse({
        search: context.req.query("search") ?? undefined,
      }),
    );
    const result = await service.list(context.req.param("shipmentId"), query);
    return context.json(result);
  });

  routes.post("/shipments/:shipmentId/products", async (context) => {
    const body = parseOrThrow(
      createProductSchema.safeParse(await context.req.json()),
    );
    const result = await service.create(context.req.param("shipmentId"), body);
    return context.json(result, 201);
  });

  routes.patch("/products/:id", async (context) => {
    const body = parseOrThrow(
      updateProductSchema.safeParse(await context.req.json()),
    );
    const result = await service.update(context.req.param("id"), body);
    return context.json(result);
  });

  routes.delete("/products/:id", async (context) => {
    const result = await service.remove(context.req.param("id"));
    return context.json(result);
  });

  return routes;
}

export const productRoutes = createProductRoutes();

export function createProductRoutesWithDb(database: Database) {
  return createProductRoutes(createProductsService(database));
}
