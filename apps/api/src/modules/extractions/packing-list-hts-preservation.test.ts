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
import { extractInvoiceFromWorkbook } from "./parsers/xlsx-invoice";
import { extractPackingListFromWorkbook } from "./parsers/xlsx-packing-list";
import { extractPackingListFromCsv } from "./parsers/csv-packing-list";
import { extractPackingListFromPdfText } from "./parsers/pdf-packing-list";
import {
  documentHtsKind,
  lookupHtsCode,
  preserveHtsCode,
} from "./parsers/decimal-divide";
import { extractDocumentHtsHint } from "../hts/hts-matching";
import { classificationAttributesFromExtractedLine } from "@clearentry/shared";

const livePath = path.join(
  import.meta.dirname,
  "fixtures/tdsynnex-3rd-batch-live.xlsx",
);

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
  return fs.readFileSync(livePath);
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
      name: "Packing HTS Co",
      code: `H${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `HTS-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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

async function uploadPacking(
  shipmentId: string,
  buffer: Buffer,
  filename: string,
  mimeType: string,
) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-packing-hts-"));
  tempDirs.push(tempDir);
  const docs = createDocumentsService({
    database: db,
    storage: createLocalObjectStorage(tempDir),
  });
  const uploaded = await docs.upload(
    shipmentId,
    { documentType: "packing_list" },
    { originalFilename: filename, mimeType, buffer },
  );
  createdDocumentIds.push(uploaded.data.id);
  const app = createApp({ db, documentsRoot: tempDir });
  const extracted = await app.request(
    `/api/documents/${uploaded.data.id}/extract`,
    { method: "POST" },
  );
  const body = (await extracted.json()) as DocumentExtractionResponse;
  if (body.data?.id) createdExtractionIds.push(body.data.id);
  return { app, documentId: uploaded.data.id, extracted, body };
}

describe("packing list original HTS preservation", () => {
  it("keeps original tariff strings, leading zeros, and a separate lookup", () => {
    expect(preserveHtsCode("8517.18.0020")).toBe("8517.18.0020");
    expect(preserveHtsCode(" 0847.30.2000 ")).toBe("0847.30.2000");
    expect(lookupHtsCode("8517.18.0020")).toBe("8517180020");
    expect(documentHtsKind("8517.18")).toBe("hs");
    expect(documentHtsKind("8517.18.0020")).toBe("hts");
  });

  it("maps header row 2 column E and keeps source HTS on the live workbook", () => {
    const packing = extractPackingListFromWorkbook(liveBuffer());
    expect(
      packing.warnings.some(
        (warning) =>
          warning.code === "header_row_detected" && /2/.test(warning.message),
      ),
    ).toBe(true);

    const lines = packing.packingList.lines;
    const conference = lines.find((line) =>
      /conference phone/i.test(nameOf(line)),
    );
    const docking = lines.find((line) => /docking station/i.test(nameOf(line)));
    expect(conference?.documentHtsCode).toBe("8517.18.0020");
    expect(conference?.sourceTariffCode).toBe("8517.18.0020");
    expect(conference?.documentHtsLookup).toBe("8517180020");
    expect(conference?.documentHtsKind).toBe("hts");
    expect(docking?.documentHtsCode).toBe("8473.30.2000");
    expect(docking?.sourceTariffCode).toBe("8473.30.2000");

    const switchRows = lines.filter((line) =>
      /ethernet switch/i.test(nameOf(line)),
    );
    expect(switchRows.length).toBeGreaterThan(0);
    const applicableSwitchRows = switchRows.filter(
      (line) =>
        line.rowRole !== "summary" &&
        line.sourceRowNumber != null &&
        line.sourceRowNumber >= 5 &&
        line.sourceRowNumber <= 8,
    );
    expect(applicableSwitchRows.length).toBeGreaterThan(0);
    expect(
      applicableSwitchRows.every((line) => line.documentHtsCode === "8517.62.0020"),
    ).toBe(true);
    const taiwanSwitch = switchRows.find(
      (line) => line.rowRole === "consolidated" && line.countryOfOrigin === "TW",
    );
    expect(taiwanSwitch?.documentHtsCode).toBe("8517.62.0010");
    expect(taiwanSwitch?.summaryHtsCode).toBe("8517.62.0020");
    expect(taiwanSwitch?.sourceHtsCodes?.map((entry) => entry.hts)).toEqual([
      "8517.62.0010",
      "8517.62.0010",
    ]);
    const origins = new Set(
      switchRows
        .filter((line) => line.selected !== false)
        .map((line) => line.countryOfOrigin),
    );
    expect(origins.size).toBeGreaterThan(1);

    const inkRows = lines.filter((line) => /ink cartridge/i.test(nameOf(line)));
    expect(
      inkRows.some(
        (line) =>
          line.rowRole !== "summary" && line.documentHtsCode === "8443.99.2010",
      ),
    ).toBe(true);

    const scanners = lines.filter((line) => /barcode scanner/i.test(nameOf(line)));
    const consolidated = scanners.find((line) => line.rowRole === "consolidated");
    expect(consolidated?.documentHtsCode).toBe("8470.50.0060");
    expect(consolidated?.sourceHtsCodes?.map((entry) => entry.hts)).toEqual([
      "8470.50.0060",
      "8470.50.0060",
    ]);
    expect(consolidated?.summaryHtsCode).toBe("8471.60.8000");
    expect(consolidated?.sourceRowNumbers).toEqual([63, 64]);

    expect(lines.filter((line) => line.selected !== false)).toHaveLength(36);
    expect(lines.filter((line) => line.rowRole === "detail")).toHaveLength(29);
    expect(lines.filter((line) => line.rowRole === "summary")).toHaveLength(11);
    expect(lines.filter((line) => line.rowRole === "consolidated")).toHaveLength(10);
    expect(
      lines
        .filter((line) => line.rowRole === "summary")
        .every((line) => line.selected === false),
    ).toBe(true);

    const invoice = extractInvoiceFromWorkbook(liveBuffer());
    expect(
      invoice.invoice.lines.find((line) => /conference phone/i.test(nameOf(line)))
        ?.documentHtsCode,
    ).toBe("8517.18.0020");
  });

  it("recognizes tariff header aliases without converting codes to numbers", () => {
    const aliases = [
      "Tariff Code",
      "HTS",
      "HTS Code",
      "HTSUS",
      "HTS Number",
      "Harmonized Tariff Code",
      "HS Code",
      "HS Tariff Code",
      "Commodity Code",
    ];
    for (const header of aliases) {
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([
        ["Qty", "Product", header],
        [1, "Cable", "0844.42.9090"],
      ]);
      XLSX.utils.book_append_sheet(workbook, sheet, "Packing");
      const buffer = XLSX.write(workbook, {
        type: "buffer",
        bookType: "xlsx",
      }) as Buffer;
      const parsed = extractPackingListFromWorkbook(buffer);
      expect(parsed.packingList.lines[0]?.documentHtsCode, header).toBe(
        "0844.42.9090",
      );
      expect(parsed.packingList.lines[0]?.sourceTariffCode, header).toBe(
        "0844.42.9090",
      );
    }
  });

  it("preserves HTS through XLS, CSV, and PDF text packing extraction", () => {
    const rows = [
      ["RCVD. QTY.", "Product", "Ext.Bid US$$", "COO", "Tariff Code"],
      ["1", "Conference Phone", "60", "CN", "8517.18.0020"],
      ["2", "Docking Station", "24", "CN", "8473.30.2000"],
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet(rows),
      "Packing",
    );
    const xls = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xls",
    }) as Buffer;
    const xlsParsed = extractPackingListFromWorkbook(xls);
    expect(xlsParsed.packingList.lines[0]?.documentHtsCode).toBe("8517.18.0020");
    expect(xlsParsed.packingList.lines[1]?.documentHtsCode).toBe("8473.30.2000");

    const csv = Buffer.from(
      [
        "RCVD. QTY.,Product,Ext.Bid US$$,COO,Tariff Code",
        "1,Conference Phone,60,CN,8517.18.0020",
        "2,Docking Station,24,CN,8473.30.2000",
      ].join("\n"),
    );
    const csvParsed = extractPackingListFromCsv(csv);
    expect(csvParsed.packingList.lines[0]?.documentHtsCode).toBe("8517.18.0020");
    expect(csvParsed.packingList.lines[1]?.sourceTariffCode).toBe("8473.30.2000");

    const pdf = extractPackingListFromPdfText(`TD 1ST BATCH OCT,26
RCVD.
QTY. Product \tExt.Bid US$$ \tCOO \tTariff Code
1 \tCONFERENCE PHONE \t60.00\t$ \tCN \t8517.18.0020
2 \tDOCKING STATION \t24.00\t$ \tCN \t8473.30.2000
`);
    expect(
      pdf.packingList.lines.find((line) =>
        /conference phone/i.test(line.description ?? ""),
      )?.documentHtsCode,
    ).toBe("8517.18.0020");
    expect(
      pdf.packingList.lines.find((line) =>
        /docking station/i.test(line.description ?? ""),
      )?.documentHtsCode,
    ).toBe("8473.30.2000");
  });

  it("persists packing HTS, keeps corrections, and does not duplicate on reprocess", async () => {
    const shipment = await seedShipment();
    const uploaded = await uploadPacking(
      shipment.id,
      liveBuffer(),
      "tdsynnex-live-packing.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(uploaded.extracted.status).toBe(201);
    expect(uploaded.body.data.extractionKind).toBe("packing_list");
    const extractedLines = uploaded.body.data.packingList?.lines ?? [];
    expect(
      extractedLines.find((line) => /conference phone/i.test(nameOf(line)))
        ?.documentHtsCode,
    ).toBe("8517.18.0020");

    const review = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/review`,
    );
    const reviewBody = (await review.json()) as DocumentExtractionResponse;
    const lines = (reviewBody.data.packingList?.lines ?? []).map((line) =>
      /conference phone/i.test(nameOf(line))
        ? {
            ...line,
            documentHtsCode: "8517.18.0099",
            manuallyEdited: true,
          }
        : line,
    );
    const draft = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/review`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packingListNumber: reviewBody.data.packingList?.packingListNumber ?? "PL-HTS",
          supplier: reviewBody.data.packingList?.supplier ?? "TD Synnex",
          lines,
          acknowledgeWarnings: true,
        }),
      },
    );
    expect(draft.status).toBe(200);
    const draftBody = (await draft.json()) as DocumentExtractionResponse;
    expect(
      draftBody.data.packingList?.lines.find((line) =>
        /conference phone/i.test(nameOf(line)),
      )?.documentHtsCode,
    ).toBe("8517.18.0099");
    expect(
      draftBody.data.packingList?.lines.find((line) =>
        /conference phone/i.test(nameOf(line)),
      )?.sourceTariffCode,
    ).toBe("8517.18.0020");

    const approved = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as ImportExtractionResponse;
    expect(approvedBody.data.importedProductIds.length).toBe(36);

    const listed = await uploaded.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const listedBody = (await listed.json()) as ProductListResponse;
    expect(listedBody.data).toHaveLength(36);
    const phone = listedBody.data.find((product) =>
      /conference phone/i.test(product.productName ?? product.description),
    );
    expect(phone?.documentHtsCode).toBe("8517.18.0099");
    expect(phone?.sourceTariffCode).toBe("8517.18.0020");
    expect(phone?.documentHtsLookup).toBe("8517180099");
    expect(phone?.htsCode == null).toBe(true);
    expect(phone?.sourceDocumentId).toBe(uploaded.documentId);
    expect(phone?.sourceWorksheetName).toBeTruthy();
    expect(phone?.sourceRowNumber).toBeGreaterThan(0);

    const docking = listedBody.data.find((product) =>
      /docking station/i.test(product.productName ?? product.description),
    );
    expect(docking?.documentHtsCode).toBe("8473.30.2000");
    expect(docking?.sourceTariffCode).toBe("8473.30.2000");

    const switches = listedBody.data.filter((product) =>
      /ethernet switch/i.test(product.productName ?? product.description),
    );
    expect(switches.length).toBeGreaterThan(1);
    expect(
      switches
        .filter((product) => product.countryOfOrigin !== "TW")
        .every((product) => product.documentHtsCode === "8517.62.0020"),
    ).toBe(true);
    expect(
      switches.find((product) => product.countryOfOrigin === "TW")?.documentHtsCode,
    ).toBe("8517.62.0010");
    expect(
      switches.find((product) => product.countryOfOrigin === "TW")?.sourceTariffCode,
    ).toBe("8517.62.0010");
    expect(new Set(switches.map((product) => product.countryOfOrigin)).size).toBe(
      switches.length,
    );

    const ink = listedBody.data.filter((product) =>
      /ink cartridge/i.test(product.productName ?? product.description),
    );
    expect(ink.length).toBeGreaterThan(0);
    expect(
      ink.every((product) => product.documentHtsCode === "8443.99.2010"),
    ).toBe(true);

    const scanner = listedBody.data.find((product) =>
      /barcode scanner/i.test(product.productName ?? product.description),
    );
    expect(scanner?.documentHtsCode).toBe("8470.50.0060");
    expect(scanner?.sourceTariffCode).toBe("8470.50.0060");
    expect(scanner?.notes ?? "").toMatch(/Detail HTS was kept/);

    const stored = await db
      .select()
      .from(products)
      .where(eq(products.shipmentId, shipment.id));
    expect(
      stored.find((row) => /conference phone/i.test(row.productName ?? row.description))
        ?.documentHtsCode,
    ).toBe("8517.18.0099");
    expect(
      stored.find((row) => /conference phone/i.test(row.productName ?? row.description))
        ?.sourceTariffCode,
    ).toBe("8517.18.0020");

    const refreshed = await uploaded.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const refreshedBody = (await refreshed.json()) as ProductListResponse;
    expect(
      refreshedBody.data.find((product) =>
        /conference phone/i.test(product.productName ?? product.description),
      )?.documentHtsCode,
    ).toBe("8517.18.0099");

    const attrs = classificationAttributesFromExtractedLine({
      productName: "Conference Phone",
      description: "Conference Phone",
      documentHtsCode: phone?.documentHtsCode,
    });
    expect(
      extractDocumentHtsHint(attrs, null, phone?.notes ?? null),
    ).toBe("8517180099");

    const retry = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect(retry.status).toBe(409);

    const reextract = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/extract`,
      { method: "POST" },
    );
    expect([200, 201]).toContain(reextract.status);
    const reextractBody = (await reextract.json()) as DocumentExtractionResponse;
    if (reextractBody.data?.id) createdExtractionIds.push(reextractBody.data.id);
    const reimport = await uploaded.app.request(
      `/api/documents/${uploaded.documentId}/review/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeWarnings: true }),
      },
    );
    expect([200, 409]).toContain(reimport.status);
    const after = await uploaded.app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const afterBody = (await after.json()) as ProductListResponse;
    expect(afterBody.data).toHaveLength(36);
    expect(
      afterBody.data.find((product) =>
        /conference phone/i.test(product.productName ?? product.description),
      )?.documentHtsCode,
    ).toBe("8517.18.0099");
  });
});
