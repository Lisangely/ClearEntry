import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
import { extractInvoiceFromCsv } from "./parsers/csv-invoice";
import { extractPackingListFromCsv } from "./parsers/csv-packing-list";
import { extractInvoiceFromPdf } from "./parsers/pdf-invoice";
import { extractPackingListFromPdf } from "./parsers/pdf-packing-list";
import { extractInvoiceFromWorkbook } from "./parsers/xlsx-invoice";
import { extractPackingListFromWorkbook } from "./parsers/xlsx-packing-list";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const createdExtractionIds: string[] = [];
const createdProductIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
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
  return fs.readFileSync(path.join(import.meta.dirname, "fixtures", name));
}

function buildTextPdf(lines: string[]) {
  const contentLines = lines
    .map((line, index) => {
      const y = 740 - index * 18;
      const escaped = line.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
      return `BT /F1 11 Tf 50 ${y} Td (${escaped}) Tj ET`;
    })
    .join("\n");
  const stream = contentLines;
  const objects = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj",
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj",
    `4 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}\nendstream endobj`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj",
  ];
  const header = "%PDF-1.4\n";
  let body = "";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(header + body));
    body += `${object}\n`;
  }
  const xrefStart = Buffer.byteLength(header + body);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(header + body + xref + trailer);
}

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Extraction Test Co",
      code: `X${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `EXT-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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

describe("packing list parsers", () => {
  it("extracts packing list fields from CSV", () => {
    const parsed = extractPackingListFromCsv(
      loadFixture("sample-packing-list.csv"),
    );
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.packingList.packingListNumber).toBe("PL-CE-2001");
    expect(parsed.packingList.totalPackages).toBe(15);
    expect(parsed.packingList.lines).toHaveLength(2);
    expect(parsed.packingList.lines[0]).toMatchObject({
      sku: "LCD-24",
      quantity: 100,
      packages: 10,
      grossWeight: 280,
    });
  });

  it("extracts packing list fields from XLSX", () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [
        "Packing List Number",
        "Supplier",
        "SKU",
        "Description",
        "Quantity",
        "Unit of Measure",
        "Packages",
        "Gross Weight",
        "Net Weight",
        "Country of Origin",
      ],
      [
        "PL-XLSX-1",
        "Formosa Fastener Works",
        "BOLT-M8",
        "M8 stainless bolt pack",
        "100",
        "PKG",
        "4",
        "20",
        "18",
        "Taiwan",
      ],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Packing");
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    const parsed = extractPackingListFromWorkbook(buffer);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.packingList.packingListNumber).toBe("PL-XLSX-1");
    expect(parsed.packingList.lines[0]?.sku).toBe("BOLT-M8");
  });

  it("extracts structured PLINE rows from packing list PDF text", async () => {
    const pdf = buildTextPdf([
      "Packing List",
      "Packing List Number: PL-PDF-9",
      "Supplier: Milano Living",
      "Consignee: Meridian Goods LLC",
      "Total Packages: 2",
      "PLINE|CHAIR-01|Dining chair oak|2|EA|2|40|36|Italy|80x40x40|CTN-1-2",
    ]);
    const parsed = await extractPackingListFromPdf(pdf);
    expect(parsed.unsupported).toBe(false);
    expect(parsed.packingList.packingListNumber).toBe("PL-PDF-9");
    expect(parsed.packingList.lines).toHaveLength(1);
    expect(parsed.packingList.lines[0]).toMatchObject({
      sku: "CHAIR-01",
      quantity: 2,
      packages: 2,
      countryOfOrigin: "Italy",
    });
  });
});

describe("invoice parsers", () => {
  it("extracts commercial invoice fields from CSV", () => {
    const parsed = extractInvoiceFromCsv(loadFixture("sample-commercial-invoice.csv"));
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.invoice.invoiceNumber).toBe("INV-CE-1001");
    expect(parsed.invoice.currency).toBe("USD");
    expect(parsed.invoice.supplier).toBe("Shenzhen Bright Components");
    expect(parsed.invoice.lines).toHaveLength(2);
    expect(parsed.invoice.lines[0]).toMatchObject({
      sku: "LCD-24",
      quantity: 100,
      unitPrice: 89.5,
      countryOfOrigin: "China",
    });
  });

  it("extracts commercial invoice fields from XLSX", () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [
        "Invoice Number",
        "Invoice Date",
        "Supplier",
        "Consignee",
        "Currency",
        "Invoice Total",
        "SKU",
        "Description",
        "Quantity",
        "Unit of Measure",
        "Unit Price",
        "Line Total",
        "Country of Origin",
      ],
      [
        "INV-XLSX-1",
        "2026-01-10",
        "Formosa Fastener Works",
        "Pacific Rim Trading",
        "USD",
        "480",
        "BOLT-M8",
        "M8 stainless bolt pack",
        "100",
        "PKG",
        "2.15",
        "215",
        "Taiwan",
      ],
      [
        "INV-XLSX-1",
        "2026-01-10",
        "Formosa Fastener Works",
        "Pacific Rim Trading",
        "USD",
        "480",
        "NUT-M8",
        "M8 hex nut pack",
        "250",
        "PKG",
        "1.06",
        "265",
        "Taiwan",
      ],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Invoice");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const parsed = extractInvoiceFromWorkbook(buffer);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.invoice.invoiceNumber).toBe("INV-XLSX-1");
    expect(parsed.invoice.lines).toHaveLength(2);
    expect(parsed.invoice.lines[1]?.sku).toBe("NUT-M8");
  });

  it("extracts labeled LINE rows from digitally generated PDF text", async () => {
    const pdf = buildTextPdf([
      "Commercial Invoice",
      "Invoice Number: INV-PDF-77",
      "Invoice Date: 2026-02-01",
      "Supplier: Milano Living",
      "Consignee: Meridian Goods LLC",
      "Currency: USD",
      "Invoice Total: 190.00",
      "LINE|CHAIR-01|Dining chair oak|2|EA|95.00|190.00|Italy",
    ]);

    const parsed = await extractInvoiceFromPdf(pdf);
    expect(parsed.unsupported).toBe(false);
    expect(parsed.invoice.invoiceNumber).toBe("INV-PDF-77");
    expect(parsed.invoice.lines).toHaveLength(1);
    expect(parsed.invoice.lines[0]).toMatchObject({
      sku: "CHAIR-01",
      quantity: 2,
      unitPrice: 95,
      countryOfOrigin: "Italy",
    });
  });

  it("marks PDFs without extractable text as unsupported for advanced provider later", async () => {
    const blank = Buffer.from(
      `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>endobj
4 0 obj<< /Length 0 >>stream
endstream endobj
xref
0 5
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000214 00000 n 
trailer<< /Size 5 /Root 1 0 R >>
startxref
291
%%EOF`,
    );

    const parsed = await extractInvoiceFromPdf(blank);
    expect(parsed.unsupported).toBe(true);
    expect(parsed.errors[0]?.code).toBe("pdf_no_text");
  });

  it("reports incorrect totals as warnings without fabricating values", () => {
    const csv = Buffer.from(
      [
        "Invoice Number,Currency,Invoice Total,SKU,Description,Quantity,Unit of Measure,Unit Price,Line Total,Country of Origin",
        "INV-BAD,USD,999.00,SKU-1,Widget,2,EA,10.00,20.00,China",
      ].join("\n"),
    );
    const parsed = extractInvoiceFromCsv(csv);
    expect(parsed.invoice.invoiceTotal).toBe(999);
    expect(
      parsed.warnings.some((warning) => warning.code === "invoice_total_mismatch"),
    ).toBe(true);
  });
});

describe("extractions API foundation", () => {
  it("extracts an uploaded commercial invoice CSV and persists the result", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);

    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });

    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const response = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(body.data.id);

    expect(body.data.status).toBe("ready_for_review");
    expect(body.data.provider).toBe("local_deterministic");
    expect(body.data.format).toBe("csv");
    expect(body.data.invoice.invoiceNumber).toBe("INV-CE-1001");
    expect(body.data.invoice.lines).toHaveLength(2);

    const fetched = await app.request(`/api/extractions/${body.data.id}`);
    expect(fetched.status).toBe(200);
    const fetchedBody = (await fetched.json()) as DocumentExtractionResponse;
    expect(fetchedBody.data.id).toBe(body.data.id);
  });

  it("rejects extraction editing for unsupported bill of lading documents", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });

    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "bill_of_lading" },
      {
        originalFilename: "bol.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const response = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(body.data.id);
    expect(body.data.status).toBe("unsupported");

    const patch = await app.request(`/api/extractions/${body.data.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supplier: "Someone" }),
    });
    expect(patch.status).toBe(409);
  });

  it("extracts and approves a packing list and imports products", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "packing_list" },
      {
        originalFilename: "packing.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-packing-list.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    expect(extracted.status).toBe(201);
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);
    expect(extractionBody.data.extractionKind).toBe("packing_list");
    expect(extractionBody.data.status).toBe("ready_for_review");
    expect(extractionBody.data.packingList?.packingListNumber).toBe(
      "PL-CE-2001",
    );
    expect(extractionBody.data.packingList?.lines).toHaveLength(2);

    const approved = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as ImportExtractionResponse;
    expect(approvedBody.data.extraction.status).toBe("approved");
    expect(approvedBody.data.importedProductIds).toHaveLength(2);

    const productsResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const productsBody = (await productsResponse.json()) as ProductListResponse;
    expect(productsBody.data).toHaveLength(2);
    const skus = productsBody.data.map((product) => product.sku).sort();
    expect(skus).toEqual(["KB-101", "LCD-24"]);
    expect(productsBody.data.every((product) => product.unitPrice === 0)).toBe(
      true,
    );
  });

  it("imports approved products once and blocks duplicate imports", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);

    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);
    expect(extractionBody.data.status).toBe("ready_for_review");

    const draft = await app.request(
      `/api/documents/${uploaded.data.id}/review`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acknowledgeWarnings: true,
          supplier: "Shenzhen Bright Components",
        }),
      },
    );
    expect(draft.status).toBe(200);
    const draftBody = (await draft.json()) as DocumentExtractionResponse;
    expect(draftBody.data.status).toBe("in_review");

    const imported = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(imported.status).toBe(200);
    const importBody = (await imported.json()) as ImportExtractionResponse;
    createdProductIds.push(...importBody.data.importedProductIds);

    expect(importBody.data.importedProductIds).toHaveLength(2);
    expect(importBody.data.extraction.status).toBe("approved");
    expect(importBody.meta.productCount).toBe(2);
    expect(importBody.meta.totalQuantity).toBe(500);

    const productsResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    expect(productsResponse.status).toBe(200);
    const productsBody = (await productsResponse.json()) as ProductListResponse;
    expect(productsBody.data).toHaveLength(2);
    expect(productsBody.data.map((row) => row.sku).sort()).toEqual([
      "KB-101",
      "LCD-24",
    ]);

    const duplicate = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(duplicate.status).toBe(409);

    // Persistence check: recreate app handle and re-read products
    const restarted = createApp({ db, documentsRoot: tempDir });
    const persisted = await restarted.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const persistedBody = (await persisted.json()) as ProductListResponse;
    expect(persistedBody.data).toHaveLength(2);
  });

  it("approves a large multi-line invoice without inventing HTS codes", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const lineCount = 95;
    // Smoke-scale fixture (~$55,060.50): 94×$579.58 + 1×$580.08
    const rows = [
      "Invoice Number,Invoice Date,Supplier,Consignee,Currency,Invoice Total,SKU,Description,Quantity,Unit of Measure,Unit Price,Line Total,Country of Origin",
    ];
    const prices = Array.from({ length: lineCount }, (_, index) =>
      index === lineCount - 1 ? 580.08 : 579.58,
    );
    const invoiceTotal = prices
      .reduce((sum, price) => sum + price, 0)
      .toFixed(2);
    for (let i = 0; i < lineCount; i += 1) {
      const price = prices[i]!.toFixed(2);
      rows.push(
        [
          "INV-MULTI-95",
          "2026-03-15",
          "Shenzhen Bright Components",
          "Atlas Import Partners",
          "USD",
          invoiceTotal,
          `SKU-${String(i + 1).padStart(3, "0")}`,
          `Multi-line product ${i + 1}`,
          "1",
          "EA",
          price,
          price,
          "China",
        ].join(","),
      );
    }

    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice-95.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(rows.join("\n")),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(extracted.status);
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);
    expect(extractionBody.data.invoice.lines).toHaveLength(lineCount);

    const approved = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as ImportExtractionResponse;
    createdProductIds.push(...approvedBody.data.importedProductIds);
    expect(approvedBody.data.importedProductIds).toHaveLength(lineCount);
    expect(approvedBody.data.extraction.status).toBe("approved");
    expect(approvedBody.meta.productCount).toBe(lineCount);

    const productsResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const productsBody = (await productsResponse.json()) as ProductListResponse;
    expect(productsBody.data).toHaveLength(lineCount);
    expect(productsBody.data.every((row) => row.htsCode == null)).toBe(true);
  });

  it("saves draft corrections and restores them on reopen", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);

    const originalSupplier = extractionBody.data.originalInvoice.supplier;
    const lines = extractionBody.data.invoice.lines.map((line, index) =>
      index === 0
        ? {
            ...line,
            quantity: 110,
            unitPrice: 89.5,
            manuallyEdited: true,
          }
        : line,
    );

    const draft = await app.request(
      `/api/documents/${uploaded.data.id}/review`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier: "Corrected Supplier Ltd",
          lines,
        }),
      },
    );
    expect(draft.status).toBe(200);

    const reopened = await app.request(
      `/api/documents/${uploaded.data.id}/review`,
    );
    expect(reopened.status).toBe(200);
    const reopenedBody = (await reopened.json()) as DocumentExtractionResponse;
    expect(reopenedBody.data.status).toBe("in_review");
    expect(reopenedBody.data.invoice.supplier).toBe("Corrected Supplier Ltd");
    expect(reopenedBody.data.originalInvoice.supplier).toBe(originalSupplier);
    expect(reopenedBody.data.invoice.lines[0]?.quantity).toBe(110);
    expect(reopenedBody.data.invoice.lines[0]?.lineTotal).toBe(9845);
    expect(reopenedBody.data.calculatedProductTotal).toBe(15845);
  });

  it("blocks approval when required product fields are missing", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);

    const lines = extractionBody.data.invoice.lines.map((line, index) =>
      index === 0
        ? {
            ...line,
            description: null,
            manuallyEdited: true,
          }
        : line,
    );

    await app.request(`/api/documents/${uploaded.data.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lines, acknowledgeWarnings: true }),
    });

    const approve = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approve.status).toBe(400);

    const productsResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const productsBody = (await productsResponse.json()) as ProductListResponse;
    expect(productsBody.data).toHaveLength(0);
  });

  it("warns on invoice total mismatch without treating it as a hard error", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);

    const draft = await app.request(
      `/api/documents/${uploaded.data.id}/review`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceTotal: 16000,
          acknowledgeWarnings: false,
        }),
      },
    );
    const draftBody = (await draft.json()) as DocumentExtractionResponse;
    expect(draftBody.data.invoiceTotalMismatch).toBe(true);
    expect(
      draftBody.data.validation.some(
        (issue) => issue.code === "invoice_total_mismatch",
      ),
    ).toBe(true);

    const blocked = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(blocked.status).toBe(400);

    const approved = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as ImportExtractionResponse;
    createdProductIds.push(...approvedBody.data.importedProductIds);
  });

  it("rejects a review and blocks approval afterward", async () => {
    const shipment = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-ext-"));
    tempDirs.push(tempDir);
    const docs = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });
    const uploaded = await docs.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "invoice.csv",
        mimeType: "text/csv",
        buffer: loadFixture("sample-commercial-invoice.csv"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const extracted = await app.request(
      `/api/documents/${uploaded.data.id}/extract`,
      { method: "POST" },
    );
    const extractionBody =
      (await extracted.json()) as DocumentExtractionResponse;
    createdExtractionIds.push(extractionBody.data.id);

    const rejected = await app.request(
      `/api/documents/${uploaded.data.id}/review/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Poor extraction quality" }),
      },
    );
    expect(rejected.status).toBe(200);
    const rejectedBody = (await rejected.json()) as DocumentExtractionResponse;
    expect(rejectedBody.data.status).toBe("rejected");
    expect(rejectedBody.data.rejectedReason).toBe("Poor extraction quality");

    const approve = await app.request(
      `/api/documents/${uploaded.data.id}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(approve.status).toBe(409);
  });
});
