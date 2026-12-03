import { describe, expect, it } from "vitest";
import { recognizeLabeledField, valueBelowLabel } from "./field-recognize";
import { recoverMissingFields } from "./missing-field-recovery";
import { parseOcrNumber } from "./numeric-ocr";
import { evaluateExtractionQuality } from "../quality/extraction-quality";

describe("valueBelowLabel", () => {
  it("reads the next line after a label with empty same-line value", () => {
    const text = "HAWB No\nHAWB-12345\nShipper\nACME LLC\n";
    const labelEnd = text.indexOf("HAWB No") + "HAWB No".length;
    expect(valueBelowLabel(text, labelEnd)).toBe("HAWB-12345");
  });
});

describe("recognizeLabeledField candidates", () => {
  it("rejects legal boilerplate and keeps it as a rejected candidate", () => {
    const result = recognizeLabeledField({
      text: "Shipper: without recourse to the carrier shipment\nShipper: ACME FREIGHT LLC\n",
      labels: ["Shipper"],
    });
    expect(result.value).toMatch(/ACME FREIGHT/i);
    expect(
      result.candidates.some(
        (candidate) =>
          !candidate.accepted && candidate.rejectReason === "legal_boilerplate",
      ),
    ).toBe(true);
  });

  it("marks ambiguous peers when multiple colon-labeled values differ", () => {
    const result = recognizeLabeledField({
      text: "Invoice No: A-1\nInvoice No: B-2\n",
      labels: ["Invoice No"],
    });
    expect(result.status).toBe("ambiguous");
    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
  });
});

describe("recoverMissingFields", () => {
  it("does not invent values when text has no evidence", () => {
    const result = recoverMissingFields({
      text: "Packing List\nNo identifiers present\n",
      missingFields: ["invoiceNumber"],
    });
    expect(result.stillMissing).toContain("invoiceNumber");
    expect(result.recovered[0]?.value).toBeNull();
  });
});

describe("parseOcrNumber", () => {
  it("handles European decimal commas and thousand separators", () => {
    expect(parseOcrNumber("1.234,56").value).toBeCloseTo(1234.56);
    expect(parseOcrNumber("1,234.56").value).toBeCloseTo(1234.56);
  });

  it("applies conservative digit confusable correction", () => {
    const result = parseOcrNumber("1O.5O");
    expect(result.value).toBeCloseTo(10.5);
  });
});

describe("evaluateExtractionQuality", () => {
  it("flags missing fields without claiming statistical accuracy", () => {
    const report = evaluateExtractionQuality({
      documentType: "commercial_invoice",
      missingFields: ["currency", "supplier", "lines"],
      warnings: [],
      errors: [],
      lineCount: 0,
    });
    expect(report.status).toBe("unreliable");
    expect(report.notes.some((note) => /not measured/i.test(note))).toBe(true);
    expect(report.missingFields).toContain("currency");
  });
});
