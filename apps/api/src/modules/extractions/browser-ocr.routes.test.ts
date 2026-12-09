import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DocumentExtractionResponse,
  ExtractionJobResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  documentExtractions,
  documents,
  extractionJobs,
  shipments,
} from "../../database/schema";
import * as tesseractOcr from "./ocr/tesseract-ocr";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const createdExtractionIds: string[] = [];
const createdJobIds: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const id of createdJobIds.splice(0)) {
    await db.delete(extractionJobs).where(eq(extractionJobs.id, id));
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
});

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Browser OCR Co",
      code: `B${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `BOCR-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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

describe("browser OCR routes", () => {
  it("accepts browser OCR text and saves ready_for_review without server Tesseract", async () => {
    vi.spyOn(tesseractOcr, "createTesseractOcr");
    const { app, shipment } = await seedShipment();
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from("%PDF-1.4 trailer<<>>\n%%EOF")], {
        type: "application/pdf",
      }),
      "packing-list.pdf",
    );
    form.append("documentType", "packing_list");
    const uploadResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      {
        method: "POST",
        body: form,
      },
    );
    expect(uploadResponse.status).toBe(201);
    const upload = (await uploadResponse.json()) as { data: { id: string } };
    createdDocumentIds.push(upload.data.id);

    const packingText = `
Packing List Number: PL-9001
Packing List Date: 2026-03-01
Shipper: Acme Export Co
Consignee: ClearEntry Imports
Shipment Reference: SHP-44
Total Packages: 12
SKU Description Qty UOM Cartons
A1 Widget 10 EA 2
`.trim();

    const submitResponse = await app.request(
      `/api/documents/${upload.data.id}/browser-ocr`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pages: [
            {
              pageNumber: 1,
              text: packingText,
              status: "completed",
            },
          ],
        }),
      },
    );
    expect(submitResponse.status).toBe(200);
    const jobBody = (await submitResponse.json()) as ExtractionJobResponse;
    createdJobIds.push(jobBody.data.id);
    expect(jobBody.data.provider).toBe("browser_ocr");
    expect(["completed", "partial"]).toContain(jobBody.data.status);

    const extractionResponse = await app.request(
      `/api/documents/${upload.data.id}/extraction`,
    );
    expect(extractionResponse.status).toBe(200);
    const extractionBody =
      (await extractionResponse.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);
    expect(extractionBody.data.provider).toBe("browser_ocr");
    expect(extractionBody.data.status).toBe("ready_for_review");
    expect(extractionBody.data.packingList?.packingListNumber).toBe("PL-9001");

    expect(tesseractOcr.createTesseractOcr).not.toHaveBeenCalled();
  });

  it("falls back to embedded PDF text when browser OCR yields zero packing lines", async () => {
    const fixturePath = "/tmp/tdsynnex.pdf";
    if (!fs.existsSync(fixturePath)) return;

    vi.spyOn(tesseractOcr, "createTesseractOcr");
    const { app, shipment } = await seedShipment();
    const form = new FormData();
    form.append(
      "file",
      new Blob([fs.readFileSync(fixturePath)], {
        type: "application/pdf",
      }),
      "1stBatch_TDSynnex_Oct26_ExportCopy_111826_3.pdf",
    );
    form.append("documentType", "packing_list");
    const uploadResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      { method: "POST", body: form },
    );
    expect(uploadResponse.status).toBe(201);
    const upload = (await uploadResponse.json()) as { data: { id: string } };
    createdDocumentIds.push(upload.data.id);

    const submitResponse = await app.request(
      `/api/documents/${upload.data.id}/browser-ocr`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pages: [
            {
              pageNumber: 1,
              text: "MOUSE\n72.00\nCN",
              status: "completed",
            },
          ],
        }),
      },
    );
    expect(submitResponse.status).toBe(200);
    const jobBody = (await submitResponse.json()) as ExtractionJobResponse;
    createdJobIds.push(jobBody.data.id);
    expect(["completed", "partial"]).toContain(jobBody.data.status);

    const extractionResponse = await app.request(
      `/api/documents/${upload.data.id}/extraction`,
    );
    expect(extractionResponse.status).toBe(200);
    const extractionBody =
      (await extractionResponse.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);
    expect(extractionBody.data.status).toBe("ready_for_review");
    expect(extractionBody.data.packingList?.lines.length ?? 0).toBeGreaterThanOrEqual(
      30,
    );
    expect(extractionBody.data.packingList?.lines[0]?.description).toMatch(
      /mouse/i,
    );
    expect(tesseractOcr.createTesseractOcr).not.toHaveBeenCalled();
  });

  it("marks stuck Waiting browser OCR jobs failed so Scan can retry", async () => {
    const { app, shipment } = await seedShipment();
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from("%PDF-1.4 trailer<<>>\n%%EOF")], {
        type: "application/pdf",
      }),
      "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
    );
    form.append("documentType", "commercial_invoice");
    const uploadResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      { method: "POST", body: form },
    );
    expect(uploadResponse.status).toBe(201);
    const upload = (await uploadResponse.json()) as { data: { id: string } };
    createdDocumentIds.push(upload.data.id);

    const jobId = createId();
    const now = new Date();
    await db.insert(extractionJobs).values({
      id: jobId,
      documentId: upload.data.id,
      shipmentId: shipment.id,
      status: "extracting_text",
      provider: "browser_ocr",
      model: null,
      documentType: "commercial_invoice",
      detectionMethod: "user_selected",
      detectionWarningsJson: "[]",
      progressLabel: "Waiting for browser OCR",
      attemptCount: 0,
      maxAttempts: 1,
      errorMessage: null,
      extractionId: null,
      preprocessingJson: null,
      usageJson: null,
      force: false,
      startedAt: now,
      finishedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    createdJobIds.push(jobId);

    const failResponse = await app.request(
      `/api/documents/${upload.data.id}/browser-ocr/cancel`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId,
          asFailed: true,
          errorMessage: "Browser OCR could not load Tesseract assets",
        }),
      },
    );
    expect(failResponse.status).toBe(200);
    const failBody = (await failResponse.json()) as ExtractionJobResponse;
    expect(failBody.data.status).toBe("failed");
    expect(failBody.data.errorMessage).toMatch(/Tesseract assets/i);
  });
});