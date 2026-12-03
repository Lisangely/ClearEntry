import {
  createCompanySchema,
  listCompaniesQuerySchema,
  updateCompanySchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  companiesService as defaultCompaniesService,
  createCompaniesService,
} from "./companies.service";

export function createCompanyRoutes(
  service: ReturnType<typeof createCompaniesService> = defaultCompaniesService,
) {
  const routes = new Hono();

  routes.get("/companies", async (context) => {
    const query = parseOrThrow(
      listCompaniesQuerySchema.safeParse({
        search: context.req.query("search") ?? undefined,
        status: context.req.query("status") ?? undefined,
      }),
    );

    const data = await service.list(query);
    return context.json({ data });
  });

  routes.post("/companies", async (context) => {
    const body = parseOrThrow(
      createCompanySchema.safeParse(await context.req.json()),
    );
    const data = await service.create(body);
    return context.json({ data }, 201);
  });

  routes.get("/companies/:id", async (context) => {
    const data = await service.getById(context.req.param("id"));
    return context.json({ data });
  });

  routes.patch("/companies/:id", async (context) => {
    const body = parseOrThrow(
      updateCompanySchema.safeParse(await context.req.json()),
    );
    const data = await service.update(context.req.param("id"), body);
    return context.json({ data });
  });

  return routes;
}

export const companyRoutes = createCompanyRoutes();

export function createCompanyRoutesWithDb(database: Database) {
  return createCompanyRoutes(createCompaniesService(database));
}
