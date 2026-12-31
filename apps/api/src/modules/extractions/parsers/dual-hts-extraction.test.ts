import { describe, expect, it } from "vitest";
import { extractInvoiceFromCsv } from "./csv-invoice";
import { extractPackingListFromCsv } from "./csv-packing-list";
import { mapHeaderIndexes } from "./tabular-invoice";
import { mapPackingHeaderIndexes } from "./tabular-packing-list";
import { mapHeaderToColumn } from "./field-labels";

describe("Dual HTS document extraction", () => {
  it("maps Regular HTS and Chapter 98 HTS as independent invoice columns", () => {
    const indexes = mapHeaderIndexes([
      "SKU",
      "Description",
      "Qty",
      "Regular HTS",
      "Chapter 98 HTS",
      "Country of Origin",
    ]);
    expect(indexes.documentHtsCode).toBe(3);
    expect(indexes.chapter98HtsCode).toBe(4);
  });

  it("extracts both invoice HTS columns without replacing the regular code", () => {
    const csv = [
      "SKU,Description,Qty,Unit Price,Regular HTS,Chapter 98 HTS,Country of Origin",
      "LAPTOP-1,Returned laptop,1,900,8471.30.0100,9801.00.10.43,US",
    ].join("\n");
    const parsed = extractInvoiceFromCsv(Buffer.from(csv));
    expect(parsed.invoice.lines[0]?.documentHtsCode).toBe("8471.30.0100");
    expect(parsed.invoice.lines[0]?.chapter98HtsCode).toBe("9801.00.10.43");
  });

  it("keeps invoice regular HTS when only one HTS column is present", () => {
    const csv = [
      "SKU,Description,Qty,Unit Price,HTS Code,Country of Origin",
      "PHONE-1,Returned phone,1,400,8517.62.0090,US",
    ].join("\n");
    const parsed = extractInvoiceFromCsv(Buffer.from(csv));
    expect(parsed.invoice.lines[0]?.documentHtsCode).toBe("8517.62.0090");
    expect(parsed.invoice.lines[0]?.chapter98HtsCode ?? null).toBeNull();
  });

  it("does not treat a 98-prefixed regular HTS column as Chapter 98 by itself", () => {
    const csv = [
      "SKU,Description,Qty,Unit Price,HTS Code,Country of Origin",
      "SPEC-1,Special classification article,1,10,9801.00.10.43,US",
    ].join("\n");
    const parsed = extractInvoiceFromCsv(Buffer.from(csv));
    expect(parsed.invoice.lines[0]?.documentHtsCode).toBe("9801.00.10.43");
    expect(parsed.invoice.lines[0]?.chapter98HtsCode ?? null).toBeNull();
  });

  it("maps packing-list Chapter 98 headers independently", () => {
    const indexes = mapPackingHeaderIndexes([
      "SKU",
      "Description",
      "Qty",
      "HTS Code",
      "Chapter 98 HTS",
      "Country of Origin",
    ]);
    expect(indexes.documentHtsCode).toBe(3);
    expect(indexes.chapter98HtsCode).toBe(4);
  });

  it("extracts both packing-list HTS columns", () => {
    const csv = [
      "SKU,Description,Qty,HTS Code,Returned Goods HTS,Country of Origin",
      "CASE-1,Returned case,2,4202.92.3131,9801.00.10.98,US",
    ].join("\n");
    const parsed = extractPackingListFromCsv(Buffer.from(csv));
    expect(parsed.packingList.lines[0]?.documentHtsCode).toBe("4202.92.3131");
    expect(parsed.packingList.lines[0]?.chapter98HtsCode).toBe("9801.00.10.98");
  });

  it("maps PDF/OCR Chapter 98 headers separately from regular HTS", () => {
    expect(mapHeaderToColumn("Regular HTS")).toBe("documentHtsCode");
    expect(mapHeaderToColumn("Chapter 98 HTS")).toBe("chapter98HtsCode");
  });
});
