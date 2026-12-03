import { describe, expect, it } from "vitest";
import type { ExtractedInvoice, ExtractedPackingList } from "@clearentry/shared";
import {
  buildDocumentComparison,
  compareHeaderFields,
} from "./matching-engine";

function invoice(overrides?: Partial<ExtractedInvoice>): ExtractedInvoice {
  return {
    invoiceNumber: "INV-1",
    invoiceDate: "2026-03-15",
    supplier: "Supplier Co",
    consignee: "Buyer Co",
    currency: "USD",
    countryOfOrigin: "China",
    invoiceTotal: 100,
    lines: [
      {
        lineKey: "inv-1",
        sku: "SKU-A",
        description: "Product A",
        quantity: 500,
        unitOfMeasure: "EA",
        unitPrice: 1,
        lineTotal: 500,
        countryOfOrigin: "China",
        selected: true,
      },
    ],
    ...overrides,
  };
}

function packing(
  overrides?: Partial<ExtractedPackingList>,
): ExtractedPackingList {
  return {
    packingListNumber: "PL-1",
    packingListDate: "2026-03-16",
    supplier: "Supplier Co",
    consignee: "Buyer Co",
    shipmentReference: "SHP-1",
    countryOfOrigin: "China",
    totalPackages: 10,
    totalGrossWeight: 100,
    totalNetWeight: 90,
    weightUnit: "KG",
    lines: [
      {
        lineKey: "pl-1",
        sku: "SKU-A",
        description: "Product A",
        quantity: 500,
        unitOfMeasure: "EA",
        unitPrice: null,
        lineTotal: null,
        countryOfOrigin: "China",
        packages: 10,
        grossWeight: 100,
        netWeight: 90,
        selected: true,
      },
    ],
    ...overrides,
  };
}

describe("document matching engine", () => {
  it("matches exact SKUs", () => {
    const result = buildDocumentComparison(invoice(), packing());
    expect(result.summary.matched).toBe(1);
    expect(result.results[0]?.matchStatus).toBe("matched");
  });

  it("detects quantity mismatches", () => {
    const result = buildDocumentComparison(
      invoice(),
      packing({
        lines: [
          {
            lineKey: "pl-1",
            sku: "SKU-A",
            description: "Product A",
            quantity: 450,
            unitOfMeasure: "EA",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
    );
    expect(result.results[0]?.matchStatus).toBe("mismatch");
    expect(result.results[0]?.quantityDifference).toBe(50);
    expect(result.results[0]?.details).toContain("Difference: 50");
  });

  it("detects missing and unexpected products", () => {
    const result = buildDocumentComparison(
      invoice({
        lines: [
          {
            lineKey: "inv-1",
            sku: "SKU-A",
            description: "Product A",
            quantity: 10,
            unitOfMeasure: "EA",
            unitPrice: 1,
            lineTotal: 10,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
      packing({
        lines: [
          {
            lineKey: "pl-2",
            sku: "SKU-B",
            description: "Product B",
            quantity: 5,
            unitOfMeasure: "EA",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
    );
    expect(result.summary.missing).toBe(1);
    expect(result.summary.unexpected).toBe(1);
  });

  it("matches by normalized description when SKU is absent", () => {
    const result = buildDocumentComparison(
      invoice({
        lines: [
          {
            lineKey: "inv-1",
            sku: null,
            description: "Product A Widget",
            quantity: 10,
            unitOfMeasure: "EA",
            unitPrice: 1,
            lineTotal: 10,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
      packing({
        lines: [
          {
            lineKey: "pl-1",
            sku: null,
            description: "product a widget",
            quantity: 10,
            unitOfMeasure: "EA",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
    );
    expect(result.results[0]?.matchStatus).toBe("matched");
  });

  it("marks duplicate SKU candidates as requiring review", () => {
    const result = buildDocumentComparison(
      invoice(),
      packing({
        lines: [
          {
            lineKey: "pl-1",
            sku: "SKU-A",
            description: "Product A",
            quantity: 200,
            unitOfMeasure: "EA",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
          {
            lineKey: "pl-2",
            sku: "SKU-A",
            description: "Product A alt",
            quantity: 300,
            unitOfMeasure: "EA",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
    );
    expect(result.results[0]?.matchStatus).toBe("requires_review");
  });

  it("does not compare quantities when units are incompatible", () => {
    const result = buildDocumentComparison(
      invoice(),
      packing({
        lines: [
          {
            lineKey: "pl-1",
            sku: "SKU-A",
            description: "Product A",
            quantity: 50,
            unitOfMeasure: "CTN",
            unitPrice: null,
            lineTotal: null,
            countryOfOrigin: "China",
            selected: true,
          },
        ],
      }),
    );
    expect(result.results[0]?.matchStatus).toBe("not_comparable");
    expect(result.results[0]?.discrepancyCodes).toContain(
      "unit_of_measure_mismatch",
    );
  });

  it("flags supplier header mismatches", () => {
    const rows = compareHeaderFields(
      invoice({ supplier: "Alpha" }),
      packing({ supplier: "Beta" }),
    );
    expect(rows[0]?.matchStatus).toBe("mismatch");
    expect(rows[0]?.discrepancyCodes).toContain("supplier_mismatch");
  });
});
