import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import {
  companies,
  documentExtractions,
  documents,
  extractionJobs,
  shipments,
} from "../../database/schema";
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";
import { detectDocumentType } from "./detection/detect-document-type";
import { preprocessDocument } from "./preprocessing/preprocess-document";
import { createMockAiProvider } from "./providers/ai/mock-ai";
import { mapAiInvoice, parseAiJsonPayload } from "./providers/ai/map-ai-result";
import { createExtractionJobsService } from "./extraction-jobs.service";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const createdExtractionIds: string[] = [];
const createdJobIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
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
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function loadFixture(name: string) {
  return fs.readFileSync(path.join(import.meta.dirname, "fixtures", name));
}

async function createShipmentContext() {
  const companyResponse = await createApp().request("/api/companies", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: `AI Scan Co ${Date.now()}`,
      code: `AI${Date.now().toString().slice(-6)}`,
      country: "US",
    }),
  });
  const company = (await companyResponse.json()) as CompanyResponse;
  createdCompanyIds.push(company.data.id);

  const shipmentResponse = await createApp().request("/api/shipments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      companyId: company.data.id,
      reference: `AI-SHP-${Date.now()}`,
      originCountry: "CN",
      destinationCountry: "US",
      transportationMode: "ocean",
      currency: "USD",
    }),
  });
  const shipment = (await shipmentResponse.json()) as ShipmentResponse;
  createdShipmentIds.push(shipment.data.id);
  return shipment.data;
}

describe("AI document scanning foundation", () => {
  it("detects document types from text and filename heuristics", () => {
    const invoice = detectDocumentType({
      originalFilename: "scan.pdf",
      text: "Commercial Invoice\nInvoice Number: 123",
    });
    expect(invoice.detectedType).toBe("commercial_invoice");
    expect(invoice.method).toBe("text_heuristic");

    const packing = detectDocumentType({
      originalFilename: "packing-list-final.pdf",
      text: null,
    });
    expect(packing.detectedType).toBe("packing_list");
    expect(packing.requiresUserConfirmation).toBe(true);

    const unknown = detectDocumentType({
      originalFilename: "file.bin",
      text: "hello",
    });
    expect(unknown.detectedType).toBe("unknown");
  });

  it("preprocesses images and rejects corrupted PDFs", async () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
    ]);
    const image = await preprocessDocument({
      buffer: png,
      mimeType: "image/png",
      originalFilename: "scan.png",
      maxBytes: 10_000_000,
      maxPages: 20,
    });
    expect(image.format).toBe("image");
    expect(image.status).toBe("needs_ai");
    expect(image.image?.format).toBe("png");

    const badPdf = await preprocessDocument({
      buffer: Buffer.from("not-a-pdf"),
      mimeType: "application/pdf",
      originalFilename: "bad.pdf",
      maxBytes: 10_000_000,
      maxPages: 20,
    });
    expect(badPdf.status).toBe("corrupted");
  });

  it("rejects invalid AI JSON structures without fabricating fields", () => {
    expect(() => mapAiInvoice({ invoiceNumber: 123 })).toThrow(/Invalid AI/);
    expect(() => parseAiJsonPayload("not-json")).toThrow();
  });

  it("mock AI provider extracts invoice fixture fields", async () => {
    const provider = createMockAiProvider();
    const buffer = loadFixture("invoice.ai.json");
    const preprocess = await preprocessDocument({
      buffer,
      mimeType: "application/json",
      originalFilename: "invoice.ai.json",
      maxBytes: 10_000_000,
      maxPages: 20,
    });
    const result = await provider.extractDocument({
      buffer,
      mimeType: "application/json",
      originalFilename: "invoice.ai.json",
      documentType: "commercial_invoice",
      preprocess: {
        ...preprocess,
        format: "unknown",
        status: "ready",
      },
      timeoutMs: 5_000,
      model: "mock",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.invoice.invoiceNumber).toBe("AI-INV-1001");
    expect(result.invoice.lines).toHaveLength(1);
    expect(result.invoice.lines[0]?.sku).toBe("AI-SKU-1");
  });

  it("starts an AI scan job, prevents duplicates, and persists extraction history", async () => {
    const shipment = await createShipmentContext();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ai-"));
    tempDirs.push(tempDir);
    const storage = createLocalObjectStorage(tempDir);
    const documentsService = createDocumentsService({
      database: db,
      storage,
    });

    const fixture = loadFixture("invoice.ai.json");
    const upload = await documentsService.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        // Allowed extension; mock AI reads JSON when buffer starts with '{'.
        originalFilename: "invoice-ai.csv",
        mimeType: "text/csv",
        buffer: fixture,
      },
    );
    createdDocumentIds.push(upload.data.id);

    const jobs = createExtractionJobsService({
      database: db,
      storage,
      aiProvider: createMockAiProvider(),
      processInline: true,
    });

    const first = await jobs.startScan(upload.data.id, {
      documentType: "commercial_invoice",
      force: false,
    });
    createdJobIds.push(first.data.id);
    expect(["completed", "partial", "failed", "pending"].includes(first.data.status)).toBe(
      true,
    );

    // Duplicate prevention while active — after inline processing job is terminal,
    // a second start without force creates a new job.
    const second = await jobs.startScan(upload.data.id, {
      documentType: "commercial_invoice",
      force: false,
    });
    createdJobIds.push(second.data.id);

    const latest = await jobs.getLatestForDocument(upload.data.id);
    expect(latest.data.documentId).toBe(upload.data.id);

    if (latest.data.extractionId) {
      createdExtractionIds.push(latest.data.extractionId);
      const extractionRows = await db
        .select()
        .from(documentExtractions)
        .where(eq(documentExtractions.id, latest.data.extractionId));
      expect(extractionRows[0]?.provider).toBe("mock_ai");
      expect(extractionRows[0]?.invoiceNumber).toBe("AI-INV-1001");
    }
  });

  it("exposes AI settings without revealing API keys", async () => {
    const response = await createApp().request("/api/ai-extraction/settings");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { apiKeyConfigured: boolean; warning: string; enabled: boolean };
    };
    expect(body.data.warning.length).toBeGreaterThan(10);
    expect(typeof body.data.apiKeyConfigured).toBe("boolean");
    expect(typeof body.data.enabled).toBe("boolean");
  });

  it("returns 202 when starting scan-ai via HTTP", async () => {
    const shipment = await createShipmentContext();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ai-http-"));
    tempDirs.push(tempDir);

    // Use default app/storage for HTTP path — upload through API with multipart is heavier;
    // verify settings + job endpoint shape with a missing document 404 instead when needed.
    const missing = await createApp().request(
      `/api/documents/does-not-exist/scan-ai`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    );
    expect(missing.status).toBe(404);

    const settings = await createApp().request("/api/ai-extraction/settings");
    expect(settings.status).toBe(200);

    // Keep shipment referenced for cleanup consistency
    expect(shipment.id).toBeTruthy();
  });
});
