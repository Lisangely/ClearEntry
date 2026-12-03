import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractInvoiceFromPdfText } from "../parsers/pdf-invoice";
import { extractTransportFromText } from "../parsers/transport-document";
import { recoverMissingFields } from "../parsers/missing-field-recovery";
import { scoreFields } from "./score-extraction";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function readFixture(name: string) {
  const ocr = fs.readFileSync(path.join(fixturesDir, `${name}.ocr.txt`), "utf8");
  const golden = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, `${name}.golden.json`), "utf8"),
  ) as {
    id: string;
    documentType: string;
    fields: Record<string, string | number | null>;
    lineCountMin?: number;
  };
  return { ocr, golden };
}

describe("Phase 2.8.4 evaluation fixtures", () => {
  it("scores invoice alternate-label fixture with measurable field recall", () => {
    const { ocr, golden } = readFixture("invoice-alt-labels");
    const result = extractInvoiceFromPdfText(ocr);
    const actual = {
      invoiceNumber: result.invoice.invoiceNumber,
      invoiceDate: result.invoice.invoiceDate,
      supplier: result.invoice.supplier,
      consignee: result.invoice.consignee,
      currency: result.invoice.currency,
      countryOfOrigin: result.invoice.countryOfOrigin,
      invoiceTotal: result.invoice.invoiceTotal,
      purchaseOrderReference: result.invoice.purchaseOrderReference,
    };
    const score = scoreFields({ expected: golden.fields, actual });

    // Baseline before expanded synonyms (narrow legacy labels only).
    const beforeNarrow = scoreFields({
      expected: golden.fields,
      actual: {
        invoiceNumber: /Invoice Number\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        invoiceDate: /Invoice Date\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        supplier: /Supplier\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        consignee: /Consignee\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        currency: /Currency\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        countryOfOrigin:
          /Country of Origin\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        invoiceTotal: /Invoice Total\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        purchaseOrderReference:
          /Purchase Order\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
      },
    });

    // Measurable improvement: expanded labels + recovery vs narrow legacy labels.
    expect(score.fieldRecall).toBeGreaterThan(beforeNarrow.fieldRecall);
    expect(score.fieldRecall).toBeGreaterThanOrEqual(0.75);
    expect(score.hits).toBeGreaterThanOrEqual(6);
    if (golden.lineCountMin) {
      expect(result.invoice.lines.length).toBeGreaterThanOrEqual(
        golden.lineCountMin,
      );
    }
  });

  it("recovers AWB values placed below labels", () => {
    const { ocr, golden } = readFixture("awb-below-label");
    const result = extractTransportFromText(ocr, "air_waybill");
    const actual = {
      documentNumber: result.transport.documentNumber,
      shipper: result.transport.shipper,
      consignee: result.transport.consignee,
      portOfLoading: result.transport.portOfLoading,
      portOfDischarge: result.transport.portOfDischarge,
      flightNumber: result.transport.flightNumber,
    };
    const score = scoreFields({ expected: golden.fields, actual });

    // Baseline: same-line-only capture misses below-label AWB layouts.
    const beforeSameLineOnly = scoreFields({
      expected: golden.fields,
      actual: {
        documentNumber: /HAWB No\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        shipper: /Shipper\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        consignee: /Consignee\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        portOfLoading:
          /Airport of Departure\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        portOfDischarge:
          /Airport of Destination\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
        flightNumber: /Flight Number\s*:\s*([^\n]+)/i.exec(ocr)?.[1] ?? null,
      },
    });
    expect(score.fieldRecall).toBeGreaterThan(beforeSameLineOnly.fieldRecall);
    expect(score.fieldRecall).toBeGreaterThanOrEqual(0.66);
    expect(score.hits).toBeGreaterThanOrEqual(4);
  });

  it("second-pass recovery finds Inv # when first labels are too narrow", () => {
    const text = "Commercial Invoice\nINV No: ZZ-9001\nSeller: Demo Co\n";
    const recovery = recoverMissingFields({
      text,
      missingFields: ["invoiceNumber", "supplier"],
    });
    const invoiceNumber = recovery.recovered.find(
      (item) => item.fieldPath === "invoiceNumber",
    );
    const supplier = recovery.recovered.find(
      (item) => item.fieldPath === "supplier",
    );
    expect(invoiceNumber?.value).toMatch(/ZZ-9001/i);
    expect(supplier?.value).toMatch(/Demo Co/i);
  });
});
