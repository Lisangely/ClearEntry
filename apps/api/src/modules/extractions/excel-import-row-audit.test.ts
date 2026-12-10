import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as XLSX from "xlsx";
import type {
  CompanyResponse,
  DocumentExtractionResponse,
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
  products,
  shipments,
} from "../../database/schema";
import { createDocumentsService } from "../documents/documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";
import { extractInvoiceFromWorkbook } from "./parsers/xlsx-invoice";
import { extractPackingListFromWorkbook } from "./parsers/xlsx-packing-list";
import { divideDecimal, preserveHtsCode } from "./parsers/decimal-divide";
import { parseTabularInvoice } from "./parsers/tabular-invoice";

const livePath = path.join(
  import.meta.dirname,
  "fixtures/tdsynnex-3rd-batch-live.xlsx",
);
const trimmedPath = path.join(
  import.meta.dirname,
  "fixtures/tdsynnex-3rd-batch-export-sample.xlsx",
);
const uploadPath =
  "/cursor/stores/self/uploads/Copy_of_3rd_Batch_TDSynnex_Oct26_EXPORT_COPY_SENT.xlsx";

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

function liveBuffer() {
  const buffer = fs.readFileSync(livePath);
  expect(createHash("sha256").update(buffer).digest("hex")).toBe(
    "81c2b6bf0a7b4ab0afd89e2a5340bbee66195b492faa30df547e250552502319",
  );
  if (fs.existsSync(uploadPath)) {
    const upload = fs.readFileSync(uploadPath);
    expect(createHash("sha256").update(upload).digest("hex")).toBe(
      "81c2b6bf0a7b4ab0afd89e2a5340bbee66195b492faa30df547e250552502319",
    );
  }
  return buffer;
}

function workbookFromSheets(
  sheets: Array<{ name: string; rows: unknown[][]; merges?: XLSX.Range[] }>,
) {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
    if (sheet.merges) worksheet["!merges"] = sheet.merges;
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Excel Audit Co",
      code: `E${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `AUD-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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

async function uploadAndExtract(
  shipmentId: string,
  buffer: Buffer,
  documentType: "commercial_invoice" | "packing_list",
  filename: string,
) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-excel-audit-"));
  tempDirs.push(tempDir);
  const docs = createDocumentsService({
    database: db,
    storage: createLocalObjectStorage(tempDir),
  });
  const uploaded = await docs.upload(
    shipmentId,
    { documentType },
    {
      originalFilename: filename,
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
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
  return { app, documentId: uploaded.data.id, extracted, body, tempDir };
}

describe("Excel row parsing audit", () => {
  it("keeps the live workbook hash and records the trimmed fixture as a different file", () => {
    const live = liveBuffer();
    expect(live.byteLength).toBeGreaterThan(0);
    const trimmed = fs.readFileSync(trimmedPath);
    expect(createHash("sha256").update(trimmed).digest("hex")).not.toBe(
      "81c2b6bf0a7b4ab0afd89e2a5340bbee66195b492faa30df547e250552502319",
    );
    const trimmedParsed = extractInvoiceFromWorkbook(trimmed);
    const liveParsed = extractInvoiceFromWorkbook(live);
    expect(trimmedParsed.invoice.lines.length).not.toBe(
      liveParsed.invoice.lines.length,
    );
  });

  it("parses header row 2, excludes summaries, and consolidates compatible detail rows", () => {
    const parsed = extractInvoiceFromWorkbook(liveBuffer());
    expect(parsed.errors.filter((error) => error.code === "no_lines")).toHaveLength(0);
    const importable = parsed.invoice.lines.filter((line) => line.selected !== false);
    expect(importable).toHaveLength(36);
    expect(parsed.invoice.lines.filter((line) => line.rowRole === "summary")).toHaveLength(11);
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 65 && line.rowRole === "summary" && line.selected === false)).toBe(true);
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 61)).toBe(false);
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 66)).toBe(false);
    expect(
      parsed.warnings.some(
        (warning) =>
          warning.code === "header_row_detected" &&
          /2/.test(warning.message),
      ),
    ).toBe(true);
    expect(
      parsed.invoice.lines.some((line) =>
        /TD 3rd BATCH/i.test(line.description ?? line.productName ?? ""),
      ),
    ).toBe(false);
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 61)).toBe(
      false,
    );
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 66)).toBe(
      false,
    );
    expect(parsed.invoice.lines.some((line) => line.sourceRowNumber === 1)).toBe(
      false,
    );

    const scanners = parsed.invoice.lines.filter((line) =>
      /barcode scanner/i.test(line.productName ?? line.description ?? ""),
    );
    const importedScanners = scanners.filter((line) => line.selected !== false);
    expect(importedScanners).toHaveLength(1);
    expect(importedScanners[0]?.quantity).toBe(501);
    expect(importedScanners[0]?.lineTotal).toBe(7515);
    expect(importedScanners[0]?.documentHtsCode).toBe("8470.50.0060");
    expect(importedScanners[0]?.summaryHtsCode).toBe("8471.60.8000");
    expect(importedScanners[0]?.sourceRowNumbers).toEqual([63, 64]);
    expect(importedScanners[0]?.summaryRowNumber).toBe(65);
    expect(importedScanners[0]?.unitPrice).toBe(15);
    expect(importedScanners[0]?.unitPriceDerived).toBe(true);
    expect(importedScanners[0]?.sourceWorksheetName).toBe("Sheet2");
    expect(scanners.filter((line) => line.rowRole === "detail").map((line) => line.sourceRowNumber)).toEqual([63, 64]);
    expect(scanners.some((line) => line.sourceRowNumber === 65 && line.selected === false)).toBe(true);
    expect(
      parsed.warnings.some((warning) => warning.code === "summary_hts_discrepancy"),
    ).toBe(true);
    const inkDetails = importable.filter((line) =>
      /ink cartridge/i.test(line.productName ?? line.description ?? ""),
    );
    expect(inkDetails).toHaveLength(5);
    expect(inkDetails.map((line) => line.sourceRowNumber)).toEqual([14, 15, 16, 17, 18]);
    const switches = importable.filter((line) =>
      /ethernet switch/i.test(line.productName ?? line.description ?? ""),
    );
    expect(switches.map((line) => line.sourceRowNumber)).toEqual([5, 6, 7, 10]);
    expect(switches.map((line) => line.countryOfOrigin)).toEqual([
      "ISRAEL",
      "MY",
      "SWEDEN",
      "TW",
    ]);
    const boards = importable.filter((line) =>
      /whiteboard/i.test(line.productName ?? line.description ?? ""),
    );
    expect(boards).toHaveLength(1);
    expect(boards[0]?.quantity).toBe(8);
    expect(boards[0]?.lineTotal).toBe(3420);
    expect(
      parsed.invoice.lines.every(
        (line) =>
          line.documentHtsCode == null ||
          typeof line.documentHtsCode === "string",
      ),
    ).toBe(true);
    expect(
      parsed.invoice.lines.some((line) => line.documentHtsCode === "8470.50.0060"),
    ).toBe(true);

    const packing = extractPackingListFromWorkbook(liveBuffer());
    const packingImportable = packing.packingList.lines.filter(
      (line) => line.selected !== false,
    );
    expect(packingImportable).toHaveLength(36);
    const packingScanners = packingImportable.filter((line) =>
      /barcode scanner/i.test(line.productName ?? line.description ?? ""),
    );
    expect(packingScanners).toHaveLength(1);
    expect(packingScanners[0]?.quantity).toBe(501);
    expect(packingScanners[0]?.lineTotal).toBe(7515);
    expect(packingScanners[0]?.documentHtsCode).toBe("8470.50.0060");
  });

  it("preserves HTS strings and derives unit price with decimal division", () => {
    expect(preserveHtsCode("8470.50.0060")).toBe("8470.50.0060");
    expect(preserveHtsCode("8443.99.2050 ")).toBe("8443.99.2050");
    expect(divideDecimal(75, 5)).toBe(15);
    expect(divideDecimal(7440, 496)).toBe(15);
    expect(divideDecimal(7515, 501)).toBe(15);
    expect(divideDecimal(10.2, 1)).toBe(10.2);
  });

  it("covers multi-sheet, empty rows, merged cells, repeated headers, and repeated names", () => {
    const headers = ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"];
    const buffer = workbookFromSheets([
      {
        name: "Cover",
        rows: [["Notes only"], ["Not a product table"]],
      },
      {
        name: "Lines",
        rows: [
          ["Batch title"],
          headers,
          [],
          ["2", "Cable", "20", "CN", "8544.42.9090"],
          headers,
          ["3", "Cable", "30", "MX", "8544.42.9090"],
          ["3", "Cable", "30", "MX", "8471.60.8000"],
          ["4", "Adapter", "40", "CN", "8504.40.8500"],
          ["4", "Adapter", "40", "CN", "8504.40.8500"],
          ["", "", "90", "", ""],
        ],
        merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }],
      },
      {
        name: "More",
        rows: [
          ["Second sheet"],
          headers,
          ["1", "Hidden Part", "12", "US", "8473.30.2000"],
        ],
      },
    ]);
    const parsed = extractInvoiceFromWorkbook(buffer);
    expect(parsed.invoice.lines.length).toBe(6);
    expect(parsed.invoice.lines.map((line) => line.sourceWorksheetName)).toEqual([
      "Lines",
      "Lines",
      "Lines",
      "Lines",
      "Lines",
      "More",
    ]);
    expect(parsed.invoice.lines.map((line) => line.sourceRowNumber)).toEqual([
      4, 6, 7, 8, 9, 3,
    ]);
    const cables = parsed.invoice.lines.filter(
      (line) => (line.productName ?? line.description) === "Cable",
    );
    expect(cables).toHaveLength(3);
    expect(cables.map((line) => line.countryOfOrigin)).toEqual(["CN", "MX", "MX"]);
    expect(cables.map((line) => line.documentHtsCode)).toEqual([
      "8544.42.9090",
      "8544.42.9090",
      "8471.60.8000",
    ]);
    const adapters = parsed.invoice.lines.filter(
      (line) => (line.productName ?? line.description) === "Adapter",
    );
    expect(adapters).toHaveLength(2);
    expect(adapters[0]?.sourceRowNumber).not.toBe(adapters[1]?.sourceRowNumber);
  });

  it("reads formula results and a larger generated sheet", () => {
    const headers = ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"];
    const rows: unknown[][] = [["Title"], headers];
    for (let i = 0; i < 250; i += 1) {
      rows.push([1, `Part ${i}`, 2, "CN", "8473.30.2000"]);
    }
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["A3"] = { t: "n", f: "1+4", v: 5, w: "5" };
    sheet["C3"] = { t: "n", f: "10+5", v: 15, w: "15" };
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Large");
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    const parsed = extractInvoiceFromWorkbook(buffer);
    expect(parsed.invoice.lines).toHaveLength(250);
    expect(parsed.invoice.lines[0]?.quantity).toBe(5);
    expect(parsed.invoice.lines[0]?.lineTotal).toBe(15);
    expect(parsed.invoice.lines[0]?.sourceRowNumber).toBe(3);
  });

  it("does not treat a repeated header or title as a product", () => {
    const parsed = parseTabularInvoice(
      [
        ["TD 3rd BATCH OCT,26"],
        ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"],
        ["3", "Conference Phone", "60", "CN", "8517.18.0020"],
      ],
      { rowNumbers: [1, 2, 3], worksheetName: "Sheet2", worksheetIndex: 0 },
    );
    expect(parsed.invoice.lines).toHaveLength(1);
    expect(parsed.invoice.lines[0]?.sourceRowNumber).toBe(3);
  });
});

describe("Excel import idempotency", () => {
  it("imports consolidated invoice rows, keeps barcode HTS, and does not duplicate on reimport", async () => {
    const shipment = await seedShipment();
    const first = await uploadAndExtract(
      shipment.id,
      liveBuffer(),
      "commercial_invoice",
      "tdsynnex-live.xlsx",
    );
    expect(first.extracted.status).toBe(201);
    const extractedLines = first.body.data.invoice?.lines ?? [];
    expect(extractedLines.filter((line) => line.selected !== false)).toHaveLength(36);
    const before = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const beforeBody = (await before.json()) as ProductListResponse;
    expect(beforeBody.data).toHaveLength(0);

    async function fillInvoiceReviewFields() {
      const review = await first.app.request(
        `/api/documents/${first.documentId}/review`,
      );
      const reviewBody = (await review.json()) as DocumentExtractionResponse;
      const lines = (reviewBody.data.invoice?.lines ?? []).map((line, index) => ({
        ...line,
        sku: line.sku ?? `REVIEW-${index + 1}`,
      }));
      const draft = await first.app.request(
        `/api/documents/${first.documentId}/review`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            invoiceNumber: "REVIEW-INVOICE",
            supplier: "Review Supplier",
            lines,
            acknowledgeWarnings: true,
          }),
        },
      );
      expect(draft.status).toBe(200);
    }

    await fillInvoiceReviewFields();

    const approveOnce = () =>
      first.app.request(`/api/documents/${first.documentId}/review/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      });
    const [approved, duplicateClick] = await Promise.all([
      approveOnce(),
      approveOnce(),
    ]);
    const statuses = [approved.status, duplicateClick.status].sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    const approvedBody = (
      approved.status === 200 ? await approved.json() : await duplicateClick.json()
    ) as ImportExtractionResponse;
    expect(approvedBody.data.importedProductIds.length).toBe(36);

    const listed = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const listedBody = (await listed.json()) as ProductListResponse;
    expect(listedBody.data).toHaveLength(36);
    const scanners = listedBody.data.filter((product) =>
      /barcode scanner/i.test(product.productName ?? product.description),
    );
    expect(scanners).toHaveLength(1);
    expect(scanners[0]?.quantity).toBe(501);
    expect(scanners[0]?.documentHtsCode).toBe("8470.50.0060");
    expect(scanners[0]?.htsCode == null).toBe(true);
    expect(scanners[0]?.sourceWorksheetName).toBe("Sheet2");
    expect(scanners[0]?.sourceRowNumber).toBe(63);
    expect(scanners[0]?.sourceExtendedValue).toBe(7515);
    expect(scanners[0]?.unitPriceDerived).toBe(true);
    expect(scanners[0]?.unitPrice).toBe(1500);
    expect(scanners[0]?.notes ?? "").toMatch(/8471\.60\.8000/);

    const secondApprove = await first.app.request(
      `/api/documents/${first.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(secondApprove.status).toBe(409);

    const reextract = await first.app.request(
      `/api/documents/${first.documentId}/extract`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(reextract.status);
    const reextractBody = (await reextract.json()) as DocumentExtractionResponse;
    if (reextractBody.data?.id) createdExtractionIds.push(reextractBody.data.id);

    await fillInvoiceReviewFields();
    const reimport = await first.app.request(
      `/api/documents/${first.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(reimport.status).toBe(200);
    const after = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const afterBody = (await after.json()) as ProductListResponse;
    expect(afterBody.data).toHaveLength(36);
    expect(
      afterBody.data.filter((product) =>
        /barcode scanner/i.test(product.productName ?? product.description),
      ),
    ).toHaveLength(1);

    const scanner = afterBody.data.find((product) => product.sourceRowNumber === 63);
    expect(scanner).toBeTruthy();
    const patched = await first.app.request(`/api/products/${scanner!.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity: 6, htsCode: "8470.50.0060" }),
    });
    expect(patched.status).toBe(200);

    const reextractAgain = await first.app.request(
      `/api/documents/${first.documentId}/extract`,
      { method: "POST" },
    );
    const againBody = (await reextractAgain.json()) as DocumentExtractionResponse;
    if (againBody.data?.id) createdExtractionIds.push(againBody.data.id);
    await fillInvoiceReviewFields();
    const updated = await first.app.request(
      `/api/documents/${first.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acknowledgeWarnings: true,
          reimportMode: "update_from_source",
        }),
      },
    );
    expect(updated.status).toBe(200);
    const afterManual = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const afterManualBody = (await afterManual.json()) as ProductListResponse;
    expect(afterManualBody.data).toHaveLength(36);
    const preserved = afterManualBody.data.find(
      (product) => product.sourceRowNumber === 63,
    );
    expect(preserved?.quantity).toBe(6);
    expect(preserved?.htsCode).toBe("8470.50.0060");
  });

  it("imports packing rows without merging repeated names and skips a second import", async () => {
    const shipment = await seedShipment();
    const first = await uploadAndExtract(
      shipment.id,
      liveBuffer(),
      "packing_list",
      "tdsynnex-live-packing.xlsx",
    );
    expect(first.extracted.status).toBe(201);
    const approved = await first.app.request(
      `/api/documents/${first.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approved.status).toBe(200);
    const listed = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const listedBody = (await listed.json()) as ProductListResponse;
    expect(listedBody.data).toHaveLength(36);
    const scanners = listedBody.data.filter((product) =>
      /barcode scanner/i.test(product.productName ?? product.description),
    );
    expect(scanners).toHaveLength(1);
    expect(scanners[0]?.documentHtsCode).toBe("8470.50.0060");
    expect(scanners[0]?.quantity).toBe(501);

    const retry = await first.app.request(
      `/api/documents/${first.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(retry.status).toBe(409);
    const after = await first.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const afterBody = (await after.json()) as ProductListResponse;
    expect(afterBody.data).toHaveLength(36);
  });

  it("keeps legitimate repeated names separate and consolidates only formula summaries", () => {
    const headers = ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Title"],
      headers,
      [1, "Cable", 20, "CN", "8544.42.9090"],
      [2, "Cable", 40, "CN", "8544.42.9090"],
      [2, "Cable", 40, "MX", "8544.42.9090"],
      [3, "Adapter", 30, "CN", "8504.40.8500"],
      [4, "Adapter", 50, "CN", "8504.40.8500"],
      [7, "Adapter", 80, "CN", "8504.40.8500"],
      ["", "", 260, "", ""],
    ]);
    sheet["A8"] = { t: "n", f: "SUM(A6:A7)", v: 7, w: "7" };
    sheet["!rows"] = [];
    sheet["!rows"][5] = { hidden: true };
    sheet["!rows"][6] = { hidden: true };
    XLSX.utils.book_append_sheet(workbook, sheet, "Lines");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const parsed = extractInvoiceFromWorkbook(buffer);
    const importable = parsed.invoice.lines.filter((line) => line.selected !== false);
    const cables = importable.filter(
      (line) => (line.productName ?? line.description) === "Cable",
    );
    expect(cables).toHaveLength(3);
    const adapters = importable.filter(
      (line) => (line.productName ?? line.description) === "Adapter",
    );
    expect(adapters).toHaveLength(1);
    expect(adapters[0]?.quantity).toBe(7);
    expect(adapters[0]?.lineTotal).toBe(80);
    expect(adapters[0]?.sourceRowNumbers).toEqual([6, 7]);
    expect(
      parsed.invoice.lines.some(
        (line) => line.sourceRowNumber === 8 && line.rowRole === "summary",
      ),
    ).toBe(true);
  });
});
