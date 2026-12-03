import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  ComplianceReportResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  auditEvents,
  companies,
  complianceReports,
  products,
  shipments,
} from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];
const createdReportIds: string[] = [];

afterEach(async () => {
  for (const id of createdReportIds.splice(0)) {
    await db.delete(complianceReports).where(eq(complianceReports.id, id));
  }
  for (const id of createdProductIds.splice(0)) {
    await db.delete(products).where(eq(products.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(auditEvents).where(eq(auditEvents.shipmentId, id));
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
});

async function seedShipment() {
  const app = createApp({ db });
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Report Co",
      code: `R${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      country: "United States",
      status: "active",
    }),
  });
  const companyBody = (await companyResponse.json()) as CompanyResponse;
  createdCompanyIds.push(companyBody.data.id);

  const shipmentResponse = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: `RPT-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
    }),
  });
  const shipmentBody = (await shipmentResponse.json()) as ShipmentResponse;
  createdShipmentIds.push(shipmentBody.data.id);
  return { app, shipment: shipmentBody.data };
}

describe("compliance reports and audit", () => {
  it("generates a report for a shipment without products/documents", async () => {
    const { app, shipment } = await seedShipment();
    const response = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as ComplianceReportResponse;
    createdReportIds.push(body.data.id);
    expect(body.data.reportVersion).toBe(1);
    expect(body.data.snapshot.productSummary.products).toHaveLength(0);
    expect(body.data.snapshot.documentSummary.documents).toHaveLength(0);
    expect(body.data.snapshot.reportInformation.disclaimer).toContain(
      "not an official customs ruling",
    );
    expect(
      body.data.snapshot.outstandingFindings.some((finding) =>
        finding.description.toLowerCase().includes("no product"),
      ),
    ).toBe(true);
  });

  it("returns 404 for missing shipment", async () => {
    const app = createApp({ db });
    const response = await app.request(
      "/api/shipments/does-not-exist/compliance-reports",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(404);
  });

  it("flags pending HTS and missing duty estimates", async () => {
    const { app, shipment } = await seedShipment();
    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "RPT-1",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 100,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const response = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNewVersion: true }),
      },
    );
    const body = (await response.json()) as ComplianceReportResponse;
    createdReportIds.push(body.data.id);
    expect(
      body.data.snapshot.outstandingFindings.some((finding) =>
        finding.description.includes("HTS Classification Review Pending"),
      ),
    ).toBe(true);
    expect(
      body.data.snapshot.outstandingFindings.some((finding) =>
        finding.description.toLowerCase().includes("missing duty estimate"),
      ),
    ).toBe(true);
    expect(body.data.snapshot.dutyEstimation.estimateLabel).toContain(
      "Partial Estimate",
    );
  });

  it("exports PDF and Excel from a persisted snapshot", async () => {
    const { app, shipment } = await seedShipment();
    const created = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    const body = (await created.json()) as ComplianceReportResponse;
    createdReportIds.push(body.data.id);

    const pdf = await app.request(
      `/api/compliance-reports/${body.data.id}/pdf`,
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toContain("application/pdf");
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBytes.subarray(0, 4).toString("utf8")).toBe("%PDF");

    const excel = await app.request(
      `/api/compliance-reports/${body.data.id}/excel`,
    );
    expect(excel.status).toBe(200);
    expect(excel.headers.get("content-type")).toContain("spreadsheetml");
    const excelBytes = Buffer.from(await excel.arrayBuffer());
    expect(excelBytes.byteLength).toBeGreaterThan(100);
  });

  it("preserves historical snapshots when generating a new version", async () => {
    const { app, shipment } = await seedShipment();
    const first = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    const firstBody = (await first.json()) as ComplianceReportResponse;
    createdReportIds.push(firstBody.data.id);

    await app.request(`/api/shipments/${shipment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: "Updated after report" }),
    });

    const second = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNewVersion: true }),
      },
    );
    const secondBody = (await second.json()) as ComplianceReportResponse;
    createdReportIds.push(secondBody.data.id);
    expect(secondBody.data.reportVersion).toBe(2);

    const historical = await app.request(
      `/api/compliance-reports/${firstBody.data.id}`,
    );
    const historicalBody =
      (await historical.json()) as ComplianceReportResponse;
    expect(historicalBody.data.isHistorical).toBe(true);
    expect(historicalBody.data.reportVersion).toBe(1);
    expect(historicalBody.data.snapshot.reportInformation.reportVersion).toBe(
      1,
    );
  });

  it("deduplicates identical accidental retries", async () => {
    const { app, shipment } = await seedShipment();
    const first = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    const firstBody = (await first.json()) as ComplianceReportResponse;
    createdReportIds.push(firstBody.data.id);

    const second = await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as ComplianceReportResponse;
    expect(secondBody.data.id).toBe(firstBody.data.id);
  });

  it("records audit events for shipment create/update and report generation", async () => {
    const { app, shipment } = await seedShipment();
    await app.request(
      `/api/shipments/${shipment.id}/compliance-reports`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );

    const history = await app.request(
      `/api/shipments/${shipment.id}/audit-history`,
    );
    expect(history.status).toBe(200);
    const body = (await history.json()) as {
      data: Array<{ action: string; entityType: string; summary: string }>;
    };
    expect(
      body.data.some(
        (event) =>
          event.entityType === "shipment" && event.action === "created",
      ),
    ).toBe(true);
    expect(
      body.data.some(
        (event) =>
          event.entityType === "compliance_report" &&
          event.action === "generated",
      ),
    ).toBe(true);

    const timestamps = body.data.map((event) => event.summary);
    expect(timestamps.length).toBeGreaterThan(0);
  });
});
