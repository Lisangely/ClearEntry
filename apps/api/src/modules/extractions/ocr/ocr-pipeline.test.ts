import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempFiles, PdfRenderError, renderPdfPages } from "./pdf-page-renderer";
import { runLocalPdfOcrPipeline } from "./local-ocr-pipeline";
import { normalizeOcrText, type LocalOcrEngine } from "./tesseract-ocr";
import { extractTransportFromText } from "../parsers/transport-document";
import { buildTransportFieldComparisons } from "../transport-apply.service";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function buildTextPdf(lines: string[]) {
  const contentLines = lines
    .map((line, index) => {
      const y = 740 - index * 18;
      const escaped = line
        .replaceAll("\\", "\\\\")
        .replaceAll("(", "\\(")
        .replaceAll(")", "\\)");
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
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${object}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf);
}

function mockEngine(textByCall: string[]): LocalOcrEngine {
  let index = 0;
  return {
    async recognize() {
      const text = textByCall[Math.min(index, textByCall.length - 1)] ?? "";
      index += 1;
      const words = text.split(/\s+/).filter(Boolean);
      return {
        text,
        confidence: 90,
        width: 1000,
        height: 1400,
        hasSpatialData: true,
        segments: words.map((word, readingOrder) => ({
          text: word,
          bboxPixels: {
            x0: readingOrder * 40,
            y0: 100,
            x1: readingOrder * 40 + 35,
            y1: 120,
          },
          bbox: {
            x: (readingOrder * 40) / 1000,
            y: 100 / 1400,
            width: 35 / 1000,
            height: 20 / 1400,
          },
          confidence: 88,
          readingOrder,
          level: "word" as const,
        })),
      };
    },
    async terminate() {},
  };
}

describe("PDF OCR pipeline", () => {
  it("uses direct PDF text for digital documents without OCR", async () => {
    const buffer = buildTextPdf([
      "Commercial Invoice",
      "Invoice Number: INV-100",
      "This page has plenty of selectable digital text for extraction reliability checks.",
    ]);
    const result = await runLocalPdfOcrPipeline(buffer, {
      dpi: 150,
      maxPages: 5,
      ocrEnabled: true,
      engine: mockEngine(["SHOULD_NOT_RUN"]),
    });
    expect(result.extractionMethod).toBe("pdf_text");
    expect(result.combinedText).toContain("INV-100");
    expect(result.pages.every((page) => page.method === "pdf_text")).toBe(true);
    expect(result.tempCleaned).toBe(true);
  });

  it("renders pages and runs OCR when embedded text is missing", async () => {
    // Minimal PDF without text content operators — treated as scanned.
    const buffer = Buffer.from(
      `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>endobj
xref
0 4
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
trailer<< /Size 4 /Root 1 0 R >>
startxref
190
%%EOF`,
    );

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-render-"));
    tempDirs.push(tempDir);

    const rendered = await renderPdfPages(
      buffer,
      { dpi: 120, maxPages: 2, tempDir },
    );
    expect(rendered.pageCount).toBe(1);
    expect(rendered.pages[0]?.png.subarray(0, 8).toString("hex")).toBe(
      "89504e470d0a1a0a",
    );
    expect(fs.existsSync(rendered.tempFiles[0]!)).toBe(true);
    await cleanupTempFiles(rendered.tempFiles);
    expect(fs.existsSync(rendered.tempFiles[0]!)).toBe(false);

    const ocr = await runLocalPdfOcrPipeline(buffer, {
      dpi: 120,
      maxPages: 2,
      engine: mockEngine([
        "Bill of Lading Number: BL-2026-100\nShipper: Acme Exporters\nConsignee: ClearEntry Imports\nContainer Numbers: MSCU1234567\nSeal Numbers: SEAL9",
      ]),
    });
    expect(ocr.extractionMethod).toBe("local_ocr");
    expect(ocr.combinedText).toContain("BL-2026-100");
    expect(ocr.pages[0]?.method).toBe("local_ocr");
    expect(ocr.pages[0]?.hasSpatialData).toBe(true);
    expect(ocr.pages[0]?.segments.length).toBeGreaterThan(0);
    expect(ocr.pages[0]?.segments[0]?.bbox).not.toBeNull();
    expect(ocr.tempCleaned).toBe(true);
  });

  it("handles corrupted and empty PDFs", async () => {
    const corrupted = await runLocalPdfOcrPipeline(Buffer.from("not-a-pdf"), {
      dpi: 150,
      maxPages: 1,
      engine: mockEngine([""]),
    });
    expect(corrupted.errors.length).toBeGreaterThan(0);

    await expect(
      renderPdfPages(Buffer.alloc(0), {
        dpi: 150,
        maxPages: 1,
        tempDir: os.tmpdir(),
      }),
    ).rejects.toBeInstanceOf(PdfRenderError);
  });

  it("preserves OCR numbers and product-like tokens during normalization", () => {
    expect(normalizeOcrText("SKU-12.5  Qty: 10\n\n\nTotal 1,234.50")).toContain(
      "SKU-12.5",
    );
    expect(normalizeOcrText("SKU-12.5  Qty: 10\n\n\nTotal 1,234.50")).toContain(
      "1,234.50",
    );
  });
});

describe("transport extraction and apply comparison", () => {
  it("extracts BOL fields including multiple containers", () => {
    const parsed = extractTransportFromText(
      [
        "Bill of Lading Number: BL-2026-105",
        "Shipper: Ocean Sellers Ltd",
        "Consignee: Port Buyers Inc",
        "Notify Party: Broker Co",
        "Vessel Name: Atlantic Star",
        "Voyage Number: V90",
        "Port of Loading: Shanghai",
        "Port of Discharge: Los Angeles",
        "Container Numbers: MSCU1234567, MSCU7654321",
        "Seal Numbers: SEAL1 SEAL2",
        "Gross Weight: 1200 KG",
        "Total Packages: 40",
      ].join("\n"),
      "bill_of_lading",
    );
    expect(parsed.transport.documentNumber).toBe("BL-2026-105");
    expect(parsed.transport.containerNumbers).toEqual([
      "MSCU1234567",
      "MSCU7654321",
    ]);
    expect(parsed.transport.sealNumbers).toEqual(["SEAL1", "SEAL2"]);
    expect(parsed.transport.mode).toBe("ocean");
  });

  it("builds conservative field comparisons", () => {
    const comparisons = buildTransportFieldComparisons({
      shipment: {
        billOfLadingNumber: "BL-2026-100",
        supplier: null,
        consignee: "Port Buyers Inc",
        containerNumber: null,
        transportationMode: "ocean",
      },
      transport: {
        documentNumber: "BL-2026-105",
        documentDate: null,
        shipper: "Ocean Sellers Ltd",
        consignee: "Port Buyers Inc",
        notifyParty: null,
        carrier: null,
        vesselName: null,
        voyageNumber: null,
        flightNumber: null,
        portOfLoading: null,
        portOfDischarge: null,
        placeOfDelivery: null,
        containerNumbers: ["MSCU1234567"],
        sealNumbers: [],
        totalPackages: null,
        grossWeight: null,
        weightUnit: null,
        cargoDescription: null,
        mode: "ocean",
      },
      documentType: "bill_of_lading",
    });

    const bol = comparisons.find((row) => row.field === "billOfLadingNumber");
    expect(bol?.status).toBe("different");
    expect(bol?.selectedByDefault).toBe(false);

    const shipper = comparisons.find((row) => row.field === "supplier");
    expect(shipper?.status).toBe("missing_current");
    expect(shipper?.selectedByDefault).toBe(true);

    const consignee = comparisons.find((row) => row.field === "consignee");
    expect(consignee?.status).toBe("same");
    expect(consignee?.selectedByDefault).toBe(false);
  });
});
