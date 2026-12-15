import { describe, expect, it } from "vitest";
import {
  buildExtractionValidation,
  calculateInvoiceProductTotalMajor,
  fromMinorUnits,
  hasBlockingValidationErrors,
  lineTotalMinor,
  recalculateLineMajor,
  toMinorUnits,
  type ExtractedInvoice,
} from "@clearentry/shared";

describe("exact monetary calculations", () => {
  it("computes line totals using minor units instead of float drift", () => {
    expect(lineTotalMinor(3, toMinorUnits(0.1))).toBe(30);
    expect(recalculateLineMajor(3, 0.1)).toBe(0.3);
    expect(recalculateLineMajor(100, 89.5)).toBe(8950);
    expect(fromMinorUnits(toMinorUnits(14950))).toBe(14950);
  });

  it("sums selected product lines precisely", () => {
    const total = calculateInvoiceProductTotalMajor([
      {
        lineKey: "1",
        sku: "A",
        description: "Item A",
        quantity: 100,
        unitOfMeasure: "EA",
        unitPrice: 89.5,
        lineTotal: 8950,
        countryOfOrigin: "China",
        selected: true,
      },
      {
        lineKey: "2",
        sku: "B",
        description: "Item B",
        quantity: 400,
        unitOfMeasure: "EA",
        unitPrice: 15,
        lineTotal: 6000,
        countryOfOrigin: "China",
        selected: true,
      },
      {
        lineKey: "3",
        sku: "C",
        description: "Skipped",
        quantity: 10,
        unitOfMeasure: "EA",
        unitPrice: 99,
        lineTotal: 990,
        countryOfOrigin: "China",
        selected: false,
      },
    ]);
    expect(total).toBe(14950);
  });
});

describe("extraction validation rules", () => {
  const baseInvoice: ExtractedInvoice = {
    invoiceNumber: "INV-1",
    invoiceDate: "2026-03-15",
    supplier: "Supplier Co",
    consignee: "Buyer Co",
    currency: "USD",
    countryOfOrigin: "China",
    invoiceTotal: 100,
    lines: [
      {
        lineKey: "1",
        sku: "SKU-1",
        description: "Widget",
        quantity: 2,
        unitOfMeasure: "EA",
        unitPrice: 50,
        lineTotal: 100,
        countryOfOrigin: "China",
        selected: true,
      },
    ],
  };

  it("flags missing line fields as blocking; header invoice#/supplier as warnings; currency defaults to USD", () => {
    const issues = buildExtractionValidation({
      invoice: {
        ...baseInvoice,
        invoiceNumber: null,
        supplier: null,
        currency: null,
        lines: [
          {
            ...baseInvoice.lines[0]!,
            description: null,
            quantity: null,
            unitPrice: null,
            countryOfOrigin: null,
            sku: null,
          },
        ],
      },
    });

    expect(issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "missing_invoice_number",
        "missing_supplier",
        "missing_description",
        "missing_quantity",
        "missing_unit_price",
        "missing_country_of_origin",
        "missing_sku",
      ]),
    );
    expect(issues.some((issue) => issue.code === "missing_currency")).toBe(
      false,
    );
    expect(
      issues.find((issue) => issue.code === "missing_invoice_number")?.severity,
    ).toBe("warning");
    expect(
      issues.find((issue) => issue.code === "missing_supplier")?.severity,
    ).toBe("warning");
    // Line-level required fields still block; optional headers do not.
    expect(hasBlockingValidationErrors(issues)).toBe(true);
  });

  it("allows approval when only optional invoice header fields are missing", () => {
    const issues = buildExtractionValidation({
      invoice: {
        ...baseInvoice,
        invoiceNumber: null,
        supplier: null,
        currency: null,
      },
    });

    expect(
      issues.find((issue) => issue.code === "missing_invoice_number")?.severity,
    ).toBe("warning");
    expect(
      issues.find((issue) => issue.code === "missing_supplier")?.severity,
    ).toBe("warning");
    expect(issues.some((issue) => issue.code === "missing_currency")).toBe(
      false,
    );
    expect(hasBlockingValidationErrors(issues)).toBe(false);
  });

  it("treats invoice total mismatch as a warning", () => {
    const issues = buildExtractionValidation({
      invoice: {
        ...baseInvoice,
        invoiceTotal: 150,
      },
    });
    const mismatch = issues.find(
      (issue) => issue.code === "invoice_total_mismatch",
    );
    expect(mismatch?.severity).toBe("warning");
    expect(hasBlockingValidationErrors(issues)).toBe(false);
  });
});
