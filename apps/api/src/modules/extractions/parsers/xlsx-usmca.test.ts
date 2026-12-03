import fs from "node:fs";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { extractInvoiceFromWorkbook } from "./xlsx-invoice";

const usmcaPath = "C:/Users/lisan/Downloads/USMCA_CC55981.xlsx";

describe("USMCA certificate workbook extraction", () => {
  it("extracts goods lines and HS codes from certificate layout", () => {
    if (!fs.existsSync(usmcaPath)) {
      return;
    }
    const buffer = fs.readFileSync(usmcaPath);
    const parsed = extractInvoiceFromWorkbook(buffer);

    expect(
      parsed.errors.filter((e) => e.code === "unrecognized_headers"),
    ).toHaveLength(0);
    expect(parsed.invoice.lines.length).toBeGreaterThanOrEqual(5);
    expect(parsed.invoice.lines[0]?.description).toMatch(/lock pick/i);
    expect(parsed.invoice.lines[0]?.sku).toMatch(/^8205/);
    expect(parsed.invoice.lines[0]?.countryOfOrigin).toMatch(/canada/i);
    expect(parsed.invoice.supplier ?? parsed.invoice.consignee).toBeTruthy();
  });

  it("finds Description of Goods header in synthetic COO rows", () => {
    const rows = [
      ["CERTIFICATE OF ORIGIN (USMCA)"],
      ["Exporter", "", "", "", "", "Importer"],
      ["DB Imports Inc", "", "", "", "", "SPARROWS Manufacturing"],
      [],
      [
        "Description of Goods",
        "",
        "HS Tariff Classification",
        "",
        "Origin Criterion",
        "",
        "Net Cost",
        "",
        "Country of Origin",
      ],
      [
        "Stainless Steel Lock Pick Sets",
        "",
        "8205.59",
        "",
        "B",
        "",
        "$10,711.30",
        "",
        "Canada",
      ],
      ["Stainless Steel Card", "", "8205.59", "", "B", "", "$599.00", "", "Canada"],
      [],
      ["Certification/Declaration", "", "Place and Date of Issue"],
      [
        "I certify that the goods described in this document qualify as originating",
        "",
        "Toronto, Ontario",
      ],
      ["Signatory Company Declaration"],
      ["DB Imports Inc"],
      ["Name of Authorized Signatory"],
      ["Mikael Hykamp"],
      ["I further certify that I am the:", "Owner of DB Imports Inc"],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Sheet1");
    const buffer = XLSX.write(wb, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    const parsed = extractInvoiceFromWorkbook(buffer);
    expect(parsed.invoice.lines).toHaveLength(2);
    expect(parsed.invoice.lines[0]?.sku).toBe("8205.59");
    expect(parsed.invoice.lines[0]?.quantity).toBe(1);
    expect(parsed.invoice.lines[0]?.lineTotal).toBeCloseTo(10711.3);
    expect(
      parsed.invoice.lines.every(
        (line) => line.description && !/certif|mikael|signatory/i.test(line.description),
      ),
    ).toBe(true);
  });
});
