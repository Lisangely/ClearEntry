import {
  importAdcvdCasesBatchSchema,
  importTariffMeasuresBatchSchema,
  reviewProductAdcvdSchema,
  reviewProductTariffSchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  additionalTariffService as defaultAdditionalTariffService,
  createAdditionalTariffService,
} from "./additional-tariff.service";
import {
  adCvdReviewService as defaultAdCvdReviewService,
  createAdCvdReviewService,
} from "./adcvd-review.service";

export function createTradeRemediesRoutes(
  additionalService: ReturnType<typeof createAdditionalTariffService> = defaultAdditionalTariffService,
  adcvdService: ReturnType<typeof createAdCvdReviewService> = defaultAdCvdReviewService,
) {
  const routes = new Hono();

  routes.get("/tariff-measures", async (context) => {
    const result = await additionalService.listMeasures({
      measureType: context.req.query("measureType") || undefined,
      q: context.req.query("q") || undefined,
    });
    return context.json(result);
  });

  routes.get("/tariff-measures/:id", async (context) => {
    const result = await additionalService.getMeasure(context.req.param("id"));
    return context.json(result);
  });

  routes.post("/tariff-measures/import", async (context) => {
    const body = parseOrThrow(
      importTariffMeasuresBatchSchema.safeParse(await context.req.json()),
    );
    const result = await additionalService.importMeasures(body);
    return context.json(result, 201);
  });

  routes.get("/products/:productId/additional-tariffs", async (context) => {
    const entryDate = context.req.query("entryDate") || undefined;
    const result = await additionalService.evaluateProduct(
      context.req.param("productId"),
      { entryDate: entryDate ?? null },
    );
    return context.json(result);
  });

  routes.post(
    "/products/:productId/additional-tariffs/review",
    async (context) => {
      const body = parseOrThrow(
        reviewProductTariffSchema.safeParse(await context.req.json()),
      );
      const result = await additionalService.reviewProduct(
        context.req.param("productId"),
        body,
      );
      return context.json(result, 201);
    },
  );

  routes.get("/products/:productId/adcvd-review", async (context) => {
    const result = await adcvdService.evaluateProduct(
      context.req.param("productId"),
    );
    return context.json(result);
  });

  routes.post("/products/:productId/adcvd-review", async (context) => {
    const body = parseOrThrow(
      reviewProductAdcvdSchema.safeParse(await context.req.json()),
    );
    const result = await adcvdService.reviewProduct(
      context.req.param("productId"),
      body,
    );
    return context.json(result, 201);
  });

  routes.post("/adcvd-cases/import", async (context) => {
    const body = parseOrThrow(
      importAdcvdCasesBatchSchema.safeParse(await context.req.json()),
    );
    const result = await adcvdService.importCases(body);
    return context.json(result, 201);
  });

  routes.get("/adcvd-cases", async (context) => {
    const result = await adcvdService.listCases({
      country: context.req.query("country") || undefined,
      q: context.req.query("q") || undefined,
    });
    return context.json(result);
  });

  routes.get(
    "/shipments/:shipmentId/trade-remedies-summary",
    async (context) => {
      const summary = await additionalService.getShipmentSummary(
        context.req.param("shipmentId"),
      );
      const potentialAdcvdCases = await adcvdService.countPotentialForShipment(
        context.req.param("shipmentId"),
      );

      const products = [];
      for (const product of summary.data.products) {
        const adcvd = await adcvdService.evaluateProduct(product.productId);
        products.push({
          ...product,
          adcvdStatus:
            adcvd.data.potentialCases.length > 0
              ? "Potential AD/CVD Exposure"
              : "No Stored Potential Cases",
        });
      }

      return context.json({
        data: {
          ...summary.data,
          potentialAdcvdCases,
          products,
        },
      });
    },
  );

  return routes;
}

export const tradeRemediesRoutes = createTradeRemediesRoutes();

export function createTradeRemediesRoutesWithDb(database: Database) {
  return createTradeRemediesRoutes(
    createAdditionalTariffService({ database }),
    createAdCvdReviewService({ database }),
  );
}
