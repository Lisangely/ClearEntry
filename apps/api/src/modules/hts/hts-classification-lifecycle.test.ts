import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as XLSX from "xlsx";
import type {
  CompanyResponse,
  DocumentExtractionResponse,
  HtsAutoApprovalRecord,
  ImportExtractionResponse,
  ProductListResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  documentExtractions,
  documents,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  htsRecommendationRuns,
  products,
  shipments,
} from "../../database/schema";
import { htsAutoApprovals } from "../../database/schema/hts-auto-approval";
import { htsClassificationJobs } from "../../database/schema/hts-classification-jobs";
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";
import {
  evaluateHtsAutoApproval,
  relatedActiveHtsBranchExists,
  type AutoApprovalEditionCode,
} from "./hts-auto-approval";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import {
  previewHtsClassificationBackfill,
  resumeInterruptedClassificationJobs,
  waitForProductsClassification,
} from "./hts-import-classification";
import { getAutoApprovalForProduct } from "./hts-auto-approval.store";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const createdExtractionIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const id of createdShipmentIds) {
    await db.delete(products).where(eq(products.shipmentId, id));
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

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Lifecycle Co",
      code: `L${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      country: "United States",
      status: "active",
    }),
  });
  const companyBody = (await companyResponse.json()) as CompanyResponse;
  expect(companyResponse.status).toBe(201);
  createdCompanyIds.push(companyBody.data.id);

  const shipmentResponse = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: `LIFE-${createId().replaceAll("-", "").slice(0, 6).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
    }),
  });
  const shipmentBody = (await shipmentResponse.json()) as ShipmentResponse;
  expect(shipmentResponse.status).toBe(201);
  createdShipmentIds.push(shipmentBody.data.id);
  return { app, shipment: shipmentBody.data };
}

async function seedEdition() {
  await db.update(htsEditions).set({ isActive: false });
  const editionId = createId();
  await db.insert(htsEditions).values({
    id: editionId,
    editionLabel: "HTS lifecycle edition",
    source: "USITC Harmonized Tariff Schedule",
    isActive: true,
    importStatus: "completed",
  });
  const codes = [
    ["8471.30.0100", "Portable automatic data processing machine laptop"],
    ["8471.60.8000", "Optical scanner input unit"],
    ["8518.30.2000", "Headphones and earphones headset"],
    ["4810.22.5044", "Paper coated for writing"],
    ["8302.50.0000", "Monitor arm mounting bracket"],
  ] as const;
  for (const [code, description] of codes) {
    await db.insert(htsCodes).values({
      id: createId(),
      editionId,
      htsCode: code,
      normalizedCode: code.replace(/\D/g, ""),
      description,
      classificationLevel: "statistical",
    });
  }
  return editionId;
}

async function createProduct(
  app: ReturnType<typeof createApp>,
  shipmentId: string,
  input: {
    sku: string;
    description: string;
    htsCode?: string | null;
    productName?: string;
    notes?: string | null;
  },
) {
  const response = await app.request(`/api/shipments/${shipmentId}/products`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sku: input.sku,
      productName: input.productName ?? input.description,
      description: input.description,
      htsCode: input.htsCode ?? null,
      notes:
        input.notes !== undefined
          ? input.notes
          : input.htsCode
            ? `Document HTS: ${input.htsCode}`
            : null,
      countryOfOrigin: "China",
      quantity: 2,
      unitOfMeasure: "EA",
      unitPrice: 10,
    }),
  });
  const body = (await response.json()) as ProductResponse;
  expect(response.status).toBe(201);
  return body.data;
}

async function listApprovals(app: ReturnType<typeof createApp>, shipmentId: string) {
  const response = await app.request(`/api/shipments/${shipmentId}/hts-auto-approvals`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: HtsAutoApprovalRecord[] }).data;
}

function packingWorkbook(rows: Array<[string, string, number, string]>) {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["HTS Code", "Description", "Qty", "COO", "Unit Price"],
    ...rows.map((row) => [...row, 5]),
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Packing");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

async function importDocument(
  shipmentId: string,
  documentType: "packing_list" | "commercial_invoice",
  filename: string,
  mimeType: string,
  buffer: Buffer,
) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-hts-life-"));
  tempDirs.push(tempDir);
  const docs = createDocumentsService({
    database: db,
    storage: createLocalObjectStorage(tempDir),
  });
  const uploaded = await docs.upload(
    shipmentId,
    { documentType },
    { originalFilename: filename, mimeType, buffer },
  );
  createdDocumentIds.push(uploaded.data.id);
  const app = createApp({ db, documentsRoot: tempDir });
  const extracted = await app.request(`/api/documents/${uploaded.data.id}/extract`, {
    method: "POST",
  });
  const body = (await extracted.json()) as DocumentExtractionResponse;
  if (body.data?.id) createdExtractionIds.push(body.data.id);
  expect(extracted.status).toBe(201);
  await app.request(`/api/documents/${uploaded.data.id}/review`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acknowledgeWarnings: true }),
  });
  const approved = await app.request(
    `/api/documents/${uploaded.data.id}/review/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acknowledgeWarnings: true }),
    },
  );
  const approvedBody = (await approved.json()) as ImportExtractionResponse;
  return { app, approved, approvedBody };
}

describe("automatic HTS classification lifecycle", () => {
  it("classifies newly created products without Find HTS Matches", async () => {
    await seedEdition();
    const { app, shipment } = await seedShipment();

    const match = await createProduct(app, shipment.id, {
      sku: "LAP-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    const mismatch = await createProduct(app, shipment.id, {
      sku: "LAP-2",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8518.30.2000",
      notes: "Document HTS: 8471.30.0100",
    });
    const missing = await createProduct(app, shipment.id, {
      sku: "LAP-3",
      description: "Portable automatic data processing machine laptop",
    });
    const invalid = await createProduct(app, shipment.id, {
      sku: "LAP-4",
      description: "Portable automatic data processing machine laptop",
      htsCode: "12",
    });
    const obsolete = await createProduct(app, shipment.id, {
      sku: "LAP-5",
      description: "Portable automatic data processing machine laptop",
      htsCode: "9999.99.9999",
    });

    const immediate = await listApprovals(app, shipment.id);
    expect(immediate.length).toBe(5);
    expect(immediate.every((row) => Boolean(row.validationStatus))).toBe(true);
    expect(
      immediate.every((row) =>
        [
          "pending_hts_validation",
          "checking_hts",
          "auto_approved",
          "needs_review",
          "missing_original_hts",
          "validation_error",
          "hts_check_failed",
          "manual_preserved",
          "obsolete_hts",
          "invalid_hts",
        ].includes(row.validationStatus),
      ),
    ).toBe(true);

    await waitForProductsClassification([
      match.id,
      mismatch.id,
      missing.id,
      invalid.id,
      obsolete.id,
    ]);

    const settled = await listApprovals(app, shipment.id);
    const byId = new Map(settled.map((row) => [row.productId, row]));
    expect(byId.get(match.id)?.recommendationRunId).toBeTruthy();
    expect(byId.get(match.id)?.validationStatus).toBe("auto_approved");
    expect(byId.get(match.id)?.originalHtsCode).toBe("8471.30.0100");
    expect(byId.get(mismatch.id)?.validationStatus).not.toBe("auto_approved");
    expect(byId.get(mismatch.id)?.recommendedHtsCode).not.toBe(
      byId.get(mismatch.id)?.originalHtsCode,
    );
    expect(byId.get(missing.id)?.validationStatus).not.toBe("auto_approved");
    expect(["missing_original_hts", "needs_review"]).toContain(
      byId.get(missing.id)?.validationStatus,
    );
    expect(byId.get(invalid.id)?.validationStatus).not.toBe("auto_approved");
    expect(byId.get(obsolete.id)?.validationStatus).not.toBe("auto_approved");
    expect(
      settled.every(
        (row) =>
          row.validationStatus !== "pending_hts_validation" &&
          row.validationStatus !== "checking_hts",
      ),
    ).toBe(true);

    const runs = await db
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.shipmentId, shipment.id));
    expect(runs.length).toBeGreaterThan(0);

    const refreshed = await listApprovals(app, shipment.id);
    expect(refreshed.map((row) => row.validationStatus).sort()).toEqual(
      settled.map((row) => row.validationStatus).sort(),
    );

    const stored = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    expect(stored).toHaveLength(5);
    expect(stored.find((row) => row.id === match.id)?.htsCode).toBe("8471.30.0100");
    expect(stored.find((row) => row.id === match.id)?.documentHtsCode ?? null).toBeNull();
  });

  it("does not let low confidence block an exact unique match", () => {
    const editionCodes: AutoApprovalEditionCode[] = [
      {
        htsCode: "8471.30.0100",
        normalizedCode: "8471300100",
        classificationLevel: "statistical",
      },
    ];
    const result = evaluateHtsAutoApproval({
      originalHtsCode: "8471.30.0100",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "8471.30.0100",
          searchRelevanceScore: 20,
          candidateLabel: "strong_candidate",
        },
      ],
      editionCodes,
      editionId: "edition-active",
      editionLabel: "HTS lifecycle edition",
    });
    expect(result.status).toBe("auto_approved");
  });

  it("does not let soft Requires More Information or generic_other_line block Nylon Case exact top match", () => {
    const editionCodes: AutoApprovalEditionCode[] = [
      {
        htsCode: "6305.39.00.00",
        normalizedCode: "6305390000",
        classificationLevel: "statistical",
      },
    ];
    const result = evaluateHtsAutoApproval({
      originalHtsCode: "6305.39.0000",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "6305.39.00.00",
          searchRelevanceScore: 35,
          candidateLabel: "requires_more_information",
          missingAttributes: ["material", "intendedUse"],
          conflictFlags: ["generic_other_line"],
        },
      ],
      editionCodes,
      criticalMissingAttributes: ["material", "intendedUse"],
      classificationConflicts: ["generic_other_line"],
      editionId: "edition-active",
      editionLabel: "HTS lifecycle edition",
    });
    expect(result.status).toBe("auto_approved");
    expect(result.confidence).toBe(35);
    expect(result.evidence).toContain(
      "soft_conflict_ignored:generic_other_line",
    );
  });

  it("requires review when the top recommendation is ambiguous", () => {
    const editionCodes: AutoApprovalEditionCode[] = [
      {
        htsCode: "8471.30.0100",
        normalizedCode: "8471300100",
        classificationLevel: "statistical",
      },
      {
        htsCode: "8471.60.8000",
        normalizedCode: "8471608000",
        classificationLevel: "statistical",
      },
    ];
    const result = evaluateHtsAutoApproval({
      originalHtsCode: "8471.30.0100",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "8471.30.0100",
          searchRelevanceScore: 80,
          candidateLabel: "strong_candidate",
        },
        {
          htsCode: "8471.60.8000",
          searchRelevanceScore: 80,
          candidateLabel: "strong_candidate",
        },
      ],
      editionCodes,
      editionId: "edition-active",
      editionLabel: "HTS lifecycle edition",
    });
    expect(result.status).not.toBe("auto_approved");
  });

  it("starts classification for a packing list of 10 products and an invoice import", async () => {
    await seedEdition();
    const packingShipment = await seedShipment();
    const rows: Array<[string, string, number, string]> = [
      ["8471.30.0100", "Portable automatic data processing machine laptop", 1, "China"],
      ["8471.30.0100", "Portable automatic data processing machine laptop unit", 1, "China"],
      ["8471.60.8000", "Optical scanner input unit", 1, "China"],
      ["8518.30.2000", "Headphones and earphones headset", 1, "China"],
      ["4810.22.5044", "Paper coated for writing", 1, "China"],
      ["8302.50.0000", "Monitor arm mounting bracket", 1, "China"],
      ["8518.30.2000", "Portable automatic data processing machine laptop", 1, "China"],
      ["8471.30.0100", "Headphones and earphones headset", 1, "China"],
      ["12", "Portable automatic data processing machine laptop", 1, "China"],
      ["9999.99.9999", "Portable automatic data processing machine laptop", 1, "China"],
    ];
    const packing = await importDocument(
      packingShipment.shipment.id,
      "packing_list",
      "packing-10.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      packingWorkbook(rows),
    );
    expect(packing.approved.status).toBe(200);
    expect(packing.approvedBody.data.importedProductIds).toHaveLength(10);

    const listed = await packing.app.request(
      `/api/shipments/${packingShipment.shipment.id}/products`,
    );
    const listedBody = (await listed.json()) as ProductListResponse;
    expect(listedBody.data).toHaveLength(10);

    const initial = await listApprovals(packing.app, packingShipment.shipment.id);
    expect(initial).toHaveLength(10);
    expect(initial.every((row) => Boolean(row.validationStatus))).toBe(true);

    await waitForProductsClassification(
      packing.approvedBody.data.importedProductIds,
    );
    const settled = await listApprovals(packing.app, packingShipment.shipment.id);
    expect(settled).toHaveLength(10);
    expect(
      settled.every(
        (row) =>
          row.validationStatus !== "pending_hts_validation" &&
          row.validationStatus !== "checking_hts",
      ),
    ).toBe(true);
    expect(settled.some((row) => row.validationStatus === "auto_approved")).toBe(true);
    expect(
      settled.some(
        (row) =>
          row.confidence != null &&
          row.confidence < 70 &&
          row.validationStatus === "auto_approved",
      ),
    ).toBe(true);
    expect(
      settled
        .filter((row) => row.originalHtsCode === "12" || row.originalHtsCode === "9999.99.9999")
        .every((row) => row.validationStatus !== "auto_approved"),
    ).toBe(true);

    const jobs = await db
      .select()
      .from(htsClassificationJobs)
      .where(eq(htsClassificationJobs.shipmentId, packingShipment.shipment.id));
    expect(jobs.length).toBeGreaterThan(0);

    const invoiceShipment = await seedShipment();
    const invoice = await importDocument(
      invoiceShipment.shipment.id,
      "commercial_invoice",
      "invoice.csv",
      "text/csv",
      fs.readFileSync(
        path.join(import.meta.dirname, "../extractions/fixtures/sample-commercial-invoice.csv"),
      ),
    );
    expect(invoice.approved.status).toBe(200);
    expect(invoice.approvedBody.data.importedProductIds.length).toBeGreaterThan(0);
    await waitForProductsClassification(invoice.approvedBody.data.importedProductIds);
    const invoiceApprovals = await listApprovals(
      invoice.app,
      invoiceShipment.shipment.id,
    );
    expect(invoiceApprovals.length).toBe(
      invoice.approvedBody.data.importedProductIds.length,
    );
    expect(invoiceApprovals.every((row) => Boolean(row.validationStatus))).toBe(true);
    const invoiceJobs = await db
      .select()
      .from(htsClassificationJobs)
      .where(eq(htsClassificationJobs.shipmentId, invoiceShipment.shipment.id));
    expect(invoiceJobs.length).toBeGreaterThan(0);
  });

  it("revalidates classification fields and ignores quantity-only edits", async () => {
    await seedEdition();
    const { app, shipment } = await seedShipment();
    const product = await createProduct(app, shipment.id, {
      sku: "EDIT-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    await waitForProductsClassification([product.id]);
    const beforeRuns = await db
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.productId, product.id));

    const quantityUpdate = await app.request(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: product.sku,
        productName: product.productName,
        description: product.description,
        htsCode: product.htsCode,
        notes: product.notes,
        quantity: 9,
        unitPrice: 12,
      }),
    });
    expect(quantityUpdate.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const afterQuantityRuns = await db
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.productId, product.id));
    expect(afterQuantityRuns).toHaveLength(beforeRuns.length);

    const descriptionUpdate = await app.request(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        description: "Headphones and earphones headset",
        htsCode: "8518.30.2000",
        notes: "Document HTS: 8518.30.2000",
      }),
    });
    expect(descriptionUpdate.status).toBe(200);
    await waitForProductsClassification([product.id]);
    const afterDescriptionRuns = await db
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.productId, product.id));
    expect(afterDescriptionRuns.length).toBeGreaterThan(beforeRuns.length);
    const approval = await getAutoApprovalForProduct(product.id, db);
    expect(approval?.validationStatus).toBe("auto_approved");
    expect(approval?.originalHtsCode).toBe("8518.30.2000");
  });

  it("keeps manual approvals and does not change unrelated products when one product is matched", async () => {
    await seedEdition();
    const { app, shipment } = await seedShipment();
    const first = await createProduct(app, shipment.id, {
      sku: "MAN-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    const second = await createProduct(app, shipment.id, {
      sku: "MAN-2",
      description: "Optical scanner input unit",
      htsCode: "8471.60.8000",
    });
    await waitForProductsClassification([first.id, second.id]);

    await db.insert(htsClassificationReviews).values({
      id: createId(),
      productId: first.id,
      shipmentId: shipment.id,
      originalHtsCode: "8471.30.0100",
      selectedHtsCode: "8471.30.0100",
      validationStatus: "valid_reference_code",
      reviewStatus: "confirmed",
    });
    await createHtsAutoApprovalService({ database: db }).evaluateProduct(first.id);
    const manual = await getAutoApprovalForProduct(first.id, db);
    expect(manual?.validationStatus).toBe("manual_preserved");

    const beforeSecond = await getAutoApprovalForProduct(second.id, db);
    const matched = await app.request(`/api/products/${first.id}/hts-recommendations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: 8 }),
    });
    expect(matched.status).toBe(201);
    const afterFirst = await getAutoApprovalForProduct(first.id, db);
    const afterSecond = await getAutoApprovalForProduct(second.id, db);
    expect(afterFirst?.validationStatus).toBe("manual_preserved");
    expect(afterSecond?.validationStatus).toBe(beforeSecond?.validationStatus);
    expect(afterSecond?.updatedAt.getTime()).toBe(beforeSecond?.updatedAt.getTime());

    const countBefore = (
      await db.select().from(products).where(eq(products.shipmentId, shipment.id))
    ).length;
    await resumeInterruptedClassificationJobs(db);
    await waitForProductsClassification([first.id, second.id]);
    const countAfter = (
      await db.select().from(products).where(eq(products.shipmentId, shipment.id))
    ).length;
    expect(countAfter).toBe(countBefore);
    expect((await getAutoApprovalForProduct(first.id, db))?.validationStatus).toBe(
      "manual_preserved",
    );
  });

  it("retries an interrupted classification job without duplicating products", async () => {
    await seedEdition();
    const { app, shipment } = await seedShipment();
    const product = await createProduct(app, shipment.id, {
      sku: "RETRY-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    await waitForProductsClassification([product.id]);

    const jobs = await db
      .select()
      .from(htsClassificationJobs)
      .where(eq(htsClassificationJobs.productId, product.id));
    expect(jobs.length).toBeGreaterThan(0);
    await db
      .update(htsClassificationJobs)
      .set({ status: "checking" })
      .where(eq(htsClassificationJobs.id, jobs[0]!.id));
    await db
      .update(htsAutoApprovals)
      .set({ validationStatus: "checking_hts" })
      .where(eq(htsAutoApprovals.productId, product.id));

    const resumed = await resumeInterruptedClassificationJobs(db);
    expect(resumed.resumed).toBeGreaterThan(0);
    await waitForProductsClassification([product.id]);
    const approval = await getAutoApprovalForProduct(product.id, db);
    expect(approval?.validationStatus).not.toBe("checking_hts");
    expect(approval?.validationStatus).not.toBe("pending_hts_validation");
    const stored = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    expect(stored).toHaveLength(1);
  });

  it("previews backfill candidates without processing them", async () => {
    await seedEdition();
    const { app, shipment } = await seedShipment();
    const product = await createProduct(app, shipment.id, {
      sku: "BACK-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    await waitForProductsClassification([product.id]);
    await db
      .update(htsAutoApprovals)
      .set({
        validationStatus: "needs_review",
        recommendationRunId: null,
        evidenceJson: JSON.stringify(["classification_pending"]),
      })
      .where(eq(htsAutoApprovals.productId, product.id));

    const before = await getAutoApprovalForProduct(product.id, db);
    const preview = await app.request("/api/hts-auto-approvals/backfill-preview");
    expect(preview.status).toBe(200);
    const previewBody = (await preview.json()) as {
      data: { productCount: number; productIds: string[] };
    };
    expect(previewBody.data.productCount).toBeGreaterThan(0);
    expect(previewBody.data.productIds).toContain(product.id);
    const after = await getAutoApprovalForProduct(product.id, db);
    expect(after?.validationStatus).toBe(before?.validationStatus);
    expect(after?.updatedAt.getTime()).toBe(before?.updatedAt.getTime());

    const denied = await app.request("/api/hts-auto-approvals/backfill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(denied.status).toBe(400);

    const localPreview = await previewHtsClassificationBackfill(db);
    expect(localPreview.productIds).toContain(product.id);
  });

  it("classifies Network Camera 8525.80.3050 as Obsolete HTS, not Validation Error", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const editionId = createId();
    await db.insert(htsEditions).values({
      id: editionId,
      editionLabel: "HTS camera obsolete edition",
      source: "USITC Harmonized Tariff Schedule",
      isActive: true,
      importStatus: "completed",
    });
    const cameraEdition: AutoApprovalEditionCode[] = [
      {
        htsCode: "8525",
        normalizedCode: "8525",
        classificationLevel: "heading",
      },
      {
        htsCode: "8525.89",
        normalizedCode: "852589",
        classificationLevel: "subheading",
      },
      {
        htsCode: "8525.89.3000",
        normalizedCode: "8525893000",
        classificationLevel: "statistical",
      },
      {
        htsCode: "8471.30.0100",
        normalizedCode: "8471300100",
        classificationLevel: "statistical",
      },
    ];
    for (const row of cameraEdition) {
      await db.insert(htsCodes).values({
        id: createId(),
        editionId,
        htsCode: row.htsCode,
        normalizedCode: row.normalizedCode,
        description:
          row.normalizedCode === "8525893000"
            ? "Other television cameras"
            : row.htsCode,
        classificationLevel: row.classificationLevel,
      });
    }

    expect(
      relatedActiveHtsBranchExists("8525803050", cameraEdition),
    ).toBe(true);

    const decision = evaluateHtsAutoApproval({
      originalHtsCode: "8525.80.3050",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "8525",
          searchRelevanceScore: 33,
          candidateLabel: "weak_unrelated",
        },
      ],
      editionCodes: cameraEdition,
      editionId,
      editionLabel: "HTS camera obsolete edition",
    });
    expect(decision.status).toBe("obsolete_hts");
    expect(decision.approved).toBe(false);
    expect(decision.evidence).toContain("HTS_CODE_OBSOLETE");
    expect(decision.explanation).not.toMatch(/Validation Error/i);

    const { app, shipment } = await seedShipment();
    const product = await createProduct(app, shipment.id, {
      sku: "Network_Camera",
      productName: "Network Camera",
      description: "Network Camera",
      htsCode: "8525.80.3050",
      notes: "Document HTS: 8525.80.3050",
    });
    await waitForProductsClassification([product.id]);
    const approval = await getAutoApprovalForProduct(product.id, db);
    expect(approval?.originalHtsCode).toBe("8525.80.3050");
    expect(approval?.validationStatus).toBe("obsolete_hts");
    expect(approval?.validationStatus).not.toBe("validation_error");
    expect(approval?.evidence).toContain("HTS_CODE_OBSOLETE");
    expect(approval?.explanation).toContain("active edition");

    const listed = await listApprovals(app, shipment.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.validationStatus).toBe("obsolete_hts");
  });

  it("records a failed check when classification cannot run, without blocking other products", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { app, shipment } = await seedShipment();
    const first = await createProduct(app, shipment.id, {
      sku: "FAIL-1",
      description: "Portable automatic data processing machine laptop",
      htsCode: "8471.30.0100",
    });
    const second = await createProduct(app, shipment.id, {
      sku: "FAIL-2",
      description: "Optical scanner input unit",
      htsCode: "8471.60.8000",
    });
    await waitForProductsClassification([first.id, second.id]);
    const approvals = await listApprovals(app, shipment.id);
    expect(approvals).toHaveLength(2);
    expect(approvals.every((row) => row.validationStatus === "hts_check_failed")).toBe(
      true,
    );
    expect(
      approvals.every((row) =>
        row.evidence.includes("recommendation_generation_failed"),
      ),
    ).toBe(true);
  });
});
