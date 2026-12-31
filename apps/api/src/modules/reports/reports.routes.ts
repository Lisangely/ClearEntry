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
import {
  buildCommercialInvoiceExcel,
  buildCommercialInvoicePdf,
  commercialInvoiceExportWarnings,
} from "./commercial-invoice-export";
import { createProductsService } from "../products/products.service";
import { createShipmentsService } from "../shipments/shipments.service";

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

  routes.get("/shipments/:shipmentId/commercial-invoice.xlsx", async (context) => {
    const shipmentId = context.req.param("shipmentId");
    const shipment = await createShipmentsService().getById(shipmentId);
    const products = await createProductsService().list(shipmentId, {});
    const input = {
      shipmentReference: shipment.reference,
      companyName: shipment.company.name,
      currency: shipment.currency,
      containsReturnedGoods: Boolean(shipment.containsReturnedGoods),
      products: products.data,
    };
    const excel = buildCommercialInvoiceExcel(input);
    const warnings = commercialInvoiceExportWarnings(input);
    return new Response(new Uint8Array(excel), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="commercial-invoice-${shipment.reference}.xlsx"`,
        "X-ClearEntry-Review-Warnings": String(warnings.length),
      },
    });
  });

  routes.get("/shipments/:shipmentId/commercial-invoice.pdf", async (context) => {
    const shipmentId = context.req.param("shipmentId");
    const shipment = await createShipmentsService().getById(shipmentId);
    const products = await createProductsService().list(shipmentId, {});
    const input = {
      shipmentReference: shipment.reference,
      companyName: shipment.company.name,
      currency: shipment.currency,
      containsReturnedGoods: Boolean(shipment.containsReturnedGoods),
      products: products.data,
    };
    const pdf = await buildCommercialInvoicePdf(input);
    const warnings = commercialInvoiceExportWarnings(input);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="commercial-invoice-${shipment.reference}.pdf"`,
        "X-ClearEntry-Review-Warnings": String(warnings.length),
      },
    });
  });

  return routes;
}

export const reportsRoutes = createReportsRoutes();

export function createReportsRoutesWithDb(database: Database) {
  return createReportsRoutes(createComplianceReportService({ database }));
}
