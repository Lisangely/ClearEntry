import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DocumentExtractionResponse,
  HtsAutoApprovalRecord,
  ImportExtractionResponse,
  ProductListResponse,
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
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";
import { waitForProductsClassification } from "../hts/hts-import-classification";
import { extractPackingListFromWorkbook } from "./parsers/xlsx-packing-list";
import { readWorkbookSheets } from "./parsers/workbook-sheet";

const workbookPath = path.join(
  import.meta.dirname,
  "fixtures/tdsynnex-3rd-batch-live.xlsx",
);
const uploadedWorkbookPath =
  "/cursor/stores/self/uploads/Copy_of_3rd_Batch_TDSynnex_Oct26_EXPORT_COPY_SENT (2).xlsx";
const workbookSha256 =
  "81c2b6bf0a7b4ab0afd89e2a5340bbee66195b492faa30df547e250552502319";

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

function workbookBuffer() {
  const buffer = fs.readFileSync(workbookPath);
  expect(createHash("sha256").update(buffer).digest("hex")).toBe(workbookSha256);
  if (fs.existsSync(uploadedWorkbookPath)) {
    const uploaded = fs.readFileSync(uploadedWorkbookPath);
    expect(createHash("sha256").update(uploaded).digest("hex")).toBe(workbookSha256);
    expect(uploaded.equals(buffer)).toBe(true);
  }
  return buffer;
}

function nameOf(line: { productName?: string | null; description?: string | null }) {
  return line.productName ?? line.description ?? "";
}

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Import Status Co",
      code: `S${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `TEST02-${createId().replaceAll("-", "").slice(0, 6).toUpperCase()}`,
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
  return shipmentBody.data;
}

async function importWorkbook(shipmentId: string) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-import-status-"));
  tempDirs.push(tempDir);
  const docs = createDocumentsService({
    database: db,
    storage: createLocalObjectStorage(tempDir),
  });
  const uploaded = await docs.upload(
    shipmentId,
    { documentType: "packing_list" },
    {
      originalFilename: "Copy_of_3rd_Batch_TDSynnex_Oct26_EXPORT_COPY_SENT.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: workbookBuffer(),
    },
  );
  createdDocumentIds.push(uploaded.data.id);
  const app = createApp({ db, documentsRoot: tempDir });
  const extracted = await app.request(
    `/api/documents/${uploaded.data.id}/extract`,
    { method: "POST" },
  );
  const body = (await extracted.json()) as DocumentExtractionResponse;
  if (body.data?.id) createdExtractionIds.push(body.data.id);
  expect(extracted.status).toBe(201);

  const review = await app.request(`/api/documents/${uploaded.data.id}/review`);
  const reviewBody = (await review.json()) as DocumentExtractionResponse;
  const draft = await app.request(`/api/documents/${uploaded.data.id}/review`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      packingListNumber:
        reviewBody.data.packingList?.packingListNumber ?? "PL-TEST02",
      supplier: reviewBody.data.packingList?.supplier ?? "TD Synnex",
      lines: reviewBody.data.packingList?.lines ?? [],
      acknowledgeWarnings: true,
    }),
  });
  expect(draft.status).toBe(200);

  const approved = await app.request(
    `/api/documents/${uploaded.data.id}/review/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acknowledgeWarnings: true }),
    },
  );
  const approvedBody = (await approved.json()) as ImportExtractionResponse;
  return { app, approved, approvedBody, documentId: uploaded.data.id };
}

describe("TEST02 workbook import counts and HTS status", () => {
  it("counts named rows, details, subtotals, consolidations, and imported products", () => {
    const buffer = workbookBuffer();
    const sheets = readWorkbookSheets(buffer);
    const sheet = sheets[0]!;
    const namedRows = sheet.rowNumbers.filter((excelRow) => excelRow >= 3 && excelRow <= 65);
    expect(sheet.sheetName).toBe("Sheet2");

    const packing = extractPackingListFromWorkbook(buffer);
    const lines = packing.packingList.lines;
    const selected = lines.filter((line) => line.selected !== false);
    const details = lines.filter((line) => line.rowRole === "detail");
    const summaries = lines.filter((line) => line.rowRole === "summary");
    const consolidated = lines.filter((line) => line.rowRole === "consolidated");
    const standalone = lines.filter(
      (line) => line.rowRole === "product" && line.selected !== false,
    );
    const separateDetails = selected.filter((line) => line.rowRole === "detail");

    expect(lines).toHaveLength(71);
    expect(standalone).toHaveLength(21);
    expect(details).toHaveLength(29);
    expect(summaries).toHaveLength(11);
    expect(consolidated).toHaveLength(10);
    expect(separateDetails).toHaveLength(5);
    expect(selected).toHaveLength(36);
    expect(standalone.length + consolidated.length + separateDetails.length).toBe(36);
    expect(selected.reduce((sum, line) => sum + (line.quantity ?? 0), 0)).toBe(2195);
    expect(
      Math.round(selected.reduce((sum, line) => sum + (line.lineTotal ?? 0), 0) * 100) /
        100,
    ).toBe(21260.4);
    expect(summaries.every((line) => line.selected === false)).toBe(true);
    expect(summaries.map((line) => line.sourceRowNumber).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([
      9, 12, 19, 22, 27, 34, 39, 49, 56, 60, 65,
    ]);
    expect(
      separateDetails.every((line) => /ink cartridge/i.test(nameOf(line))),
    ).toBe(true);
    expect(separateDetails.map((line) => line.sourceRowNumber)).toEqual([
      14, 15, 16, 17, 18,
    ]);
    expect(namedRows.length).toBeGreaterThan(0);
    const consolidatedDetails = details.filter(
      (line) => line.importStatus === "consolidated_detail",
    );
    expect(consolidatedDetails).toHaveLength(24);
  });

  it("shows an HTS status for every imported product and classifies without Find Matches", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const shipment = await seedShipment();
    const imported = await importWorkbook(shipment.id);
    expect(imported.approved.status).toBe(200);
    expect(imported.approvedBody.data.importedProductIds).toHaveLength(36);

    const listed = await imported.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const listedBody = (await listed.json()) as ProductListResponse;
    expect(listedBody.data).toHaveLength(36);
    expect(listedBody.meta.productCount).toBe(36);
    expect(listedBody.meta.totalQuantity).toBe(2195);
    expect(listedBody.meta.totalDeclaredValue).toBe(2126042);

    const initial = await imported.app.request(
      `/api/shipments/${shipment.id}/hts-auto-approvals`,
    );
    expect(initial.status).toBe(200);
    const initialBody = (await initial.json()) as { data: HtsAutoApprovalRecord[] };
    expect(initialBody.data).toHaveLength(36);
    expect(
      initialBody.data.every((row) => Boolean(row.validationStatus)),
    ).toBe(true);
    expect(
      initialBody.data.every((row) => Boolean(row.validationStatus)),
    ).toBe(true);

    await waitForProductsClassification(imported.approvedBody.data.importedProductIds);
    const prepared = await imported.app.request(
      `/api/shipments/${shipment.id}/hts-auto-approvals`,
    );
    expect(prepared.status).toBe(200);
    const preparedBody = (await prepared.json()) as { data: HtsAutoApprovalRecord[] };
    expect(preparedBody.data).toHaveLength(36);
    expect(preparedBody.data.every((row) => row.validationStatus !== "auto_approved" || row.originalHtsCode)).toBe(true);
    expect(
      preparedBody.data.every((row) => row.validationStatus !== "auto_approved"),
    ).toBe(true);
    expect(
      preparedBody.data.every((row) => row.validationStatus === "hts_check_failed"),
    ).toBe(true);
    expect(
      preparedBody.data.every((row) =>
        row.evidence.includes("recommendation_generation_failed"),
      ),
    ).toBe(true);

    const stored = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    expect(stored.every((row) => row.htsCode == null)).toBe(true);
    const phone = stored.find((row) =>
      /conference phone/i.test(row.productName ?? row.description),
    );
    expect(phone?.documentHtsCode).toBe("8517.18.0020");
    expect(phone?.sourceTariffCode).toBe("8517.18.0020");
  });

  it("generates recommendations after import and auto-approves only when checks pass", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const editionId = createId();
    await db.insert(htsEditions).values({
      id: editionId,
      editionLabel: "HTS import status edition",
      source: "USITC Harmonized Tariff Schedule",
      isActive: true,
      importStatus: "completed",
    });
    const codes = [
      ["8517.18.0020", "Conference Phone"],
      ["8473.30.2000", "Docking Station"],
      ["8517.62.0020", "Ethernet Switch"],
      ["8517.62.0010", "Ethernet Switch Taiwan"],
      ["8518.30.2000", "Headset"],
      ["8443.99.2010", "Ink Cartridge"],
      ["8471.30.0100", "Laptop"],
      ["8529.90.9760", "LCD Accessory"],
      ["8528.52.0000", "LCD Monitor"],
      ["8473.30.5100", "Memory Blanks"],
      ["8525.80.3050", "Network Camera"],
      ["4810.22.5044", "Paper"],
      ["8443.99.2050", "Paper Tray"],
      ["8504.40.9000", "PDU"],
      ["8443.32.1090", "Printer"],
      ["8443.99.2550", "Printer Accessory"],
      ["8443.11.5000", "Printer Accessory Japan"],
      ["3926.90.9990", "Privacy Screen"],
      ["8302.50.0000", "Projector accessory"],
      ["3926.90.9980", "Screen Protector"],
      ["8518.21.0000", "Speakers"],
      ["9608.39.0000", "Stylus"],
      ["9620.00.1500", "Tripod"],
      ["9610.00.0000", "Whiteboard"],
      ["8470.50.0060", "BARCODE SCANNER"],
      ["8471.60.8000", "Barcode scanner summary"],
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

    const shipment = await seedShipment();
    const imported = await importWorkbook(shipment.id);
    expect(imported.approved.status).toBe(200);

    const storedBefore = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    const phone = storedBefore.find((row) =>
      /conference phone/i.test(row.productName ?? row.description),
    );
    expect(phone).toBeTruthy();

    await waitForProductsClassification(imported.approvedBody.data.importedProductIds);
    await db.insert(htsClassificationReviews).values({
      id: createId(),
      productId: phone!.id,
      shipmentId: shipment.id,
      originalHtsCode: "8517.18.0020",
      selectedHtsCode: "8517.18.0020",
      validationStatus: "valid_reference_code",
      reviewStatus: "confirmed",
    });
    const { createHtsAutoApprovalService } = await import(
      "../hts/hts-auto-approval.service"
    );
    await createHtsAutoApprovalService({ database: db }).evaluateProduct(phone!.id);

    const prepared = await imported.app.request(
      `/api/shipments/${shipment.id}/hts-auto-approvals`,
    );
    expect(prepared.status).toBe(200);
    const preparedBody = (await prepared.json()) as { data: HtsAutoApprovalRecord[] };
    expect(preparedBody.data).toHaveLength(36);
    expect(preparedBody.data.every((row) => Boolean(row.validationStatus))).toBe(true);

    const runs = await db
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.shipmentId, shipment.id));
    expect(runs.length).toBeGreaterThan(0);

    const phoneApproval = preparedBody.data.find((row) => row.productId === phone!.id);
    expect(phoneApproval?.validationStatus).toBe("manual_preserved");
    expect(phoneApproval?.validationStatus).not.toBe("auto_approved");

    const autoApproved = preparedBody.data.filter(
      (row) => row.validationStatus === "auto_approved",
    );
    expect(autoApproved).toHaveLength(35);
    for (const row of autoApproved) {
      expect(row.originalHtsCode).toBeTruthy();
      expect(row.recommendedHtsCode).toBeTruthy();
      expect(row.approvalMethod).toBe("automatic_top_match");
    }
    const needsReview = preparedBody.data.filter(
      (row) => row.validationStatus !== "auto_approved",
    );
    expect(needsReview.length).toBeGreaterThan(0);
    expect(
      needsReview.every((row) =>
        ["needs_review", "missing_original_hts", "validation_error", "manual_preserved"].includes(
          row.validationStatus,
        ),
      ),
    ).toBe(true);

    const stored = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    expect(stored.every((row) => row.htsCode == null)).toBe(true);
    expect(
      stored.find((row) => row.id === phone!.id)?.documentHtsCode,
    ).toBe("8517.18.0020");
    expect(
      stored.find((row) =>
        /docking station/i.test(row.productName ?? row.description),
      )?.documentHtsCode,
    ).toBe("8473.30.2000");

    const approvals = await db
      .select()
      .from(htsAutoApprovals)
      .where(eq(htsAutoApprovals.shipmentId, shipment.id));
    expect(approvals).toHaveLength(36);
  });
});
