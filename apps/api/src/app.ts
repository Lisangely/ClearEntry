import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { authConfigRoutes } from "./auth/auth-config.routes";
import {
  createSupabaseAuthMiddleware,
  type AppVariables,
} from "./auth/supabase-auth";
import { resolveCompanyMemberships } from "./auth/memberships";
import { env } from "./config";
import type { Database } from "./database/client";
import { errorHandler } from "./middleware/error-handler";
import {
  companyRoutes,
  createCompanyRoutesWithDb,
} from "./modules/companies/companies.routes";
import {
  createDashboardRoutesWithDb,
  dashboardRoutes,
} from "./modules/dashboard/dashboard.routes";
import { healthRoutes } from "./modules/health/health.routes";
import {
  createDocumentRoutesWithDb,
  documentRoutes,
} from "./modules/documents/documents.routes";
import {
  comparisonRoutes,
  createComparisonRoutesWithDb,
} from "./modules/comparisons/comparisons.routes";
import {
  createExtractionRoutesWithDb,
  extractionRoutes,
} from "./modules/extractions/extractions.routes";
import {
  createDutiesRoutesWithDb,
  dutiesRoutes,
} from "./modules/duties/duties.routes";
import {
  createHtsRoutesWithDb,
  htsRoutes,
} from "./modules/hts/hts.routes";
import {
  createReturnedGoodsRoutesWithDb,
  returnedGoodsRoutes,
} from "./modules/hts/returned-goods.routes";
import {
  createLearningRoutes,
  learningRoutes,
} from "./modules/hts/learning.routes";
import {
  createTradeRemediesRoutesWithDb,
  tradeRemediesRoutes,
} from "./modules/trade-remedies/trade-remedies.routes";
import {
  createReportsRoutesWithDb,
  reportsRoutes,
} from "./modules/reports/reports.routes";
import {
  createAuditRoutesWithDb,
  auditRoutes,
} from "./modules/audit/audit.routes";
import {
  createProductRoutesWithDb,
  productRoutes,
} from "./modules/products/products.routes";
import {
  createProductComplianceRoutesWithDb,
  productComplianceRoutes,
} from "./modules/product-compliance/product-compliance.routes";
import {
  createShipmentRoutesWithDb,
  shipmentRoutes,
} from "./modules/shipments/shipments.routes";
import {
  bugReportRoutes,
  createBugReportRoutesWithDb,
} from "./modules/bug-reports/bug-reports.routes";
import { createStaticWebMiddleware } from "./static-web";

export function createApp(options?: {
  db?: Database;
  documentsRoot?: string;
  serveWeb?: boolean;
}) {
  const app = new Hono<{ Variables: AppVariables }>();

  if (process.env.NODE_ENV !== "test") {
    app.use("*", logger());
  }

  app.use(
    "/api/*",
    cors({
      origin: env.corsOrigin,
    }),
  );

  app.route("/api", healthRoutes);
  app.route("/api", authConfigRoutes);

  if (env.supabaseUrl && env.supabaseServiceRoleKey) {
    const authMiddleware = createSupabaseAuthMiddleware({
      url: env.supabaseUrl,
      serviceRoleKey: env.supabaseServiceRoleKey,
      required: env.authRequired,
      resolveMemberships: resolveCompanyMemberships,
    });
    app.use("/api/*", async (context, next) => {
      // Public bootstrap + Render health checks must work without a JWT.
      const path = context.req.path;
      if (
        path === "/api/health" ||
        path === "/health" ||
        path === "/api/version" ||
        path === "/version" ||
        path === "/api/auth/config" ||
        path === "/auth/config"
      ) {
        await next();
        return;
      }
      return authMiddleware(context, next);
    });
  }
  app.route(
    "/api",
    options?.db ? createDashboardRoutesWithDb(options.db) : dashboardRoutes,
  );
  app.route(
    "/api",
    options?.db ? createCompanyRoutesWithDb(options.db) : companyRoutes,
  );
  app.route(
    "/api",
    options?.db ? createShipmentRoutesWithDb(options.db) : shipmentRoutes,
  );
  app.route(
    "/api",
    options?.db ? createProductRoutesWithDb(options.db) : productRoutes,
  );
  app.route(
    "/api",
    options?.db
      ? createProductComplianceRoutesWithDb(options.db)
      : productComplianceRoutes,
  );
  app.route(
    "/api",
    options?.db
      ? createDocumentRoutesWithDb(options.db, options.documentsRoot)
      : documentRoutes,
  );
  app.route(
    "/api",
    options?.db
      ? createExtractionRoutesWithDb(options.db, options.documentsRoot)
      : extractionRoutes,
  );
  app.route(
    "/api",
    options?.db ? createComparisonRoutesWithDb(options.db) : comparisonRoutes,
  );
  app.route(
    "/api",
    options?.db ? createHtsRoutesWithDb(options.db) : htsRoutes,
  );
  app.route(
    "/api",
    options?.db
      ? createReturnedGoodsRoutesWithDb(options.db)
      : returnedGoodsRoutes,
  );
  app.route(
    "/api",
    options?.db ? createLearningRoutes({ database: options.db }) : learningRoutes,
  );
  app.route(
    "/api",
    options?.db ? createDutiesRoutesWithDb(options.db) : dutiesRoutes,
  );
  app.route(
    "/api",
    options?.db
      ? createTradeRemediesRoutesWithDb(options.db)
      : tradeRemediesRoutes,
  );
  app.route(
    "/api",
    options?.db ? createReportsRoutesWithDb(options.db) : reportsRoutes,
  );
  app.route(
    "/api",
    options?.db ? createAuditRoutesWithDb(options.db) : auditRoutes,
  );
  app.route(
    "/api",
    options?.db ? createBugReportRoutesWithDb(options.db) : bugReportRoutes,
  );

  const serveWeb = options?.serveWeb ?? env.serveWeb;
  if (serveWeb && process.env.NODE_ENV !== "test") {
    app.use("*", createStaticWebMiddleware({ repoRoot: env.repoRoot }));
  }

  app.notFound((context) => {
    if (context.req.path.startsWith("/api")) {
      return context.json({ error: "Not found" }, 404);
    }
    return context.json({ error: "Not found" }, 404);
  });
  app.onError(errorHandler);

  return app;
}
