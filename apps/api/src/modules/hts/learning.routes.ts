import { Hono } from "hono";
import type { Database } from "../../database/client";
import { HttpError } from "../../lib/http-error";
import { createContinuousLearningService } from "./continuous-learning.service";
import { createLayoutFingerprintService } from "./layout-fingerprint.service";
import { createLearningBackfillService } from "./learning-backfill.service";
import { createLearningRejectedScopesService } from "./learning-rejected-scopes.service";

export function createLearningRoutes(options?: { database?: Database }) {
  const routes = new Hono();
  const learning = createContinuousLearningService(options);
  const layouts = createLayoutFingerprintService(options);
  const backfill = createLearningBackfillService(options);
  const rejected = createLearningRejectedScopesService(options);

  routes.get("/learning/events", async (context) => {
    const companyId = context.req.query("companyId")?.trim();
    if (!companyId) {
      throw new HttpError(400, "companyId query parameter is required");
    }
    const eventType = context.req.query("eventType")?.trim();
    const limit = Number(context.req.query("limit") ?? "50");
    const data = await learning.listForCompany(companyId, {
      eventType: eventType || undefined,
      limit: Number.isFinite(limit) ? limit : 50,
    });
    return context.json({ data });
  });

  routes.get("/learning/layout-fingerprints", async (context) => {
    const companyId = context.req.query("companyId")?.trim();
    if (!companyId) {
      throw new HttpError(400, "companyId query parameter is required");
    }
    const enabledOnly = context.req.query("enabledOnly") === "true";
    const data = await layouts.listForCompany(companyId, { enabledOnly });
    return context.json({ data });
  });

  routes.post("/learning/layout-fingerprints/:id/disable", async (context) => {
    const companyId = context.req.query("companyId")?.trim();
    if (!companyId) {
      throw new HttpError(400, "companyId query parameter is required");
    }
    const id = context.req.param("id");
    const ok = await layouts.disable(id, companyId);
    if (!ok) throw new HttpError(404, "Layout fingerprint not found");
    return context.json({ data: { id, disabled: true } });
  });

  routes.get("/learning/rejected-scopes", async (context) => {
    const companyId = context.req.query("companyId")?.trim();
    const productName = context.req.query("productName")?.trim();
    if (!companyId || !productName) {
      throw new HttpError(
        400,
        "companyId and productName query parameters are required",
      );
    }
    const countryOfOrigin = context.req.query("countryOfOrigin")?.trim() || null;
    const data = await rejected.listForProduct({
      companyId,
      productName,
      countryOfOrigin,
    });
    return context.json({ data });
  });

  routes.post("/learning/backfill/preview", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      companyId?: string;
    };
    const companyId =
      body.companyId?.trim() || context.req.query("companyId")?.trim();
    if (!companyId) {
      throw new HttpError(400, "companyId is required");
    }
    const data = await backfill.preview(companyId);
    return context.json({ data });
  });

  routes.post("/learning/backfill/apply", async (context) => {
    const body = (await context.req.json().catch(() => ({}))) as {
      companyId?: string;
      confirmApply?: boolean;
    };
    const companyId = body.companyId?.trim();
    if (!companyId) {
      throw new HttpError(400, "companyId is required");
    }
    const confirmApply = body.confirmApply === true;
    const result = await backfill.apply(companyId, { confirmApply });
    if (!result.applied) {
      return context.json(
        {
          data: result,
          meta: {
            confirmApplyReceived: confirmApply,
            dryRunOnly: true,
          },
        },
        409,
      );
    }
    return context.json({
      data: result,
      meta: {
        confirmApplyReceived: true,
        dryRunOnly: false,
      },
    });
  });

  return routes;
}

export const learningRoutes = createLearningRoutes();
