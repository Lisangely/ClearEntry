import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { extractInvoiceFromWorkbook } from "./xlsx-invoice";
import { extractPackingListFromWorkbook } from "./xlsx-packing-list";
import { readWorkbookSheets } from "./workbook-sheet";
import { findTabularHeaderRow, mapHeaderIndexes } from "./tabular-invoice";
import {
  classifyProductTableRows,
  type ProductTableColumnIndexes,
} from "./product-table-rows";

const d51Path = path.join(
  import.meta.dirname,
  "../fixtures/commercial-invoice-d51.xlsx",
);
const uploadPath =
  "/cursor/stores/self/uploads/Commercial_Invoice_D51 (1).xlsx";

function d51Buffer() {
  const buffer = fs.readFileSync(d51Path);
  if (fs.existsSync(uploadPath)) {
    const upload = fs.readFileSync(uploadPath);
    expect(createHash("sha256").update(buffer).digest("hex")).toBe(
      createHash("sha256").update(upload).digest("hex"),
    );
  }
  return buffer;
}

describe("product table boundary detection (D51)", () => {
  it("classifies Sheet1 rows 2–41 as PRODUCT_DETAIL and 42–51 as non-products", () => {
    const sheets = readWorkbookSheets(d51Buffer());
    const sheet = sheets.find((item) => item.sheetName === "Sheet1") ?? sheets[0]!;
    const foundHeader = findTabularHeaderRow(sheet.rows);
    expect(foundHeader?.index).toBe(0);
    const indexes = foundHeader!.indexes;
    const columnIndexes: ProductTableColumnIndexes = {
      description: indexes.description,
      productName: indexes.productName,
      commoditySpecification: indexes.commoditySpecification,
      sku: indexes.sku,
      quantity: indexes.quantity,
      unitPrice: indexes.unitPrice,
      lineTotal: indexes.lineTotal,
      countryOfOrigin: indexes.countryOfOrigin,
      documentHtsCode: indexes.documentHtsCode,
      contents: indexes.contents,
    };

    const dataRows = [];
    for (let absoluteIndex = 1; absoluteIndex < sheet.rows.length; absoluteIndex += 1) {
      const row = sheet.rows[absoluteIndex] ?? [];
      if (!row.some((value) => String(value ?? "").trim() !== "")) continue;
      dataRows.push({
        absoluteIndex,
        sourceRowNumber: sheet.rowNumbers[absoluteIndex] ?? absoluteIndex + 1,
        cells: row,
      });
    }

    const classified = classifyProductTableRows(dataRows, columnIndexes, {
      headerCells: sheet.rows[0],
    });
    const byRow = new Map(
      classified.classifications.map((row) => [row.sourceRowNumber, row]),
    );

    expect(classified.productAbsoluteIndexes).toHaveLength(40);
    expect(byRow.get(2)?.kind).toBe("PRODUCT_DETAIL");
    expect(byRow.get(41)?.kind).toBe("PRODUCT_DETAIL");
    expect(byRow.get(41)?.sourceRowNumber).toBe(41);

    // Master Blaster is the last product.
    const master = sheet.rows[40];
    expect(String(master?.[6] ?? "")).toMatch(/Master Blaster/i);

    expect(byRow.get(42)?.kind).toBe("DOCUMENT_TOTAL");
    expect(byRow.get(43)?.kind).toBe("DOCUMENT_TOTAL");
    expect(byRow.get(45)?.kind).toBe("CHECK_OR_RECONCILIATION");
    expect(byRow.get(46)?.kind).toBe("CHECK_OR_RECONCILIATION");
    expect(byRow.get(48)?.kind).toBe("SECTION_HEADER");
    expect(byRow.get(49)?.kind).toBe("SKID_OR_PALLET_SUMMARY");
    expect(byRow.get(50)?.kind).toBe("SKID_OR_PALLET_SUMMARY");
    expect(byRow.get(51)?.kind).toBe("SKID_OR_PALLET_SUMMARY");

    expect(classified.totals.totalBoxes).toBe(61);
    expect(classified.totals.totalAmount).toBe(61592.8);
    expect(classified.totals.totalWeight).toBeCloseTo(2433.158, 3);
    expect(classified.totals.weightUnit).toBe("lbs");
    expect(classified.boundaryAbsoluteIndex).not.toBeNull();
  });

  it("imports exactly 40 products and keeps Nylon Case / Lock Parts separate", () => {
    const parsed = extractInvoiceFromWorkbook(d51Buffer());
    const importable = parsed.invoice.lines.filter(
      (line) => line.selected !== false,
    );

    expect(importable).toHaveLength(40);
    expect(parsed.invoice.lines).toHaveLength(40);
    expect(importable[importable.length - 1]?.productName).toBe("Master Blaster");
    expect(importable[importable.length - 1]?.sourceRowNumber).toBe(41);

    const nylon = importable.filter((line) => line.productName === "Nylon Case");
    const lockParts = importable.filter((line) => line.productName === "Lock Parts");
    expect(nylon.length).toBeGreaterThanOrEqual(2);
    expect(lockParts.length).toBeGreaterThanOrEqual(2);

    expect(
      parsed.invoice.lines.some((line) =>
        /total boxes|skid|difference|original order total/i.test(
          `${line.description ?? ""} ${line.productName ?? ""}`,
        ),
      ),
    ).toBe(false);

    expect(parsed.invoice.invoiceTotal).toBe(61592.8);
    expect(
      parsed.warnings.some((warning) => warning.code === "product_table_boundary"),
    ).toBe(true);
    expect(
      parsed.warnings.some((warning) => warning.code === "document_totals_detected"),
    ).toBe(true);
  });

  it("does not treat a plain HS + Unit Price invoice as packing bid-export", () => {
    const sheets = readWorkbookSheets(d51Buffer());
    const sheet = sheets[0]!;
    const headers = (sheet.rows[0] ?? []).map((value) => String(value ?? ""));
    const indexes = mapHeaderIndexes(headers);
    expect(indexes.documentHtsCode).toBeDefined();
    expect(indexes.unitPrice).toBeDefined();
    expect(indexes.lineTotal).toBeDefined();
    const parsed = extractInvoiceFromWorkbook(d51Buffer());
    expect(
      parsed.warnings.some((warning) => warning.code === "packing_columns_on_invoice"),
    ).toBe(false);
  });

  it("applies the same boundary rules on the packing-list workbook path", () => {
    const parsed = extractPackingListFromWorkbook(d51Buffer());
    const importable = parsed.packingList.lines.filter(
      (line) => line.selected !== false,
    );
    expect(importable.length).toBe(40);
    expect(parsed.packingList.totalPackages).toBe(61);
    expect(parsed.packingList.totalGrossWeight).toBeCloseTo(2433.158, 3);
  });
});

describe("product table boundary — synthetic footer without hardcoded rows", () => {
  it("stops after the first document total even when product-like text follows", () => {
    const rows = [
      {
        absoluteIndex: 1,
        sourceRowNumber: 2,
        cells: ["Widget A", "10", "5", "50", "CN", "8301.60.0010", "1 of 1"],
      },
      {
        absoluteIndex: 2,
        sourceRowNumber: 3,
        cells: ["Widget B", "2", "3", "6", "CA", "8205.59.5560", "1 of 1"],
      },
      {
        absoluteIndex: 3,
        sourceRowNumber: 4,
        cells: ["Total Boxes", "12", "", "56", "", "", ""],
      },
      {
        absoluteIndex: 4,
        sourceRowNumber: 5,
        cells: ["Skid summary", "Boxes", "Dimensions", "", "", "", ""],
      },
      {
        absoluteIndex: 5,
        sourceRowNumber: 6,
        cells: ["Skid A", "7", "48 x 40 x 40", "", "", "", ""],
      },
    ];
    const classified = classifyProductTableRows(rows, {
      description: 0,
      quantity: 1,
      unitPrice: 2,
      lineTotal: 3,
      countryOfOrigin: 4,
      documentHtsCode: 5,
      contents: 6,
    });
    expect(
      classified.classifications
        .filter((row) => row.kind === "PRODUCT_DETAIL")
        .map((row) => row.sourceRowNumber),
    ).toEqual([2, 3]);
    expect(classified.classifications.find((row) => row.sourceRowNumber === 4)?.kind).toBe(
      "DOCUMENT_TOTAL",
    );
    expect(classified.classifications.find((row) => row.sourceRowNumber === 6)?.kind).toBe(
      "SKID_OR_PALLET_SUMMARY",
    );
    expect(classified.totals.totalBoxes).toBe(12);
    expect(classified.totals.totalAmount).toBe(56);
  });
});
