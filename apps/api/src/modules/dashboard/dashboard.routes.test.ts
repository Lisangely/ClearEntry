import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DashboardSummaryResponse,
  ShipmentResponse,
  ShipmentStatus,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies, documents, shipments } from "../../database/schema";
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const id of createdDocumentIds.splice(0)) {
    await db.delete(documents).where(eq(documents.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function pdfBuffer(content = "dashboard") {
  return Buffer.from(
    `%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n1 0 obj\n<<>>\nendobj\n${content}\n%%EOF\n`,
  );
}

async function createCompany(name = "Dashboard Co") {
  const app = createApp();
  const response = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      code: `D${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      country: "United States",
      status: "active",
    }),
  });
  const body = (await response.json()) as CompanyResponse;
  expect(response.status).toBe(201);
  createdCompanyIds.push(body.data.id);
  return body.data;
}

async function createShipment(
  companyId: string,
  status: ShipmentStatus,
  referencePrefix = "DASH",
) {
  const app = createApp();
  const response = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: `${referencePrefix}-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status,
    }),
  });
  const body = (await response.json()) as ShipmentResponse;
  expect(response.status).toBe(201);
  createdShipmentIds.push(body.data.id);
  return body.data;
}

describe("dashboard API", () => {
  it("returns zeroed summary when no records exist for seeded entities", async () => {
    const app = createApp();
    const before = await app.request("/api/dashboard/summary");
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as DashboardSummaryResponse;

    const company = await createCompany("Empty Snapshot Co");
    const afterCompany = await app.request("/api/dashboard/summary");
    const afterCompanyBody =
      (await afterCompany.json()) as DashboardSummaryResponse;

    expect(afterCompanyBody.data.totals.companies).toBe(
      beforeBody.data.totals.companies + 1,
    );

    await db.delete(companies).where(eq(companies.id, company.id));
    createdCompanyIds.pop();
  });

  it("calculates summary cards, status distribution, and recent activity", async () => {
    const baselineApp = createApp();
    const baselineResponse = await baselineApp.request("/api/dashboard/summary");
    const baseline = (await baselineResponse.json()) as DashboardSummaryResponse;

    const companyA = await createCompany("Northbound Trading");
    const companyB = await createCompany("Southbound Logistics");

    const draft = await createShipment(companyA.id, "draft", "DFT");
    const activeA = await createShipment(companyA.id, "in_progress", "ACT");
    const activeB = await createShipment(companyB.id, "in_progress", "ACT");
    const review = await createShipment(companyB.id, "under_review", "REV");
    await createShipment(companyA.id, "completed", "CMP");
    await createShipment(companyB.id, "cancelled", "CAN");

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-dash-"));
    tempDirs.push(tempDir);
    const docsService = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docsService.upload(
      draft.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.pdf",
        mimeType: "application/pdf",
        buffer: pdfBuffer(),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const response = await app.request("/api/dashboard/summary");
    expect(response.status).toBe(200);
    const body = (await response.json()) as DashboardSummaryResponse;

    expect(body.data.totals.companies).toBe(baseline.data.totals.companies + 2);
    expect(body.data.totals.shipments).toBe(baseline.data.totals.shipments + 6);
    expect(body.data.totals.activeShipments).toBe(
      baseline.data.totals.activeShipments + 2,
    );
    expect(body.data.totals.underReviewShipments).toBe(
      baseline.data.totals.underReviewShipments + 1,
    );
    expect(body.data.totals.documents).toBe(
      baseline.data.totals.documents + 1,
    );

    const distribution = Object.fromEntries(
      body.data.statusDistribution.map((row) => [row.status, row.count]),
    );
    expect(body.data.statusDistribution).toHaveLength(5);
    expect(distribution.draft).toBe((baseline.data.statusDistribution.find((s) => s.status === "draft")?.count ?? 0) + 1);
    expect(distribution.in_progress).toBe(
      (baseline.data.statusDistribution.find((s) => s.status === "in_progress")
        ?.count ?? 0) + 2,
    );
    expect(distribution.under_review).toBe(
      (baseline.data.statusDistribution.find((s) => s.status === "under_review")
        ?.count ?? 0) + 1,
    );
    expect(distribution.completed).toBe(
      (baseline.data.statusDistribution.find((s) => s.status === "completed")
        ?.count ?? 0) + 1,
    );
    expect(distribution.cancelled).toBe(
      (baseline.data.statusDistribution.find((s) => s.status === "cancelled")
        ?.count ?? 0) + 1,
    );

    expect(
      body.data.recentShipments.some((row) => row.id === activeA.id),
    ).toBe(true);
    expect(
      body.data.recentShipments.some((row) => row.company.name === "Northbound Trading"),
    ).toBe(true);
    expect(
      body.data.recentShipments.find((row) => row.id === review.id),
    ).toMatchObject({
      originCountry: "China",
      destinationCountry: "United States",
      status: "under_review",
    });

    expect(
      body.data.recentActivity.some(
        (item) =>
          item.kind === "shipment_created" && item.shipmentId === activeB.id,
      ),
    ).toBe(true);
    expect(
      body.data.recentActivity.some(
        (item) =>
          item.kind === "document_uploaded" &&
          item.documentId === uploaded.data.id &&
          item.filename === "invoice.pdf",
      ),
    ).toBe(true);
  });
});
