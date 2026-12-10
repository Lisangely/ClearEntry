import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { extractInvoiceFromWorkbook } from "./xlsx-invoice";
import { extractPackingListFromWorkbook } from "./xlsx-packing-list";
import {
  findTabularHeaderRow,
  mapHeaderIndexes,
  parseTabularInvoice,
} from "./tabular-invoice";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(
  here,
  "../fixtures/tdsynnex-3rd-batch-export-sample.xlsx",
);
const liveUploadPath =
  "/cursor/stores/self/uploads/Copy_of_3rd_Batch_TDSynnex_Oct26_EXPORT_COPY_SENT.xlsx";

const TD_HEADERS = [
  "RCVD. QTY.",
  "Product",
  "Ext.Bid US$$",
  "COO",
  "Tariff Code",
];

describe("TD Synnex Excel uploaded as commercial_invoice", () => {
  it("maps RCVD QTY / Product / Ext.Bid / COO / Tariff Code headers", () => {
    const indexes = mapHeaderIndexes(TD_HEADERS);
    expect(indexes.quantity).toBe(0);
    expect(indexes.description).toBe(1);
    expect(indexes.lineTotal).toBe(2);
    expect(indexes.countryOfOrigin).toBe(3);
    expect(indexes.documentHtsCode).toBe(4);
    // Tariff Code is advisory document HTS — never treated as product SKU.
    expect(indexes.sku).toBeUndefined();
  });

  it("finds header below a title row", () => {
    const rows = [
      ["TD 3rd BATCH OCT,26"],
      TD_HEADERS,
      ["3", "Conference Phone", "60", "CN", "8517.18.0020"],
    ];
    const found = findTabularHeaderRow(rows);
    expect(found?.index).toBe(1);
    expect(found?.indexes.description).toBe(1);
    expect(found?.indexes.lineTotal).toBe(2);
    expect(found?.indexes.documentHtsCode).toBe(4);
  });

  it("parseTabularInvoice recovers product lines and skips totals-only rows", () => {
    const rows = [
      ["TD 3rd BATCH OCT,26"],
      TD_HEADERS,
      ["3", "Conference Phone", "60", "CN", "8517.18.0020"],
      ["1", "Docking Station", "60", "CN", "8473.30.2000"],
      ["", "", "13745.4", "", ""],
    ];
    const parsed = parseTabularInvoice(rows);
    expect(parsed.errors.filter((error) => error.code === "no_lines")).toHaveLength(
      0,
    );
    expect(parsed.invoice.lines).toHaveLength(2);
    expect(parsed.invoice.lines[0]?.description).toBe("Conference Phone");
    expect(parsed.invoice.lines[0]?.quantity).toBe(3);
    expect(parsed.invoice.lines[0]?.lineTotal).toBe(60);
    expect(parsed.invoice.lines[0]?.unitPrice).toBe(20);
    expect(parsed.invoice.lines[0]?.countryOfOrigin).toBe("CN");
    expect(parsed.invoice.lines[0]?.documentHtsCode).toBe("8517.18.0020");
    expect(parsed.invoice.lines[0]?.sku).toBeNull();
    expect(parsed.invoice.currency).toBe("USD");
    expect(
      parsed.warnings.some(
        (warning) => warning.code === "packing_columns_on_invoice",
      ),
    ).toBe(true);
  });

  it("extracts lines from the committed TD Synnex sample workbook", () => {
    expect(fs.existsSync(fixturePath)).toBe(true);
    const parsed = extractInvoiceFromWorkbook(fs.readFileSync(fixturePath));
    expect(
      parsed.errors.filter((error) => error.code === "no_lines"),
    ).toHaveLength(0);
    expect(parsed.invoice.lines.length).toBeGreaterThanOrEqual(5);
    expect(
      parsed.invoice.lines.every((line) =>
        Boolean(line.description?.match(/[A-Za-z]/)),
      ),
    ).toBe(true);
    const phone = parsed.invoice.lines.find((line) =>
      /conference phone/i.test(line.description ?? ""),
    );
    expect(phone?.quantity).toBe(3);
    expect(phone?.countryOfOrigin).toMatch(/CN/i);
    expect(phone?.documentHtsCode).toMatch(/^8517/);
    expect(phone?.lineTotal).toBe(60);
    expect(phone?.unitPrice).toBe(20);
    expect(phone?.sku).toBeNull();
    expect(
      parsed.warnings.some(
        (warning) => warning.code === "packing_columns_on_invoice",
      ),
    ).toBe(true);
  });

  it("keeps packing-list path correct for the same sheet shape", () => {
    const rows = [
      ["TD 3rd BATCH OCT,26"],
      TD_HEADERS,
      ["3", "Conference Phone", "60", "CN", "8517.18.0020"],
      ["1", "Docking Station", "60", "CN", "8473.30.2000"],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Sheet2");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const packing = extractPackingListFromWorkbook(buffer);
    expect(packing.packingList.lines).toHaveLength(2);
    expect(packing.packingList.lines[0]?.description).toBe("Conference Phone");
    expect(packing.packingList.lines[0]?.quantity).toBe(3);
    expect(packing.packingList.lines[0]?.lineTotal).toBe(60);
    expect(packing.packingList.lines[0]?.unitPrice).toBe(20);
    expect(packing.packingList.lines[0]?.documentHtsCode).toBe("8517.18.0020");
    expect(packing.packingList.lines[0]?.sku).toBeNull();
  });

  it("extracts product lines from the live uploaded 3rd-batch workbook when present", () => {
    if (!fs.existsSync(liveUploadPath)) return;
    const parsed = extractInvoiceFromWorkbook(fs.readFileSync(liveUploadPath));
    expect(
      parsed.errors.filter((error) => error.code === "no_lines"),
    ).toHaveLength(0);
    expect(parsed.invoice.lines.length).toBeGreaterThanOrEqual(50);
    const phone = parsed.invoice.lines.find((line) =>
      /conference phone/i.test(line.description ?? ""),
    );
    expect(phone?.quantity).toBe(3);
    expect(phone?.countryOfOrigin).toMatch(/CN/i);
    expect(phone?.documentHtsCode).toMatch(/^8517\.18/);
    const scanner = parsed.invoice.lines.find((line) =>
      /barcode scanner/i.test(line.description ?? ""),
    );
    expect(scanner?.quantity).toBeTruthy();
    expect(scanner?.countryOfOrigin).toMatch(/MX/i);
  });
});
