import { createComplianceReportSchema } from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { parseOrThrow } from "../../lib/parse";
import {
  complianceReportService as defaultComplianceReportService,
  createComplianceReportService,
} from "./compliance-report.service";
import { buildComplianceReportExcel } from "./excel-export";
import { buildComplianceReportPdf } from "./pdf-export";

export function createReportsRoutes(
  service: ReturnType<typeof createComplianceReportService> = defaultComplianceReportService,
) {
  const routes = new Hono();

  routes.get("/shipments/:shipmentId/compliance-report", async (context) => {
    const result = await service.getLatestOrPreview(
      context.req.param("shipmentId"),
    );
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/compliance-reports", async (context) => {
    const result = await service.listReports(context.req.param("shipmentId"));
    return context.json(result);
  });

  routes.post("/shipments/:shipmentId/compliance-reports", async (context) => {
    const body = parseOrThrow(
      createComplianceReportSchema.safeParse(
        (await context.req.json().catch(() => ({}))) ?? {},
      ),
    );
    const result = await service.generateReport(
      context.req.param("shipmentId"),
      body,
    );
    return context.json(result, result.meta.deduplicated ? 200 : 201);
  });

  routes.get("/compliance-reports/:reportId", async (context) => {
    const result = await service.getReport(context.req.param("reportId"));
    return context.json(result);
  });

  routes.get("/compliance-reports/:reportId/pdf", async (context) => {
    const report = await service.getReport(context.req.param("reportId"));
    const pdf = await buildComplianceReportPdf(report.data.snapshot);
    const filename = `clearentry-compliance-${report.data.snapshot.reportInformation.shipmentReference}-v${report.data.reportVersion}.pdf`;
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  });

  routes.get("/compliance-reports/:reportId/excel", async (context) => {
    const report = await service.getReport(context.req.param("reportId"));
    const excel = buildComplianceReportExcel(report.data.snapshot);
    const filename = `clearentry-compliance-${report.data.snapshot.reportInformation.shipmentReference}-v${report.data.reportVersion}.xlsx`;
    return new Response(new Uint8Array(excel), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  });

  return routes;
}

export const reportsRoutes = createReportsRoutes();

export function createReportsRoutesWithDb(database: Database) {
  return createReportsRoutes(createComplianceReportService({ database }));
}
