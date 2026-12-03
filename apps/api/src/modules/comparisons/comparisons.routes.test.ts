import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DocumentComparisonResponse,
  DocumentExtractionResponse,
  ImportExtractionResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  documentComparisonResults,
  documentComparisons,
  documentExtractions,
  documents,
  products,
  shipments,
} from "../../database/schema";
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const createdExtractionIds: string[] = [];
const createdProductIds: string[] = [];
const createdComparisonIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const id of createdComparisonIds.splice(0)) {
    await db
      .delete(documentComparisonResults)
      .where(eq(documentComparisonResults.comparisonId, id));
    await db.delete(documentComparisons).where(eq(documentComparisons.id, id));
  }
  for (const id of createdProductIds.splice(0)) {
    await db.delete(products).where(eq(products.id, id));
  }
  for (const id of createdExtractionIds.splice(0)) {
    await db.delete(documentExtractions).where(eq(documentExtractions.id, id));
  }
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

function loadFixture(name: string) {
  return fs.readFileSync(
    path.join(import.meta.dirname, "../extractions/fixtures", name),
  );
}

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Comparison Test Co",
      code: `C${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `CMP-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
  return shipmentBody.data;
}

async function approveInvoiceAndPacking(shipmentId: string) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-cmp-"));
  tempDirs.push(tempDir);
  const docs = createDocumentsService({
    database: db,
    storage: createLocalObjectStorage(tempDir),
  });
  const app = createApp({ db, documentsRoot: tempDir });

  const invoiceDoc = await docs.upload(
    shipmentId,
    { documentType: "commercial_invoice" },
    {
      originalFilename: "invoice.csv",
      mimeType: "text/csv",
      buffer: loadFixture("sample-commercial-invoice.csv"),
    },
  );
  createdDocumentIds.push(invoiceDoc.data.id);

  const packingDoc = await docs.upload(
    shipmentId,
    { documentType: "packing_list" },
    {
      originalFilename: "packing.csv",
      mimeType: "text/csv",
      buffer: loadFixture("sample-packing-list.csv"),
    },
  );
  createdDocumentIds.push(packingDoc.data.id);

  const invoiceExtracted = await app.request(
    `/api/documents/${invoiceDoc.data.id}/extract`,
    { method: "POST" },
  );
  const invoiceBody =
    (await invoiceExtracted.json()) as DocumentExtractionResponse;
  createdExtractionIds.push(invoiceBody.data.id);

  // Create quantity mismatch for comparison coverage
  await app.request(`/api/documents/${invoiceDoc.data.id}/review`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lines: invoiceBody.data.invoice.lines.map((line) =>
        line.sku === "LCD-24" ? { ...line, quantity: 500 } : line,
      ),
      acknowledgeWarnings: true,
    }),
  });

  const invoiceApproved = await app.request(
    `/api/documents/${invoiceDoc.data.id}/review/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acknowledgeWarnings: true }),
    },
  );
  const invoiceApprovedBody =
    (await invoiceApproved.json()) as ImportExtractionResponse;
  createdProductIds.push(...invoiceApprovedBody.data.importedProductIds);

  const packingExtracted = await app.request(
    `/api/documents/${packingDoc.data.id}/extract`,
    { method: "POST" },
  );
  const packingBody =
    (await packingExtracted.json()) as DocumentExtractionResponse;
  createdExtractionIds.push(packingBody.data.id);

  const packingApproved = await app.request(
    `/api/documents/${packingDoc.data.id}/review/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acknowledgeWarnings: true }),
    },
  );
  expect(packingApproved.status).toBe(200);

  return {
    app,
    invoiceDocumentId: invoiceDoc.data.id,
    packingListDocumentId: packingDoc.data.id,
  };
}

describe("comparisons API", () => {
  it("compares approved invoice and packing list and stores quantity mismatches", async () => {
    const shipment = await seedShipment();
    const { app, invoiceDocumentId, packingListDocumentId } =
      await approveInvoiceAndPacking(shipment.id);

    const response = await app.request(
      `/api/shipments/${shipment.id}/comparisons`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceDocumentId,
          packingListDocumentId,
        }),
      },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as DocumentComparisonResponse;
    createdComparisonIds.push(body.data.id);

    expect(body.data.status).toBe("active");
    expect(body.data.results?.length).toBeGreaterThan(0);
    const lcd = body.data.results?.find((row) => row.sku === "LCD-24");
    expect(lcd?.matchStatus).toBe("mismatch");
    expect(lcd?.quantityDifference).toBe(400);

    const duplicate = await app.request(
      `/api/shipments/${shipment.id}/comparisons`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceDocumentId,
          packingListDocumentId,
        }),
      },
    );
    expect(duplicate.status).toBe(201);
    const duplicateBody =
      (await duplicate.json()) as DocumentComparisonResponse;
    expect(duplicateBody.data.id).toBe(body.data.id);
  });

  it("saves review notes and resolves discrepancies", async () => {
    const shipment = await seedShipment();
    const { app, invoiceDocumentId, packingListDocumentId } =
      await approveInvoiceAndPacking(shipment.id);

    const created = await app.request(
      `/api/shipments/${shipment.id}/comparisons`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceDocumentId,
          packingListDocumentId,
        }),
      },
    );
    const body = (await created.json()) as DocumentComparisonResponse;
    createdComparisonIds.push(body.data.id);
    const resultId = body.data.results?.[0]?.id;
    expect(resultId).toBeTruthy();

    const updated = await app.request(`/api/comparison-results/${resultId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reviewStatus: "resolved",
        reviewNotes: "Verified with warehouse count",
      }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as {
      data: { reviewStatus: string; reviewNotes: string | null };
    };
    expect(updatedBody.data.reviewStatus).toBe("resolved");
    expect(updatedBody.data.reviewNotes).toBe("Verified with warehouse count");
  });

  it("prevents cross-shipment comparisons", async () => {
    const shipmentA = await seedShipment();
    const shipmentB = await seedShipment();
    const prepared = await approveInvoiceAndPacking(shipmentA.id);

    const response = await prepared.app.request(
      `/api/shipments/${shipmentB.id}/comparisons`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceDocumentId: prepared.invoiceDocumentId,
          packingListDocumentId: prepared.packingListDocumentId,
        }),
      },
    );
    expect(response.status).toBe(404);
  });
});
