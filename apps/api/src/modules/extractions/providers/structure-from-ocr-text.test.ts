import { describe, expect, it } from "vitest";
import {
  combineBrowserOcrText,
  structureFromOcrText,
} from "./structure-from-ocr-text";

const PACKING_TEXT = `
Packing List Number: PL-9001
Packing List Date: 2026-03-01
Shipper: Acme Export Co
Consignee: ClearEntry Imports
Shipment Reference: SHP-44
Total Packages: 12
Gross Weight: 240.5
Net Weight: 220.0
SKU Description Qty UOM Cartons
A1 Widget 10 EA 2
`.trim();

const LIQUIDATION_SPARSE_OCR = `
| 3 |DOCKINGSTATION | $190.00] VN | 8473302000 | |
| 5 |HaRDDRVE 00 | $1350.00] PH | 8471704065 | |
1 JKevBoaRb 0000 | = $12000] CN | 8471602000 | |
| 1 Jwaiemount 00 | 515000] CN | 8302500000 | |
`.trim();

describe("structureFromOcrText", () => {
  it("structures packing list text from browser OCR pages", () => {
    const pages = [
      {
        pageNumber: 1,
        text: PACKING_TEXT,
        status: "completed" as const,
      },
    ];
    const combined = combineBrowserOcrText(pages);
    const result = structureFromOcrText({
      combinedText: combined,
      documentType: "packing_list",
      originalFilename: "packing-list.pdf",
      ocrPages: pages,
      format: "pdf",
    });

    expect(result.provider).toBe("browser_ocr");
    expect(result.status).toBe("ready_for_review");
    expect(result.packingList?.packingListNumber).toBe("PL-9001");
    expect(result.packingList?.supplier).toBe("Acme Export Co");
    expect(result.packingList?.lines.length).toBeGreaterThan(0);
    expect(result.ocrPages?.[0]?.text).toContain("PL-9001");
  });

  it("opens Liquidation browser OCR for review with recovered rows", () => {
    const result = structureFromOcrText({
      combinedText: LIQUIDATION_SPARSE_OCR,
      documentType: "packing_list",
      originalFilename: "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
      format: "pdf",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.extractionKind).toBe("customs_product_list");
    expect(result.packingList?.lines.length).toBeGreaterThanOrEqual(3);
    expect(result.packingList?.supplier).toMatch(/liquidation/i);
    expect(result.packingList?.consignee).toBe("Export");
    expect(result.errors).toEqual([]);
  });

  it("routes Liquidation commercial_invoice uploads through customs missing-row recovery", () => {
    const partial = `
| 3 DOCKING STATION, | $190.00] VN | 8473.30.2000 |
PS HARDDRIVE | S1,350.00] PH | 8471.70.4065 |
1 PRINTER $70.00] MX | 8443.31.0000 | 2 |
pts 880.00] VN] 8471.60.4000 |
garbled LAPTOP line without money
DESKTOP mention only
1 TABLET $100.00] MX | 8471.30.0100 | 1 |
`.trim();
    const result = structureFromOcrText({
      combinedText: partial,
      documentType: "commercial_invoice",
      originalFilename: "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
      format: "pdf",
    });
    expect(result.extractionKind).toBe("customs_product_list");
    expect(result.packingList?.lines.length).toBeGreaterThanOrEqual(7);
    const names = (result.packingList?.lines ?? []).map(
      (line) => (line.productName ?? line.description ?? "").toUpperCase(),
    );
    expect(names).toEqual(expect.arrayContaining(["LAPTOP", "DESKTOP", "STYLUS"]));
    expect(
      result.warnings.some((warning) => warning.code === "missing_schedule_rows"),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.code === "incomplete_product_row_seeded",
      ),
    ).toBe(true);
  });

  it("recovers all 27 golden Liquidation rows from clean OCR text", () => {
    const clean = `
FEB, 26
RCVD. QTY. Product Ext. Bid US$$ COO Tariff Code FDA#
3 DOCKING STATION $190.00 VN 8473.30.2000
5 HARD DRIVE $1,350.00 PH 8471.70.4065
4 INVERTER $900.00 CN 8504.40.9570
1 KEYBOARD $120.00 CN 8471.60.2000
1 LAPTOP $320.00 CN 8471.30.0100
1 MEMORY $90.00 TW 8542.32.0023
8 MONITOR $700.00 CN 8528.59.0000
1 PRINTER $70.00 MX 8443.31.0000 2
1 TABLET $100.00 MX 8471.30.0100 1
2 UPS $530.00 PH 8504.40.6007
1 WALL MOUNT $150.00 CN 8302.50.0000
Total $4,520.00

200 HEADSET $3,000.00 MX 8518.30.2000
9 TABLET $5,400.00 VN 8471.30.0100 1

MAR, 26
1 AC ADAPTER $12.00 CN 9019.10.2035
4 BATTERY $250.00 VN 8513.10.4000
1 DESKTOP $280.00 MX 8471.41.0150
2 DOCKING STATION $200.00 TH 8473.30.2000
1 HEADSET $40.00 CN 8518.30.2000
3 KEYBOARD $330.00 CN 8471.60.2000
1 MEMORY $85.00 CN 8542.32.0023
1 MONITOR $90.00 CN 8528.59.0000
1 PRINTER $145.00 CN 8443.31.0000 2
2 STYLUS $80.00 VN 8471.60.4000
2 TONER CARTRIDGE $180.00 MX 8443.99.2010
3 TRANSCEIVER $41.00 MY 8517.62.0090
4 UPS $970.00 PH 8504.40.6007
3 WALL MOUNT $325.00 CN 8302.50.0000
`.trim();
    const result = structureFromOcrText({
      combinedText: clean,
      documentType: "packing_list",
      originalFilename: "Liquidation_Feb25_Mar26_Export_Copy_Sent.pdf",
      format: "pdf",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.packingList?.lines.length).toBe(27);
    expect(
      result.packingList?.lines.some((line) =>
        /stylus/i.test(line.productName ?? line.description ?? ""),
      ),
    ).toBe(true);
    expect(
      result.packingList?.lines.filter((line) =>
        /printer/i.test(line.productName ?? line.description ?? ""),
      ).length,
    ).toBe(2);
    expect(
      result.packingList?.lines.every(
        (line) =>
          line.quantity != null &&
          line.lineTotal != null &&
          Boolean(line.countryOfOrigin) &&
          Boolean(line.documentHtsCode),
      ),
    ).toBe(true);
  });

  it("soft-fails table misses to ready_for_review when OCR text exists", () => {
    const result = structureFromOcrText({
      combinedText: "Scanned page with no recoverable product rows",
      documentType: "packing_list",
      originalFilename: "Liquidation_export.pdf",
      format: "pdf",
    });
    expect(result.status).toBe("ready_for_review");
    expect(result.errors).toEqual([]);
    expect(result.rawTextExcerpt).toContain("Scanned page");
    expect(
      result.warnings.some((warning) => warning.code === "table_not_detected"),
    ).toBe(true);
  });
});